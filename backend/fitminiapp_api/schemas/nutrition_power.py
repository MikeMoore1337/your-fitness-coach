from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from fitminiapp_api.schemas.food import FoodResponse
from fitminiapp_api.schemas.food_diary import (
    DiaryAmountUnit,
    FoodDiaryEntryResponse,
    FoodDiaryNutrition,
    FoodDiaryTargets,
    MealType,
)

TemplateItemKind = Literal["food", "recipe"]
TemplateAmountUnit = Literal["g", "ml", "serving"]
NaturalInputStatus = Literal["matched", "ambiguous", "unresolved", "excluded"]
NaturalCandidateSource = Literal[
    "alias", "personal", "favorite", "frequent", "recent", "shared", "local"
]


class NutritionMealTemplateItemInput(BaseModel):
    food_id: int | None = Field(default=None, gt=0)
    recipe_id: int | None = Field(default=None, gt=0)
    amount: Decimal = Field(gt=0, max_digits=10, decimal_places=3, allow_inf_nan=False)
    amount_unit: TemplateAmountUnit = "g"

    @model_validator(mode="after")
    def require_single_source(self) -> NutritionMealTemplateItemInput:
        if (self.food_id is None) == (self.recipe_id is None):
            raise ValueError("exactly one of food_id or recipe_id must be provided")
        if self.recipe_id is not None and self.amount_unit != "g":
            raise ValueError("recipe template items must use grams")
        return self


class NutritionMealTemplateCreate(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    items: list[NutritionMealTemplateItemInput] = Field(min_length=1, max_length=100)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("name must not be blank")
        return normalized


class NutritionMealTemplateUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=128)
    items: list[NutritionMealTemplateItemInput] | None = Field(
        default=None,
        min_length=1,
        max_length=100,
    )

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("name must not be blank")
        return normalized

    @model_validator(mode="after")
    def require_change(self) -> NutritionMealTemplateUpdate:
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("name must not be null")
        if "items" in self.model_fields_set and self.items is None:
            raise ValueError("items must not be null")
        return self


class NutritionMealTemplateItemResponse(BaseModel):
    id: int
    position: int
    item_kind: TemplateItemKind
    food_id: int | None
    recipe_id: int | None
    name: str
    brand: str | None
    amount: Decimal
    amount_unit: TemplateAmountUnit
    weight_g: Decimal | None
    nutrition: FoodDiaryNutrition | None
    available: bool
    message: str | None = None


class NutritionMealTemplateResponse(BaseModel):
    id: int
    name: str
    items: list[NutritionMealTemplateItemResponse]
    total_weight_g: Decimal | None
    totals: FoodDiaryNutrition
    created_at: datetime
    updated_at: datetime


class NutritionMealTemplateListResponse(BaseModel):
    items: list[NutritionMealTemplateResponse]
    total: int = Field(ge=0)
    limit: int = Field(ge=1)
    offset: int = Field(ge=0)


class NutritionMealTemplateInsertRequest(BaseModel):
    diary_date: date
    meal_type: MealType


class FoodDiaryBatchItem(BaseModel):
    food_id: int | None = Field(default=None, gt=0)
    recipe_id: int | None = Field(default=None, gt=0)
    amount: Decimal = Field(gt=0, max_digits=10, decimal_places=3, allow_inf_nan=False)
    amount_unit: DiaryAmountUnit = "g"

    @model_validator(mode="after")
    def require_single_source(self) -> FoodDiaryBatchItem:
        if (self.food_id is None) == (self.recipe_id is None):
            raise ValueError("exactly one of food_id or recipe_id must be provided")
        if self.recipe_id is not None and self.amount_unit != "g":
            raise ValueError("recipe diary entries must use grams")
        return self


class FoodDiaryBatchResponse(BaseModel):
    operation_kind: Literal["meal_template", "natural_input", "suggestion", "planned_item"]
    diary_date: date
    meal_type: MealType
    entries: list[FoodDiaryEntryResponse]
    replayed: bool


class NaturalInputPreviewRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)

    @field_validator("text")
    @classmethod
    def normalize_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("text must not be blank")
        return normalized


class NaturalFoodCandidate(BaseModel):
    food: FoodResponse
    source: NaturalCandidateSource


class NaturalInputRowResponse(BaseModel):
    row_id: str
    raw_text: str
    name: str
    amount: Decimal | None
    amount_unit: TemplateAmountUnit | None
    unit_inferred: bool
    status: NaturalInputStatus
    selected_food_id: int | None
    selected_food: FoodResponse | None
    nutrition: FoodDiaryNutrition | None = None
    candidates: list[NaturalFoodCandidate] = Field(default_factory=list)
    message: str | None = None


class NaturalInputPreviewResponse(BaseModel):
    rows: list[NaturalInputRowResponse]


class NaturalInputCommitItem(BaseModel):
    row_id: str = Field(min_length=1, max_length=32)
    food_id: int = Field(gt=0)
    amount: Decimal = Field(gt=0, max_digits=10, decimal_places=3, allow_inf_nan=False)
    amount_unit: DiaryAmountUnit


class NaturalInputCommitRequest(BaseModel):
    diary_date: date
    meal_type: MealType
    items: list[NaturalInputCommitItem] = Field(min_length=1, max_length=100)


SuggestionSource = Literal[
    "recent",
    "frequent",
    "favorite",
    "used",
    "saved_template",
    "personal_recipe",
]
SuggestionCandidateKind = Literal["food", "recipe", "template", "combination"]
SuggestionItemKind = Literal["food", "recipe"]
SuggestionReason = Literal[
    "protein_fit",
    "lower_known_fat",
    "recent",
    "frequent",
    "favorite",
    "used",
    "saved_template",
    "personal_recipe",
    "partial_nutrition",
]


class NutritionSuggestionItem(BaseModel):
    position: int = Field(ge=0)
    item_kind: SuggestionItemKind
    food_id: int | None = Field(default=None, gt=0)
    recipe_id: int | None = Field(default=None, gt=0)
    name: str
    brand: str | None
    amount: Decimal = Field(gt=0, max_digits=10, decimal_places=3, allow_inf_nan=False)
    amount_unit: DiaryAmountUnit
    nutrition: FoodDiaryNutrition
    nutrition_confidence: Literal["exact", "approximate", "partial"]

    @model_validator(mode="after")
    def require_single_source(self) -> NutritionSuggestionItem:
        if (self.food_id is None) == (self.recipe_id is None):
            raise ValueError("exactly one of food_id or recipe_id must be provided")
        if self.recipe_id is not None and self.amount_unit != "g":
            raise ValueError("recipe suggestion items must use grams")
        return self


class NutritionSuggestionCandidate(BaseModel):
    candidate_id: str
    candidate_kind: SuggestionCandidateKind
    deviation: FoodDiaryTargets | None = None
    identity_id: int = Field(gt=0)
    name: str
    items: list[NutritionSuggestionItem] = Field(min_length=1, max_length=100)
    nutrition: FoodDiaryNutrition
    nutrition_confidence: Literal["exact", "approximate", "partial"]
    sources: list[SuggestionSource] = Field(min_length=1)
    reasons: list[SuggestionReason] = Field(min_length=1)


class NutritionSuggestionsResponse(BaseModel):
    mode: Literal["deterministic"] = "deterministic"
    diary_date: date
    targets: FoodDiaryTargets | None
    remaining: FoodDiaryTargets | None
    remaining_confidence: Literal["exact", "approximate", "partial"] | None
    remaining_includes_plan: bool = False
    not_calculable: bool = False
    limitations: list[str] = Field(default_factory=list)
    candidates: list[NutritionSuggestionCandidate] = Field(default_factory=list)
    max_candidates: int = Field(ge=1)


class NutritionSuggestionBaseRequest(BaseModel):
    diary_date: date
    meal_type: MealType
    items: list[FoodDiaryBatchItem] = Field(min_length=1, max_length=100)


class NutritionSuggestionConstraints(BaseModel):
    max_energy_kcal: Decimal | None = Field(
        default=None, ge=0, le=10000, max_digits=8, decimal_places=2, allow_inf_nan=False
    )
    max_protein_g: Decimal | None = Field(
        default=None, ge=0, le=1000, max_digits=7, decimal_places=3, allow_inf_nan=False
    )
    max_fat_g: Decimal | None = Field(
        default=None, ge=0, le=1000, max_digits=7, decimal_places=3, allow_inf_nan=False
    )
    max_carbs_g: Decimal | None = Field(
        default=None, ge=0, le=1000, max_digits=7, decimal_places=3, allow_inf_nan=False
    )
    excluded_food_ids: list[int] = Field(default_factory=list, max_length=50)
    preferred_food_ids: list[int] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def validate_food_choices(self) -> NutritionSuggestionConstraints:
        excluded = set(self.excluded_food_ids)
        preferred = set(self.preferred_food_ids)
        if (
            any(food_id <= 0 for food_id in excluded | preferred)
            or len(excluded) != len(self.excluded_food_ids)
            or len(preferred) != len(self.preferred_food_ids)
            or excluded & preferred
        ):
            raise ValueError("food preferences must be positive, unique and non-conflicting")
        return self


class NutritionSuggestionPreviewRequest(NutritionSuggestionBaseRequest):
    constraints: NutritionSuggestionConstraints | None = None


class NutritionSuggestionCommitRequest(NutritionSuggestionPreviewRequest):
    preview_token: str | None = Field(
        default=None,
        min_length=64,
        max_length=64,
        pattern=r"^[0-9a-f]{64}$",
        description="Нужен для новой записи; без него разрешён только повтор прежней операции.",
    )


class NutritionSuggestionPreviewResponse(BaseModel):
    diary_date: date
    meal_type: MealType
    items: list[NutritionSuggestionItem]
    before: FoodDiaryNutrition
    addition: FoodDiaryNutrition
    after: FoodDiaryNutrition
    diary: FoodDiaryNutrition
    planned: FoodDiaryNutrition | None
    projected_after: FoodDiaryNutrition | None
    targets: FoodDiaryTargets | None
    remaining_after: FoodDiaryTargets | None
    target_id: int | None
    target_source: str | None
    target_effective_from: date | None
    target_weight_kg: Decimal | None
    target_goal: str | None
    target_estimated_bmr_kcal: int | None = Field(description="Расчётный BMR сохранённой цели.")
    target_estimated_tdee_kcal: int | None = Field(description="Расчётный TDEE сохранённой цели.")
    constraint_status: Literal["not_set", "satisfied", "violated", "unknown"]
    constraint_messages: list[str]
    preference_message: str | None
    preview_token: str


class FoodSearchAliasCreate(BaseModel):
    alias: str = Field(min_length=1, max_length=128)
    food_id: int = Field(gt=0)

    @field_validator("alias")
    @classmethod
    def normalize_alias(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("alias must not be blank")
        return normalized


class FoodSearchAliasUpdate(BaseModel):
    alias: str | None = Field(default=None, min_length=1, max_length=128)
    food_id: int | None = Field(default=None, gt=0)

    @field_validator("alias")
    @classmethod
    def normalize_alias(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = " ".join(value.split())
        if not normalized:
            raise ValueError("alias must not be blank")
        return normalized

    @model_validator(mode="after")
    def require_change(self) -> FoodSearchAliasUpdate:
        if not self.model_fields_set:
            raise ValueError("at least one field must be provided")
        if "alias" in self.model_fields_set and self.alias is None:
            raise ValueError("alias must not be null")
        if "food_id" in self.model_fields_set and self.food_id is None:
            raise ValueError("food_id must not be null")
        return self


class FoodSearchAliasResponse(BaseModel):
    id: int
    alias: str
    food_id: int | None
    food_name: str | None
    food_brand: str | None
    available: bool
    created_at: datetime
    updated_at: datetime


class FoodSearchAliasListResponse(BaseModel):
    items: list[FoodSearchAliasResponse]
