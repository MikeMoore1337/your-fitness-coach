from __future__ import annotations

import hashlib
import json
import secrets
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal, DecimalException, localcontext
from typing import Literal, cast

from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from fitminiapp_api.core.timezone import get_user_timezone_name, now_msk_naive, today_for_user
from fitminiapp_api.models.food import Food
from fitminiapp_api.models.food_diary import (
    FoodDiaryBatchOperation,
    FoodDiaryCopyOperation,
    FoodDiaryDayStatus,
    FoodDiaryEntry,
    FoodDiaryRepeatPreview,
)
from fitminiapp_api.models.nutrition import NutritionTargetDaySnapshot
from fitminiapp_api.models.nutrition_plan import NutritionPlanItem
from fitminiapp_api.models.recipe import Recipe
from fitminiapp_api.models.user import User
from fitminiapp_api.schemas.food_diary import (
    DiaryAmountUnit,
    FoodDiaryCopyDay,
    FoodDiaryCopyDayPreview,
    FoodDiaryCopyMeal,
    FoodDiaryCopyMealPreview,
    FoodDiaryCopyPreviewResponse,
    FoodDiaryCopyProduct,
    FoodDiaryCopyProductPreview,
    FoodDiaryCopyResponse,
    FoodDiaryDayResponse,
    FoodDiaryDayStatusUpdate,
    FoodDiaryEntryCreate,
    FoodDiaryEntryResponse,
    FoodDiaryEntryUpdate,
    FoodDiaryMeal,
    FoodDiaryNutrition,
    FoodDiaryQuickAdd,
    FoodDiaryQuickAddUpdate,
    FoodDiaryRepeatCandidate,
    FoodDiaryTargets,
    MealType,
)
from fitminiapp_api.schemas.nutrition_power import FoodDiaryBatchItem, FoodDiaryBatchResponse
from fitminiapp_api.services.diary_nutrition import (
    diary_entry_confidence,
    diary_entry_nutrition,
    diary_entry_source,
)
from fitminiapp_api.services.foods import (
    FoodError,
    FoodNutrition,
    calculate_food_amount,
    get_visible_food,
)
from fitminiapp_api.services.lifecycle_milestones import record_lifecycle_milestone
from fitminiapp_api.services.nutrition import (
    capture_nutrition_target_snapshot,
    get_nutrition_target_for_date,
)
from fitminiapp_api.services.progress_weekly_action import (
    record_progress_weekly_action_completion,
)
from fitminiapp_api.services.recipes import (
    RecipeCalculation,
    RecipeError,
    RecipeNotFoundError,
    calculate_recipe,
    get_owned_recipe,
    recipe_portion,
    used_batch_weights,
)

MEAL_TYPES: tuple[MealType, ...] = ("breakfast", "lunch", "dinner", "snacks")
ZERO = Decimal("0")
CopyScope = Literal["product", "meal", "day"]


class FoodDiaryError(ValueError):
    pass


class FoodDiaryNotFoundError(FoodDiaryError):
    pass


class FoodDiaryConflictError(FoodDiaryError):
    pass


def _validate_diary_date(user: User, value: date) -> None:
    if value > today_for_user(user):
        raise FoodDiaryError("future diary dates are not allowed")


def _stored_day_status(db: Session, user: User, diary_date: date) -> FoodDiaryDayStatus | None:
    return db.get(FoodDiaryDayStatus, (user.id, diary_date))


def _lock_diary_user(db: Session, user: User) -> None:
    # Day status and entry snapshots must be read and written in one per-account order.
    db.query(User.id).filter(User.id == user.id).with_for_update().one()


def _ensure_day_accepts_entries(db: Session, user: User, diary_date: date) -> None:
    status = _stored_day_status(db, user, diary_date)
    if status is not None and status.status == "fasted":
        raise FoodDiaryConflictError(
            "day is marked as fasted; change completeness before adding food"
        )


def ensure_suggestion_day_is_mutable(db: Session, user: User, diary_date: date) -> None:
    if diary_date < today_for_user(user):
        status = _stored_day_status(db, user, diary_date)
        snapshot = db.get(NutritionTargetDaySnapshot, (user.id, diary_date))
        if snapshot is not None or (status is not None and status.status in {"complete", "fasted"}):
            raise FoodDiaryConflictError(
                "Завершённый прошедший день нельзя изменить с помощью рекомендаций."
            )


def _visible_food(db: Session, user: User, food_id: int) -> Food:
    try:
        return get_visible_food(db, user, food_id)
    except FoodError as exc:
        raise FoodDiaryNotFoundError("food not found") from exc


def _owned_recipe(db: Session, user: User, recipe_id: int) -> Recipe:
    try:
        return get_owned_recipe(db, user, recipe_id)
    except RecipeNotFoundError as exc:
        raise FoodDiaryNotFoundError("recipe not found") from exc


def _calculate_amount(
    food: Food,
    amount: Decimal,
    amount_unit: DiaryAmountUnit,
) -> FoodNutrition:
    try:
        calculation = calculate_food_amount(food, amount, amount_unit)
    except FoodError as exc:
        raise FoodDiaryError(str(exc)) from exc
    if calculation.energy_kcal is None:
        raise FoodDiaryError("food has no known energy value")
    return calculation


def _entry_snapshot_as_food(entry: FoodDiaryEntry) -> Food:
    return Food(
        energy_kcal_per_100g=entry.energy_kcal_per_100g,
        protein_g_per_100g=entry.protein_g_per_100g,
        fat_g_per_100g=entry.fat_g_per_100g,
        carbs_g_per_100g=entry.carbs_g_per_100g,
        fiber_g_per_100g=entry.fiber_g_per_100g,
        standard_serving_weight_g=entry.serving_weight_g,
        nutrition_basis_kind=entry.nutrition_basis_kind or "per_100_g",
        nutrition_basis_amount=entry.nutrition_basis_amount or Decimal("100"),
        nutrition_basis_unit=entry.nutrition_basis_unit or "g",
        canonical_facts=(entry.nutrition_snapshot if entry.entry_kind == "food" else None),
    )


def _copy_food_snapshot(entry: FoodDiaryEntry, food: Food) -> None:
    entry.entry_kind = "food"
    entry.food_id = food.id
    entry.recipe_id = None
    entry.food_name = food.name
    entry.food_brand = food.brand
    entry.energy_kcal_per_100g = food.energy_kcal_per_100g
    entry.protein_g_per_100g = food.protein_g_per_100g
    entry.fat_g_per_100g = food.fat_g_per_100g
    entry.carbs_g_per_100g = food.carbs_g_per_100g
    entry.fiber_g_per_100g = food.fiber_g_per_100g
    entry.nutrition_source = "catalog"
    entry.nutrition_basis_kind = food.nutrition_basis_kind
    entry.nutrition_basis_amount = food.nutrition_basis_amount
    entry.nutrition_basis_unit = food.nutrition_basis_unit
    entry.nutrition_snapshot = food.canonical_facts
    entry.serving_amount = food.standard_serving_amount
    entry.serving_unit = food.standard_serving_unit
    entry.serving_weight_g = food.standard_serving_weight_g


def _copy_recipe_snapshot(
    entry: FoodDiaryEntry,
    recipe: Recipe,
    calculation: RecipeCalculation,
) -> None:
    entry.entry_kind = "recipe"
    nutrients = calculation.nutrients_per_100g
    entry.food_id = None
    entry.recipe_id = recipe.id
    entry.food_name = recipe.name
    entry.food_brand = None
    entry.energy_kcal_per_100g = nutrients.energy_kcal_per_100g
    entry.protein_g_per_100g = nutrients.protein_g_per_100g
    entry.fat_g_per_100g = nutrients.fat_g_per_100g
    entry.carbs_g_per_100g = nutrients.carbs_g_per_100g
    entry.fiber_g_per_100g = nutrients.fiber_g_per_100g
    entry.nutrition_source = "recipe"
    entry.serving_amount = None
    entry.serving_unit = None
    entry.serving_weight_g = None
    entry.nutrition_basis_kind = "per_100_g"
    entry.nutrition_basis_amount = Decimal("100")
    entry.nutrition_basis_unit = "g"

    def decimal_value(value: Decimal | None) -> str | None:
        return str(value) if value is not None else None

    entry.nutrition_snapshot = {
        "kind": "recipe",
        "recipe_id": recipe.id,
        "recipe_name": recipe.name,
        "ingredients_weight_g": decimal_value(calculation.ingredients_weight_g),
        "final_weight_g": decimal_value(recipe.final_weight_g),
        "effective_weight_g": decimal_value(calculation.effective_weight_g),
        "totals": {
            "energy_kcal": decimal_value(calculation.totals.energy_kcal),
            "protein_g": decimal_value(calculation.totals.protein_g),
            "fat_g": decimal_value(calculation.totals.fat_g),
            "carbs_g": decimal_value(calculation.totals.carbs_g),
            "fiber_g": decimal_value(calculation.totals.fiber_g),
        },
        "nutrients_per_100g": {
            "energy_kcal_per_100g": decimal_value(
                calculation.nutrients_per_100g.energy_kcal_per_100g
            ),
            "protein_g_per_100g": decimal_value(calculation.nutrients_per_100g.protein_g_per_100g),
            "fat_g_per_100g": decimal_value(calculation.nutrients_per_100g.fat_g_per_100g),
            "carbs_g_per_100g": decimal_value(calculation.nutrients_per_100g.carbs_g_per_100g),
            "fiber_g_per_100g": decimal_value(calculation.nutrients_per_100g.fiber_g_per_100g),
        },
    }


def _entry_nutrition(entry: FoodDiaryEntry) -> FoodDiaryNutrition:
    values = diary_entry_nutrition(entry)
    if values.energy_kcal is None:
        raise FoodDiaryError("historical entry has no nutrition snapshot")
    return FoodDiaryNutrition(
        energy_kcal=values.energy_kcal,
        protein_g=values.protein_g,
        fat_g=values.fat_g,
        carbs_g=values.carbs_g,
        fiber_g=values.fiber_g,
    )


def _set_nutrition_amount(entry: FoodDiaryEntry, calculation: FoodNutrition) -> None:
    entry.nutrition_amount = {
        "energy_kcal": str(calculation.energy_kcal)
        if calculation.energy_kcal is not None
        else None,
        "protein_g": str(calculation.protein_g) if calculation.protein_g is not None else None,
        "fat_g": str(calculation.fat_g) if calculation.fat_g is not None else None,
        "carbs_g": str(calculation.carbs_g) if calculation.carbs_g is not None else None,
        "fiber_g": str(calculation.fiber_g) if calculation.fiber_g is not None else None,
    }


def _scale_imported_nutrition(entry: FoodDiaryEntry, amount: Decimal) -> dict:
    snapshot = entry.nutrition_snapshot
    if not isinstance(snapshot, dict):
        raise FoodDiaryError("imported nutrition snapshot is unavailable")
    try:
        original_amount = Decimal(snapshot["source_row"]["quantity"])
        facts = snapshot["original_total"]["facts"]
        if original_amount <= 0:
            raise ValueError("invalid source amount")
        fields = {
            "energy_kcal": ("energy_kcal", "kcal"),
            "protein_g": ("protein_g", "g"),
            "fat_g": ("fat_g", "g"),
            "carbs_g": ("carbohydrate_g", "g"),
            "fiber_g": ("fiber_g", "g"),
        }
        result: dict[str, str | None] = {}
        with localcontext() as context:
            context.prec = 50
            for target, (source, unit) in fields.items():
                fact = facts.get(source)
                if not fact or fact.get("evidence") != "read" or fact.get("unit") != unit:
                    result[target] = None
                    continue
                original = Decimal(fact["value"])
                value = (
                    original
                    if amount == original_amount
                    else (original * amount / original_amount).quantize(
                        Decimal("0.00000001"), rounding=ROUND_HALF_UP
                    )
                )
                result[target] = str(value)
        if result["energy_kcal"] is None:
            raise ValueError("missing source energy")
        return result
    except (KeyError, TypeError, ValueError, DecimalException) as exc:
        raise FoodDiaryError("imported nutrition snapshot is unavailable") from exc


def _serialize_entry(entry: FoodDiaryEntry) -> FoodDiaryEntryResponse:
    return FoodDiaryEntryResponse(
        id=entry.id,
        diary_date=entry.diary_date,
        meal_type=cast(MealType, entry.meal_type),
        food_id=entry.food_id,
        recipe_id=entry.recipe_id,
        entry_kind=cast(Literal["food", "recipe", "quick_add"], entry.entry_kind),
        nutrition_source=cast(
            Literal["catalog", "recipe", "manual", "restaurant", "photo", "fatsecret"],
            diary_entry_source(entry),
        ),
        nutrition_confidence=cast(
            Literal["exact", "approximate", "partial"], diary_entry_confidence(entry)
        ),
        logged_at=entry.logged_at,
        food_name=entry.food_name,
        food_brand=entry.food_brand,
        amount=entry.amount,
        amount_unit=cast(DiaryAmountUnit, entry.amount_unit),
        weight_g=entry.weight_g,
        nutrition_basis_kind=cast(
            Literal["per_100_g", "per_100_ml", "per_serving"] | None,
            entry.nutrition_basis_kind,
        ),
        nutrition_basis_amount=entry.nutrition_basis_amount,
        nutrition_basis_unit=cast(Literal["g", "ml", "serving"] | None, entry.nutrition_basis_unit),
        serving_amount=entry.serving_amount,
        serving_unit=entry.serving_unit,
        serving_weight_g=entry.serving_weight_g,
        nutrition=_entry_nutrition(entry),
        created_at=entry.created_at,
        updated_at=entry.updated_at,
    )


def _sum_nutrition(values: list[FoodDiaryNutrition]) -> FoodDiaryNutrition:
    fiber_values = [value.fiber_g for value in values]
    fiber = ZERO if not fiber_values else None
    if fiber_values and all(value is not None for value in fiber_values):
        fiber = sum((value for value in fiber_values if value is not None), start=ZERO)

    def optional_sum(items: list[Decimal | None]) -> Decimal | None:
        if any(item is None for item in items):
            return None
        return sum((cast(Decimal, item) for item in items), start=ZERO)

    return FoodDiaryNutrition(
        energy_kcal=sum((value.energy_kcal for value in values), start=ZERO),
        protein_g=optional_sum([value.protein_g for value in values]),
        fat_g=optional_sum([value.fat_g for value in values]),
        carbs_g=optional_sum([value.carbs_g for value in values]),
        fiber_g=fiber,
    )


def _repeat_candidate(
    db: Session,
    user: User,
    target_date: date,
    filled_meals: list[MealType],
) -> FoodDiaryRepeatCandidate | None:
    latest_source_date = (
        db.query(func.max(FoodDiaryEntry.diary_date))
        .filter(
            FoodDiaryEntry.user_id == user.id,
            FoodDiaryEntry.diary_date < target_date,
        )
        .scalar()
    )
    if latest_source_date is None:
        return None
    source_entries = (
        db.query(FoodDiaryEntry)
        .filter(
            FoodDiaryEntry.user_id == user.id,
            FoodDiaryEntry.diary_date == latest_source_date,
        )
        .order_by(FoodDiaryEntry.id.asc())
        .all()
    )
    by_meal: dict[str, list[FoodDiaryEntry]] = {}
    for entry in source_entries:
        by_meal.setdefault(entry.meal_type, []).append(entry)
    source_meal = next(
        (meal for meal in MEAL_TYPES if meal not in filled_meals and by_meal.get(meal)), None
    )
    if source_meal is None:
        return None
    return FoodDiaryRepeatCandidate(
        source_date=latest_source_date,
        source_meal_type=source_meal,
        entry_count=len(by_meal[source_meal]),
    )


def _check_batch_balance(db: Session, user: User, ids: set[int | None]) -> None:
    """All four callers hold the diary user lock until transaction end."""
    recipe_ids = {rid for rid in ids if rid is not None}
    if not recipe_ids:
        return
    db.flush()
    batches = (
        db.query(Recipe.id, Recipe.final_weight_g)
        .filter(
            Recipe.owner_user_id == user.id,
            Recipe.id.in_(recipe_ids),
            Recipe.batch_basis.is_not(None),
        )
        .all()
    )
    used = used_batch_weights(db, user, {rid for rid, _ in batches})
    if any(weight is None or used.get(rid, ZERO) > weight for rid, weight in batches):
        db.rollback()
        raise FoodDiaryConflictError("portion exceeds remaining batch weight")


def create_food_diary_entry(
    db: Session,
    user: User,
    payload: FoodDiaryEntryCreate,
    idempotency_key: str | None = None,
    *,
    commit: bool = True,
) -> FoodDiaryEntryResponse:
    _lock_diary_user(db, user)
    _validate_diary_date(user, payload.diary_date)
    _ensure_day_accepts_entries(db, user, payload.diary_date)
    key = _normalize_idempotency_key(idempotency_key) if idempotency_key is not None else None
    fingerprint = _request_fingerprint("entry", payload) if key is not None else None
    if key is not None:
        existing = (
            db.query(FoodDiaryEntry)
            .filter(
                FoodDiaryEntry.user_id == user.id,
                FoodDiaryEntry.idempotency_key == key,
            )
            .first()
        )
        if existing is not None:
            if existing.request_fingerprint != fingerprint:
                raise FoodDiaryConflictError("Idempotency-Key was already used for another request")
            return _serialize_entry(existing)
    entry = FoodDiaryEntry(
        user_id=user.id,
        diary_date=payload.diary_date,
        meal_type=payload.meal_type,
        logged_at=payload.logged_at,
        amount=payload.amount,
        amount_unit=payload.amount_unit,
        idempotency_key=key,
        request_fingerprint=fingerprint,
    )
    if payload.food_id is not None:
        food = _visible_food(db, user, payload.food_id)
        calculation = _calculate_amount(food, payload.amount, payload.amount_unit)
        _copy_food_snapshot(entry, food)
        entry.entry_kind = "food"
        entry.weight_g = calculation.weight_g
        _set_nutrition_amount(entry, calculation)
    elif payload.recipe_id is not None:
        recipe = _owned_recipe(db, user, payload.recipe_id)
        try:
            recipe_calculation = calculate_recipe(recipe)
        except RecipeError as exc:
            raise FoodDiaryError(str(exc)) from exc
        calculation = recipe_calculation.portion(payload.amount)
        _copy_recipe_snapshot(entry, recipe, recipe_calculation)
        entry.entry_kind = "recipe"
        entry.weight_g = calculation.weight_g
        _set_nutrition_amount(entry, calculation)
    else:
        quick_add = cast(FoodDiaryQuickAdd, payload.quick_add)
        entry.entry_kind = "quick_add"
        entry.nutrition_source = quick_add.nutrition_source
        entry.food_name = quick_add.name or "Быстрый ввод"
        entry.food_brand = None
        photo_quick_add = quick_add.nutrition_source == "photo"
        entry.weight_g = None if photo_quick_add else Decimal("1")
        entry.energy_kcal_per_100g = None if photo_quick_add else ZERO
        entry.protein_g_per_100g = None if photo_quick_add else ZERO
        entry.fat_g_per_100g = None if photo_quick_add else ZERO
        entry.carbs_g_per_100g = None if photo_quick_add else ZERO
        entry.fiber_g_per_100g = None
        entry.serving_amount = Decimal("1")
        entry.serving_unit = "serving"
        entry.serving_weight_g = None if photo_quick_add else Decimal("1")
        entry.nutrition_basis_kind = "per_serving"
        entry.nutrition_basis_amount = Decimal("1")
        entry.nutrition_basis_unit = "serving"
        entry.nutrition_snapshot = None
        entry.nutrition_amount = {
            "energy_kcal": str(quick_add.energy_kcal),
            "protein_g": str(quick_add.protein_g) if quick_add.protein_g is not None else None,
            "fat_g": str(quick_add.fat_g) if quick_add.fat_g is not None else None,
            "carbs_g": str(quick_add.carbs_g) if quick_add.carbs_g is not None else None,
            "fiber_g": None,
        }
        entry.quick_energy_kcal = quick_add.energy_kcal
        entry.quick_protein_g = quick_add.protein_g
        entry.quick_fat_g = quick_add.fat_g
        entry.quick_carbs_g = quick_add.carbs_g
    db.add(entry)
    record_lifecycle_milestone(
        db,
        user,
        "nutrition_entry_confirmed",
        day_scope=True,
    )
    record_progress_weekly_action_completion(
        db, user, "nutrition", diary_dates=frozenset({entry.diary_date})
    )
    try:
        _check_batch_balance(db, user, {entry.recipe_id})
        if commit:
            db.commit()
        else:
            db.flush()
    except IntegrityError:
        db.rollback()
        if not commit:
            raise
        if key is None:
            raise
        existing = (
            db.query(FoodDiaryEntry)
            .filter(
                FoodDiaryEntry.user_id == user.id,
                FoodDiaryEntry.idempotency_key == key,
            )
            .first()
        )
        if existing is None:
            raise FoodDiaryConflictError("diary entry could not be created")
        if existing.request_fingerprint != fingerprint:
            raise FoodDiaryConflictError("Idempotency-Key was already used for another request")
        return _serialize_entry(existing)
    db.refresh(entry)
    return _serialize_entry(entry)


def _batch_response(
    db: Session,
    operation: FoodDiaryBatchOperation,
    *,
    replayed: bool,
) -> FoodDiaryBatchResponse:
    entries = (
        db.query(FoodDiaryEntry)
        .filter(FoodDiaryEntry.batch_operation_id == operation.id)
        .order_by(FoodDiaryEntry.id.asc())
        .all()
    )
    return FoodDiaryBatchResponse(
        operation_kind=cast(
            Literal["meal_template", "natural_input", "suggestion", "planned_item"],
            operation.operation_kind,
        ),
        diary_date=operation.diary_date,
        meal_type=cast(MealType, operation.meal_type),
        entries=[_serialize_entry(entry) for entry in entries],
        replayed=replayed,
    )


def _batch_request_fingerprint(
    operation_kind: Literal["meal_template", "natural_input", "suggestion", "planned_item"],
    diary_date: date,
    meal_type: MealType,
    items: list[FoodDiaryBatchItem],
    template_id: int | None,
    request_context: dict[str, object] | None = None,
) -> str:
    body: dict[str, object] = {
        "operation_kind": operation_kind,
        "diary_date": diary_date.isoformat(),
        "meal_type": meal_type,
        "template_id": template_id,
        "items": [item.model_dump(mode="json") for item in items],
    }
    if request_context is not None:
        body["request_context"] = request_context
    canonical = json.dumps(
        body,
        ensure_ascii=True,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode()).hexdigest()


def _existing_batch_operation(
    db: Session,
    user: User,
    idempotency_key: str,
    fingerprint: str,
) -> FoodDiaryBatchResponse | None:
    operation = (
        db.query(FoodDiaryBatchOperation)
        .filter(
            FoodDiaryBatchOperation.user_id == user.id,
            FoodDiaryBatchOperation.idempotency_key == idempotency_key,
        )
        .first()
    )
    if operation is None:
        return None
    if operation.request_fingerprint != fingerprint:
        raise FoodDiaryConflictError("Idempotency-Key was already used for another request")
    return _batch_response(db, operation, replayed=True)


def create_food_diary_batch(
    db: Session,
    user: User,
    *,
    diary_date: date,
    meal_type: MealType,
    items: list[FoodDiaryBatchItem],
    idempotency_key: str,
    operation_kind: Literal["meal_template", "natural_input", "suggestion", "planned_item"],
    template_id: int | None = None,
    commit: bool = True,
    request_context: dict[str, object] | None = None,
) -> FoodDiaryBatchResponse:
    _lock_diary_user(db, user)
    key = _normalize_idempotency_key(idempotency_key)
    fingerprint = _batch_request_fingerprint(
        operation_kind,
        diary_date,
        meal_type,
        items,
        template_id,
        request_context,
    )
    replay = _existing_batch_operation(db, user, key, fingerprint)
    if replay is not None:
        return replay

    _validate_diary_date(user, diary_date)
    if operation_kind == "suggestion":
        ensure_suggestion_day_is_mutable(db, user, diary_date)
    _ensure_day_accepts_entries(db, user, diary_date)
    operation = FoodDiaryBatchOperation(
        user_id=user.id,
        operation_kind=operation_kind,
        template_id=template_id,
        idempotency_key=key,
        request_fingerprint=fingerprint,
        diary_date=diary_date,
        meal_type=meal_type,
    )
    db.add(operation)
    try:
        db.flush()
        for item in items:
            entry = FoodDiaryEntry(
                user_id=user.id,
                batch_operation_id=operation.id,
                diary_date=diary_date,
                meal_type=meal_type,
                logged_at=None,
                amount=item.amount,
                amount_unit=item.amount_unit,
            )
            if item.food_id is not None:
                food = _visible_food(db, user, item.food_id)
                calculation = _calculate_amount(food, item.amount, item.amount_unit)
                _copy_food_snapshot(entry, food)
                entry.weight_g = calculation.weight_g
                _set_nutrition_amount(entry, calculation)
            else:
                recipe = _owned_recipe(db, user, cast(int, item.recipe_id))
                try:
                    recipe_calculation = calculate_recipe(recipe)
                except RecipeError as exc:
                    raise FoodDiaryError(str(exc)) from exc
                calculation = recipe_calculation.portion(item.amount)
                _copy_recipe_snapshot(entry, recipe, recipe_calculation)
                entry.weight_g = calculation.weight_g
                _set_nutrition_amount(entry, calculation)
            db.add(entry)
        if items:
            record_lifecycle_milestone(
                db,
                user,
                "nutrition_entry_confirmed",
                day_scope=True,
            )
            record_progress_weekly_action_completion(
                db, user, "nutrition", diary_dates=frozenset({diary_date})
            )
        db.flush()
        _check_batch_balance(db, user, {item.recipe_id for item in items})
        response = _batch_response(db, operation, replayed=False)
        if commit:
            db.commit()
    except FoodDiaryError:
        db.rollback()
        raise
    except IntegrityError:
        db.rollback()
        replay = _existing_batch_operation(db, user, key, fingerprint)
        if replay is None:
            raise FoodDiaryConflictError("batch diary request could not be completed")
        return replay
    return response


def _edit_manual_nutrition(entry: FoodDiaryEntry, patch: FoodDiaryQuickAddUpdate) -> None:
    if entry.entry_kind != "quick_add" or entry.nutrition_source != "manual":
        raise FoodDiaryError("only a manual quick add supports nutrition edits")
    if patch.expected_version != entry.updated_at:
        raise FoodDiaryConflictError("diary entry was changed")

    if patch.energy_kcal is not None:
        entry.quick_energy_kcal = patch.energy_kcal
    if "protein_g" in patch.model_fields_set:
        entry.quick_protein_g = patch.protein_g
    if "fat_g" in patch.model_fields_set:
        entry.quick_fat_g = patch.fat_g
    if "carbs_g" in patch.model_fields_set:
        entry.quick_carbs_g = patch.carbs_g
    entry.nutrition_amount = _entry_nutrition(entry).model_dump(mode="json")


def update_food_diary_entry(
    db: Session,
    user: User,
    entry_id: int,
    payload: FoodDiaryEntryUpdate,
) -> FoodDiaryEntryResponse:
    _lock_diary_user(db, user)
    entry = (
        db.query(FoodDiaryEntry)
        .filter(FoodDiaryEntry.id == entry_id, FoodDiaryEntry.user_id == user.id)
        .first()
    )
    if entry is None:
        raise FoodDiaryNotFoundError("diary entry not found")

    if (
        entry.entry_kind == "quick_add"
        and {
            "food_id",
            "recipe_id",
            "amount",
            "amount_unit",
        }
        & payload.model_fields_set
    ):
        raise FoodDiaryError("quick add totals cannot be changed through quantity editing")

    diary_date = payload.diary_date if payload.diary_date is not None else entry.diary_date
    _validate_diary_date(user, diary_date)
    if diary_date != entry.diary_date:
        _ensure_day_accepts_entries(db, user, diary_date)
    if payload.quick_add is not None:
        _edit_manual_nutrition(entry, payload.quick_add)
    food = _visible_food(db, user, payload.food_id) if payload.food_id is not None else None
    recipe = _owned_recipe(db, user, payload.recipe_id) if payload.recipe_id is not None else None
    amount = payload.amount if payload.amount is not None else entry.amount
    amount_unit = (
        payload.amount_unit
        if payload.amount_unit is not None
        else cast(DiaryAmountUnit, entry.amount_unit)
    )

    if (
        recipe is not None or (food is None and entry.entry_kind == "recipe")
    ) and amount_unit != "g":
        raise FoodDiaryError("recipe diary entries must use grams")
    photo_quick_add = entry.entry_kind == "quick_add" and entry.nutrition_source == "photo"
    imported = entry.nutrition_source == "fatsecret" and food is None and recipe is None
    if imported and amount_unit != entry.amount_unit:
        raise FoodDiaryError("imported portion unit cannot be changed")
    if food is not None:
        calculation = _calculate_amount(food, amount, amount_unit)
    elif recipe is not None:
        try:
            recipe_calculation = calculate_recipe(recipe)
        except RecipeError as exc:
            raise FoodDiaryError(str(exc)) from exc
        calculation = recipe_calculation.portion(amount)
    elif (
        entry.entry_kind == "recipe"
        and entry.nutrition_snapshot
        and "totals" in entry.nutrition_snapshot
        and "effective_weight_g" in entry.nutrition_snapshot
    ):
        snapshot = entry.nutrition_snapshot
        try:
            calculation = recipe_portion(
                FoodDiaryNutrition.model_validate(snapshot["totals"]),
                Decimal(str(snapshot["effective_weight_g"])),
                amount,
            )
        except (ValueError, ArithmeticError) as exc:
            raise FoodDiaryError("invalid recipe snapshot") from exc
    elif entry.entry_kind != "quick_add" and not imported:
        calculation = _calculate_amount(_entry_snapshot_as_food(entry), amount, amount_unit)
    if imported:
        imported_nutrition = _scale_imported_nutrition(entry, amount)

    if food is not None:
        _copy_food_snapshot(entry, food)
    elif recipe is not None:
        _copy_recipe_snapshot(entry, recipe, recipe_calculation)
    entry.diary_date = diary_date
    if payload.meal_type is not None:
        entry.meal_type = payload.meal_type
    if payload.logged_at is not None:
        entry.logged_at = payload.logged_at
    entry.amount = amount
    entry.amount_unit = amount_unit
    if photo_quick_add:
        entry.weight_g = None
        entry.serving_weight_g = None
    elif imported:
        entry.weight_g = amount if amount_unit == "g" else None
        entry.nutrition_amount = imported_nutrition
    elif entry.entry_kind != "quick_add":
        entry.weight_g = calculation.weight_g
        _set_nutrition_amount(entry, calculation)
    entry.updated_at = max(now_msk_naive(), entry.updated_at + timedelta(microseconds=1))
    _check_batch_balance(db, user, {entry.recipe_id})
    record_lifecycle_milestone(
        db,
        user,
        "nutrition_entry_confirmed",
        day_scope=True,
    )
    record_progress_weekly_action_completion(
        db, user, "nutrition", diary_dates=frozenset({entry.diary_date})
    )
    db.commit()
    db.refresh(entry)
    return _serialize_entry(entry)


def delete_food_diary_entry(
    db: Session,
    user: User,
    entry_id: int,
    expected_version: datetime | None = None,
    *,
    commit: bool = True,
) -> None:
    _lock_diary_user(db, user)
    entry = (
        db.query(FoodDiaryEntry)
        .filter(FoodDiaryEntry.id == entry_id, FoodDiaryEntry.user_id == user.id)
        .first()
    )
    if entry is None:
        raise FoodDiaryNotFoundError("diary entry not found")
    if expected_version is not None and entry.updated_at != expected_version:
        raise FoodDiaryConflictError("diary entry was changed")
    status = _stored_day_status(db, user, entry.diary_date)
    db.query(NutritionPlanItem).filter(NutritionPlanItem.diary_entry_id == entry.id).update(
        {NutritionPlanItem.diary_entry_id: None}, synchronize_session=False
    )
    db.delete(entry)
    db.flush()
    if status is not None and status.status == "complete":
        remaining = (
            db.query(FoodDiaryEntry.id)
            .filter(
                FoodDiaryEntry.user_id == user.id,
                FoodDiaryEntry.diary_date == entry.diary_date,
            )
            .first()
        )
        if remaining is None:
            db.delete(status)
    if commit:
        db.commit()


def get_food_diary_day(
    db: Session,
    user: User,
    diary_date: date | None,
    *,
    allow_future: bool = False,
) -> FoodDiaryDayResponse:
    selected_date = diary_date or today_for_user(user)
    if not allow_future:
        _validate_diary_date(user, selected_date)
    entries = (
        db.query(FoodDiaryEntry)
        .filter(
            FoodDiaryEntry.user_id == user.id,
            FoodDiaryEntry.diary_date == selected_date,
        )
        .order_by(FoodDiaryEntry.meal_type.asc(), FoodDiaryEntry.id.asc())
        .all()
    )
    serialized = [_serialize_entry(entry) for entry in entries]
    meals = []
    for meal_type in MEAL_TYPES:
        meal_entries = [entry for entry in serialized if entry.meal_type == meal_type]
        meals.append(
            FoodDiaryMeal(
                meal_type=meal_type,
                entries=meal_entries,
                totals=_sum_nutrition([entry.nutrition for entry in meal_entries]),
            )
        )
    totals = _sum_nutrition([entry.nutrition for entry in serialized])
    repeat_candidate = _repeat_candidate(
        db,
        user,
        selected_date,
        [meal.meal_type for meal in meals if meal.entries],
    )
    stored_status = _stored_day_status(db, user, selected_date)
    day_status = (
        stored_status.status
        if stored_status is not None
        else ("incomplete" if serialized else "unlogged")
    )

    nutrition_target = get_nutrition_target_for_date(db, user.id, selected_date)
    targets = None
    remaining = None
    if nutrition_target is not None:
        targets = FoodDiaryTargets(
            energy_kcal=Decimal(nutrition_target.calories),
            protein_g=Decimal(nutrition_target.protein_g),
            fat_g=Decimal(nutrition_target.fat_g),
            carbs_g=Decimal(nutrition_target.carbs_g),
        )
        remaining = FoodDiaryTargets(
            energy_kcal=targets.energy_kcal - totals.energy_kcal,
            protein_g=(
                cast(Decimal, targets.protein_g) - totals.protein_g
                if totals.protein_g is not None
                else None
            ),
            fat_g=(
                cast(Decimal, targets.fat_g) - totals.fat_g if totals.fat_g is not None else None
            ),
            carbs_g=(
                cast(Decimal, targets.carbs_g) - totals.carbs_g
                if totals.carbs_g is not None
                else None
            ),
        )

    return FoodDiaryDayResponse(
        diary_date=selected_date,
        timezone=get_user_timezone_name(user),
        meals=meals,
        totals=totals,
        targets=targets,
        remaining=remaining,
        status=cast(Literal["complete", "incomplete", "unlogged", "fasted"], day_status),
        status_is_explicit=stored_status is not None,
        repeat_candidate=repeat_candidate,
    )


def set_food_diary_day_status(
    db: Session,
    user: User,
    payload: FoodDiaryDayStatusUpdate,
) -> FoodDiaryDayResponse:
    _lock_diary_user(db, user)
    _validate_diary_date(user, payload.diary_date)
    stored = _stored_day_status(db, user, payload.diary_date)
    if payload.expected_explicit_status is not None and (
        stored is None or stored.status != payload.expected_explicit_status
    ):
        raise FoodDiaryConflictError("Отметка уже изменилась. Проверьте статус дня.")
    has_entries = (
        db.query(FoodDiaryEntry.id)
        .filter(
            FoodDiaryEntry.user_id == user.id,
            FoodDiaryEntry.diary_date == payload.diary_date,
        )
        .first()
        is not None
    )
    if payload.status == "fasted" and has_entries:
        raise FoodDiaryConflictError("a day with food entries cannot be marked as fasted")
    if payload.status == "complete" and not has_entries:
        raise FoodDiaryError("an empty day must be marked as fasted instead of complete")
    if payload.status in {"complete", "fasted"}:
        capture_nutrition_target_snapshot(db, user.id, payload.diary_date)
    if payload.status == "unlogged":
        if stored is not None:
            db.delete(stored)
    elif stored is None:
        db.add(
            FoodDiaryDayStatus(
                user_id=user.id,
                diary_date=payload.diary_date,
                status=payload.status,
            )
        )
    else:
        stored.status = payload.status
    if payload.status == "complete":
        record_lifecycle_milestone(
            db,
            user,
            "nutrition_entry_confirmed",
            day_scope=True,
        )
    if payload.status != "unlogged":
        record_progress_weekly_action_completion(
            db, user, "nutrition", diary_dates=frozenset({payload.diary_date})
        )
    db.commit()
    return get_food_diary_day(db, user, payload.diary_date)


def _request_fingerprint(
    scope: str,
    payload: BaseModel,
    *,
    include_preview_token: bool = True,
) -> str:
    payload_data = payload.model_dump(mode="json")
    if not include_preview_token:
        payload_data.pop("preview_token", None)
    canonical = json.dumps(
        {"copy_scope": scope, **payload_data},
        ensure_ascii=True,
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(canonical.encode()).hexdigest()


def _normalize_idempotency_key(value: str) -> str:
    normalized = value.strip()
    if len(normalized) < 8 or len(normalized) > 128:
        raise FoodDiaryError("Idempotency-Key must contain 8 to 128 characters")
    return normalized


def _preview_token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _repeat_snapshot_value(value: object) -> object:
    if isinstance(value, (date,)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return str(value)
    return value


def _repeat_entry_snapshot(entry: FoodDiaryEntry) -> dict[str, object]:
    fields = (
        "id",
        "diary_date",
        "meal_type",
        "food_id",
        "recipe_id",
        "entry_kind",
        "nutrition_source",
        "amount",
        "amount_unit",
        "weight_g",
        "food_name",
        "food_brand",
        "energy_kcal_per_100g",
        "protein_g_per_100g",
        "fat_g_per_100g",
        "carbs_g_per_100g",
        "fiber_g_per_100g",
        "quick_energy_kcal",
        "quick_protein_g",
        "quick_fat_g",
        "quick_carbs_g",
        "serving_amount",
        "serving_unit",
        "serving_weight_g",
        "nutrition_basis_kind",
        "nutrition_basis_amount",
        "nutrition_basis_unit",
        "nutrition_snapshot",
        "nutrition_amount",
        "logged_at",
        "created_at",
        "updated_at",
    )
    return {field: _repeat_snapshot_value(getattr(entry, field)) for field in fields} | {
        "nutrition_confidence": diary_entry_confidence(entry)
    }


def _repeat_source_snapshot_hash(entries: list[FoodDiaryEntry]) -> str:
    canonical = json.dumps(
        [_repeat_entry_snapshot(entry) for entry in entries],
        ensure_ascii=True,
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _load_copy_source_entries(
    db: Session,
    user: User,
    *,
    scope: CopyScope,
    source_entry_id: int | None,
    source_date: date,
    source_meal_type: MealType | None,
    target_date: date,
    target_meal_type: MealType | None,
) -> list[FoodDiaryEntry]:
    _validate_diary_date(user, source_date)
    _validate_diary_date(user, target_date)
    _ensure_day_accepts_entries(db, user, target_date)
    if scope == "meal" and (source_date, source_meal_type) == (
        target_date,
        target_meal_type,
    ):
        raise FoodDiaryError("source and target meal must differ")
    if scope == "day" and source_date == target_date:
        raise FoodDiaryError("source and target day must differ")

    source_query = db.query(FoodDiaryEntry).filter(
        FoodDiaryEntry.user_id == user.id,
        FoodDiaryEntry.diary_date == source_date,
    )
    if scope == "product":
        source_query = source_query.filter(
            FoodDiaryEntry.id == source_entry_id,
            FoodDiaryEntry.meal_type == source_meal_type,
        )
    elif scope == "meal":
        source_query = source_query.filter(FoodDiaryEntry.meal_type == source_meal_type)
    source_entries = source_query.order_by(FoodDiaryEntry.id.asc()).all()
    if not source_entries:
        if scope == "product":
            raise FoodDiaryNotFoundError("source diary entry not found")
        raise FoodDiaryError(f"source {scope} is empty")
    return source_entries


def _copy_response(
    db: Session,
    operation: FoodDiaryCopyOperation,
    *,
    replayed: bool,
) -> FoodDiaryCopyResponse:
    entries = (
        db.query(FoodDiaryEntry)
        .filter(FoodDiaryEntry.copy_operation_id == operation.id)
        .order_by(FoodDiaryEntry.id.asc())
        .all()
    )
    return FoodDiaryCopyResponse(
        copy_scope=cast(CopyScope, operation.copy_scope),
        source_date=operation.source_date,
        source_meal_type=cast(MealType | None, operation.source_meal_type),
        target_date=operation.target_date,
        target_meal_type=cast(MealType | None, operation.target_meal_type),
        entries=[_serialize_entry(entry) for entry in entries],
        replayed=replayed,
    )


def _existing_copy_operation(
    db: Session,
    user: User,
    idempotency_key: str,
    fingerprint: str,
    record_replay: bool = False,
) -> FoodDiaryCopyResponse | None:
    operation = (
        db.query(FoodDiaryCopyOperation)
        .filter(
            FoodDiaryCopyOperation.user_id == user.id,
            FoodDiaryCopyOperation.idempotency_key == idempotency_key,
        )
        .first()
    )
    if operation is None:
        return None
    if operation.request_fingerprint != fingerprint:
        raise FoodDiaryConflictError("Idempotency-Key was already used for another request")
    if record_replay:
        operation.replay_count = (operation.replay_count or 0) + 1
        db.commit()
    return _copy_response(db, operation, replayed=True)


def _clone_entry(
    source: FoodDiaryEntry,
    *,
    target_date: date,
    target_meal_type: MealType,
    operation_id: int,
) -> FoodDiaryEntry:
    created_at = now_msk_naive()
    return FoodDiaryEntry(
        user_id=source.user_id,
        food_id=source.food_id,
        recipe_id=source.recipe_id,
        copy_operation_id=operation_id,
        created_at=created_at,
        updated_at=created_at,
        copied_from_entry_id=source.id,
        diary_date=target_date,
        meal_type=target_meal_type,
        logged_at=source.logged_at,
        entry_kind=source.entry_kind,
        nutrition_source=source.nutrition_source,
        amount=source.amount,
        amount_unit=source.amount_unit,
        weight_g=source.weight_g,
        food_name=source.food_name,
        food_brand=source.food_brand,
        energy_kcal_per_100g=source.energy_kcal_per_100g,
        protein_g_per_100g=source.protein_g_per_100g,
        fat_g_per_100g=source.fat_g_per_100g,
        carbs_g_per_100g=source.carbs_g_per_100g,
        fiber_g_per_100g=source.fiber_g_per_100g,
        quick_energy_kcal=source.quick_energy_kcal,
        quick_protein_g=source.quick_protein_g,
        quick_fat_g=source.quick_fat_g,
        quick_carbs_g=source.quick_carbs_g,
        serving_amount=source.serving_amount,
        serving_unit=source.serving_unit,
        serving_weight_g=source.serving_weight_g,
        nutrition_basis_kind=source.nutrition_basis_kind,
        nutrition_basis_amount=source.nutrition_basis_amount,
        nutrition_basis_unit=source.nutrition_basis_unit,
        nutrition_snapshot=source.nutrition_snapshot,
        nutrition_amount=source.nutrition_amount,
    )


def _copy_preview_response(
    db: Session,
    preview: FoodDiaryRepeatPreview,
    entries: list[FoodDiaryEntry],
    token: str,
) -> FoodDiaryCopyPreviewResponse:
    return FoodDiaryCopyPreviewResponse(
        copy_scope=cast(CopyScope, preview.copy_scope),
        source_date=preview.source_date,
        source_meal_type=cast(MealType | None, preview.source_meal_type),
        target_date=preview.target_date,
        target_meal_type=cast(MealType | None, preview.target_meal_type),
        entries=[_serialize_entry(entry) for entry in entries],
        preview_token=token,
        previewed_at=preview.created_at,
    )


def _perform_preview(
    db: Session,
    user: User,
    *,
    scope: CopyScope,
    payload: BaseModel,
    source_entry_id: int | None,
    source_date: date,
    source_meal_type: MealType | None,
    target_date: date,
    target_meal_type: MealType | None,
) -> FoodDiaryCopyPreviewResponse:
    source_entries = _load_copy_source_entries(
        db,
        user,
        scope=scope,
        source_entry_id=source_entry_id,
        source_date=source_date,
        source_meal_type=source_meal_type,
        target_date=target_date,
        target_meal_type=target_meal_type,
    )
    token = secrets.token_urlsafe(32)
    preview = FoodDiaryRepeatPreview(
        user_id=user.id,
        token_hash=_preview_token_hash(token),
        request_fingerprint=_request_fingerprint(
            scope,
            payload,
            include_preview_token=False,
        ),
        source_snapshot_hash=_repeat_source_snapshot_hash(source_entries),
        copy_scope=scope,
        source_entry_id=source_entry_id,
        source_date=source_date,
        source_meal_type=source_meal_type,
        target_date=target_date,
        target_meal_type=target_meal_type,
    )
    db.add(preview)
    try:
        db.flush()
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise FoodDiaryConflictError("repeat preview could not be created") from exc
    db.refresh(preview)
    return _copy_preview_response(db, preview, source_entries, token)


def _record_repeat_persistence_failure(
    db: Session,
    user: User,
    preview_id: int,
) -> None:
    preview = (
        db.query(FoodDiaryRepeatPreview)
        .filter(
            FoodDiaryRepeatPreview.id == preview_id,
            FoodDiaryRepeatPreview.user_id == user.id,
        )
        .first()
    )
    if preview is None:
        return
    preview.persistence_failure_count += 1
    try:
        db.commit()
    except IntegrityError:
        db.rollback()


def _perform_copy(
    db: Session,
    user: User,
    *,
    scope: CopyScope,
    payload: BaseModel,
    idempotency_key: str,
    source_entry_id: int | None,
    source_date: date,
    source_meal_type: MealType | None,
    target_date: date,
    target_meal_type: MealType | None,
    require_empty_meal: bool = False,
) -> FoodDiaryCopyResponse:
    _lock_diary_user(db, user)
    key = _normalize_idempotency_key(idempotency_key)
    fingerprint = _request_fingerprint(scope, payload)
    replay = _existing_copy_operation(db, user, key, fingerprint, record_replay=True)
    if replay is not None:
        return replay

    if (
        require_empty_meal
        and db.query(FoodDiaryEntry.id)
        .filter(
            FoodDiaryEntry.user_id == user.id,
            FoodDiaryEntry.diary_date == target_date,
            FoodDiaryEntry.meal_type == target_meal_type,
        )
        .first()
    ):
        raise FoodDiaryConflictError("target meal is not empty")

    preview = (
        db.query(FoodDiaryRepeatPreview)
        .filter(
            FoodDiaryRepeatPreview.user_id == user.id,
            FoodDiaryRepeatPreview.token_hash == _preview_token_hash(payload.preview_token),
        )
        .with_for_update()
        .first()
    )
    if preview is None:
        raise FoodDiaryConflictError("repeat preview is missing or expired")
    if preview.request_fingerprint != _request_fingerprint(
        scope,
        payload,
        include_preview_token=False,
    ):
        raise FoodDiaryConflictError("repeat preview does not match the request")
    if preview.confirmed_at is not None:
        raise FoodDiaryConflictError("repeat preview was already confirmed")

    source_entries = _load_copy_source_entries(
        db,
        user,
        scope=scope,
        source_entry_id=source_entry_id,
        source_date=source_date,
        source_meal_type=source_meal_type,
        target_date=target_date,
        target_meal_type=target_meal_type,
    )
    if _repeat_source_snapshot_hash(source_entries) != preview.source_snapshot_hash:
        raise FoodDiaryConflictError("repeat preview is stale; request a new preview")

    operation = FoodDiaryCopyOperation(
        user_id=user.id,
        preview_id=preview.id,
        idempotency_key=key,
        request_fingerprint=fingerprint,
        copy_scope=scope,
        source_entry_id=source_entry_id,
        source_date=source_date,
        source_meal_type=source_meal_type,
        target_date=target_date,
        target_meal_type=target_meal_type,
    )
    db.add(operation)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        replay = _existing_copy_operation(db, user, key, fingerprint, record_replay=True)
        if replay is None:
            _record_repeat_persistence_failure(db, user, preview.id)
            raise FoodDiaryConflictError("copy request could not be completed")
        return replay

    for source in source_entries:
        destination_meal = (
            cast(MealType, source.meal_type) if scope == "day" else cast(MealType, target_meal_type)
        )
        db.add(
            _clone_entry(
                source,
                target_date=target_date,
                target_meal_type=destination_meal,
                operation_id=operation.id,
            )
        )
    record_lifecycle_milestone(
        db,
        user,
        "nutrition_entry_confirmed",
        day_scope=True,
    )
    record_progress_weekly_action_completion(
        db, user, "nutrition", diary_dates=frozenset({target_date})
    )
    _check_batch_balance(db, user, {entry.recipe_id for entry in source_entries})
    preview.confirmed_at = now_msk_naive()
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        replay = _existing_copy_operation(db, user, key, fingerprint, record_replay=True)
        if replay is not None:
            return replay
        _record_repeat_persistence_failure(db, user, preview.id)
        raise FoodDiaryConflictError("copy request could not be completed")
    return _copy_response(db, operation, replayed=False)


def preview_diary_product(
    db: Session,
    user: User,
    payload: FoodDiaryCopyProductPreview,
) -> FoodDiaryCopyPreviewResponse:
    return _perform_preview(
        db,
        user,
        scope="product",
        payload=payload,
        source_entry_id=payload.source_entry_id,
        source_date=payload.source_date,
        source_meal_type=payload.source_meal_type,
        target_date=payload.target_date,
        target_meal_type=payload.target_meal_type,
    )


def preview_diary_meal(
    db: Session,
    user: User,
    payload: FoodDiaryCopyMealPreview,
) -> FoodDiaryCopyPreviewResponse:
    return _perform_preview(
        db,
        user,
        scope="meal",
        payload=payload,
        source_entry_id=None,
        source_date=payload.source_date,
        source_meal_type=payload.source_meal_type,
        target_date=payload.target_date,
        target_meal_type=payload.target_meal_type,
    )


def preview_diary_day(
    db: Session,
    user: User,
    payload: FoodDiaryCopyDayPreview,
) -> FoodDiaryCopyPreviewResponse:
    return _perform_preview(
        db,
        user,
        scope="day",
        payload=payload,
        source_entry_id=None,
        source_date=payload.source_date,
        source_meal_type=None,
        target_date=payload.target_date,
        target_meal_type=None,
    )


def copy_diary_product(
    db: Session,
    user: User,
    payload: FoodDiaryCopyProduct,
    idempotency_key: str,
) -> FoodDiaryCopyResponse:
    return _perform_copy(
        db,
        user,
        scope="product",
        payload=payload,
        idempotency_key=idempotency_key,
        source_entry_id=payload.source_entry_id,
        source_date=payload.source_date,
        source_meal_type=payload.source_meal_type,
        target_date=payload.target_date,
        target_meal_type=payload.target_meal_type,
    )


def copy_diary_meal(
    db: Session,
    user: User,
    payload: FoodDiaryCopyMeal,
    idempotency_key: str,
    require_empty_meal: bool = False,
) -> FoodDiaryCopyResponse:
    return _perform_copy(
        db,
        user,
        scope="meal",
        payload=payload,
        idempotency_key=idempotency_key,
        source_entry_id=None,
        source_date=payload.source_date,
        source_meal_type=payload.source_meal_type,
        target_date=payload.target_date,
        target_meal_type=payload.target_meal_type,
        require_empty_meal=require_empty_meal,
    )


def copy_diary_day(
    db: Session,
    user: User,
    payload: FoodDiaryCopyDay,
    idempotency_key: str,
) -> FoodDiaryCopyResponse:
    return _perform_copy(
        db,
        user,
        scope="day",
        payload=payload,
        idempotency_key=idempotency_key,
        source_entry_id=None,
        source_date=payload.source_date,
        source_meal_type=None,
        target_date=payload.target_date,
        target_meal_type=None,
    )
