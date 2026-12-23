from __future__ import annotations

import hashlib
import json
import math
from dataclasses import dataclass
from statistics import median

from sqlalchemy import or_
from sqlalchemy.orm import Session, selectinload

from fitminiapp_api.core.timezone import now_for_user_naive, today_for_user
from fitminiapp_api.models.exercise import Exercise, ExerciseAlternative
from fitminiapp_api.models.program import (
    TrainingBlock,
    TrainingBlockPriorityMuscle,
    UserProgram,
    UserWorkout,
    UserWorkoutExercise,
    UserWorkoutSet,
    WorkoutAdaptation,
)
from fitminiapp_api.models.user import User
from fitminiapp_api.schemas.workout import WorkoutAdaptationRequest
from fitminiapp_api.services.audit import record_audit_event
from fitminiapp_api.services.equipment_profiles import load_active_equipment_profile
from fitminiapp_api.services.equipment_requirements import exercise_equipment_requirements
from fitminiapp_api.services.exercise_catalog import (
    _source_exercise_slug,
    get_visible_exercise_display_map,
)
from fitminiapp_api.services.exercise_catalog_metadata import (
    CANONICAL_EXERCISE_REDIRECTS,
    exercise_catalog_metadata,
)
from fitminiapp_api.services.exercise_guide_media import get_guide_media_preview
from fitminiapp_api.services.prescription_semantics import (
    compatible_for_substitution,
    parse_prescription_plan,
    prescription_json,
)
from fitminiapp_api.services.workout_metrics import (
    exercise_metric_type,
    workout_exercise_metric_type,
)
from fitminiapp_api.services.workout_sides import side_facts_present

RULESET_VERSION = "workout-adaptation-v2"
ACTIVE_SECONDS_PER_SET = 45
TRANSITION_SECONDS_PER_EXERCISE = 60
CORE_GROUP_COUNT = 2


class WorkoutAdaptationError(ValueError):
    def __init__(
        self,
        detail: str,
        *,
        status_code: int = 409,
        outcome: str | None = None,
    ) -> None:
        super().__init__(detail)
        self.detail = detail
        self.status_code = status_code
        self.outcome = outcome


@dataclass(frozen=True)
class AlternativeCandidate:
    exercise: Exercise
    equipment_ids: tuple[str, ...]
    score: int
    reason_keys: tuple[str, ...]


def _effective_exercise_id(exercise: Exercise) -> int:
    return exercise.source_exercise_id or exercise.id


def _equipment_ids(exercise: Exercise) -> tuple[str, ...]:
    return tuple(link.equipment.identifier for link in exercise.equipment_links)


def _primary_muscle_ids(exercise: Exercise) -> set[int]:
    return {link.muscle_id for link in exercise.muscle_links if link.role == "primary"}


def _ordered_groups(workout: UserWorkout) -> list[list[UserWorkoutExercise]]:
    groups: list[list[UserWorkoutExercise]] = []
    supersets: dict[int, list[UserWorkoutExercise]] = {}
    for item in sorted(workout.exercises, key=lambda row: (row.sort_order, row.id)):
        if item.superset_group is None:
            groups.append([item])
            continue
        if item.superset_group not in supersets:
            supersets[item.superset_group] = []
            groups.append(supersets[item.superset_group])
        supersets[item.superset_group].append(item)
    return groups


def _priority_muscle_ids(db: Session, workout: UserWorkout) -> set[int]:
    return {
        row[0]
        for row in (
            db.query(TrainingBlockPriorityMuscle.muscle_id)
            .join(
                TrainingBlock,
                TrainingBlock.id == TrainingBlockPriorityMuscle.training_block_id,
            )
            .filter(
                TrainingBlock.user_program_id == workout.user_program_id,
                TrainingBlock.status.in_({"planned", "active"}),
                TrainingBlock.start_date <= workout.scheduled_date,
                TrainingBlock.end_date >= workout.scheduled_date,
            )
            .all()
        )
    }


def _priority_by_exercise_id(db: Session, workout: UserWorkout) -> dict[int, str]:
    priority_muscles = _priority_muscle_ids(db, workout)
    result: dict[int, str] = {}
    for index, group in enumerate(_ordered_groups(workout)):
        priority = "core" if index < CORE_GROUP_COUNT else "accessory"
        if (
            priority != "core"
            and priority_muscles
            and any(_primary_muscle_ids(item.exercise) & priority_muscles for item in group)
        ):
            priority = "priority"
        for item in group:
            result[item.id] = priority
    return result


def _comparable_elapsed(workout: UserWorkout, previous: UserWorkout) -> float | None:
    def signature(row: UserWorkoutExercise) -> tuple:
        return (
            row.exercise_id,
            row.prescribed_sets,
            row.prescribed_reps,
            row.prescribed_duration_minutes,
            row.rest_seconds,
            row.superset_group,
            row.prescription,
        )

    if (
        previous.started_at_utc is None
        or previous.completed_at_utc is None
        or previous.completed_at_utc <= previous.started_at_utc
        or [signature(row) for row in workout.exercises]
        != [signature(row) for row in previous.exercises]
        or any(
            len(row.sets) != row.prescribed_sets or not all(item.is_completed for item in row.sets)
            for row in previous.exercises
        )
    ):
        return None
    return (previous.completed_at_utc - previous.started_at_utc).total_seconds()


def _include_previous_pace(db: Session, workout: UserWorkout, items: list[dict]) -> None:
    # Only add observed overhead. Never use a fast session to shorten scheduled rests.
    total_sets = sum(item["prescribed_sets"] for item in items)
    if not total_sets:
        return
    history = (
        db.query(UserWorkout)
        .options(selectinload(UserWorkout.exercises).selectinload(UserWorkoutExercise.sets))
        .filter(
            UserWorkout.user_program_id == workout.user_program_id,
            UserWorkout.day_number == workout.day_number,
            UserWorkout.status == "completed",
            UserWorkout.scheduled_date < workout.scheduled_date,
            UserWorkout.plan_revision_number == workout.plan_revision_number,
            UserWorkout.completed_at_utc.is_not(None),
            UserWorkout.started_at_utc.is_not(None),
        )
        .order_by(UserWorkout.scheduled_date.desc(), UserWorkout.id.desc())
        .limit(5)
        .all()
    )
    samples = [
        seconds for row in history if (seconds := _comparable_elapsed(workout, row)) is not None
    ]
    if len(samples) >= 2:
        extra = math.ceil((median(samples) - _estimated_seconds(items)) / total_sets)
        if extra > 0:
            for item in items:
                item["observed_extra_seconds_per_set"] = extra


def _exercise_seconds(item: dict) -> int:
    plan = parse_prescription_plan(item.get("prescription"))
    if plan is None:
        minutes = item.get("prescribed_duration_minutes")
        if minutes:
            return minutes * 60
        return (
            item["prescribed_sets"] * ACTIVE_SECONDS_PER_SET
            + max(item["prescribed_sets"] - 1, 0) * item["rest_seconds"]
        )

    total = 0
    for segment in plan.segments:
        duration = segment.duration_target
        if duration is None:
            total += ACTIVE_SECONDS_PER_SET
        else:
            total += (duration.value_minutes or duration.max_minutes or 0) * 60
        if segment.position < len(plan.segments):
            total += segment.rest_after_seconds
    return total


def _estimated_seconds(exercises: list[dict]) -> int:
    return sum(
        _exercise_seconds(item)
        + TRANSITION_SECONDS_PER_EXERCISE
        + item.get("observed_extra_seconds_per_set", 0) * item.get("prescribed_sets", 1)
        for item in exercises
    )


def _contains_warmup(item: dict) -> bool:
    plan = parse_prescription_plan(item.get("prescription"))
    return plan is not None and any(segment.role == "warmup" for segment in plan.segments)


def _estimated_minutes(exercises: list[dict]) -> int:
    return math.ceil(_estimated_seconds(exercises) / 60)


def _exercise_payload(
    item: UserWorkoutExercise,
    *,
    exercise: Exercise,
    priority: str,
) -> dict:
    return {
        "workout_exercise_id": item.id,
        "exercise_id": exercise.id,
        "title": exercise.title,
        "equipment_ids": list(_equipment_ids(exercise)),
        "prescribed_sets": item.prescribed_sets,
        "prescribed_duration_minutes": item.prescribed_duration_minutes,
        "prescribed_reps": item.prescribed_reps,
        "rest_seconds": item.rest_seconds,
        "sort_order": item.sort_order,
        "superset_group": item.superset_group,
        "prescription": item.prescription,
        "priority": priority,
    }


def _snapshot(
    db: Session,
    workout: UserWorkout,
    current_user: User,
    *,
    visible: dict[int, Exercise] | None = None,
) -> dict:
    visible = visible or get_visible_exercise_display_map(db, current_user)
    priorities = _priority_by_exercise_id(db, workout)
    exercises = []
    for item in sorted(workout.exercises, key=lambda row: (row.sort_order, row.id)):
        display = visible.get(_effective_exercise_id(item.exercise), item.exercise)
        exercises.append(_exercise_payload(item, exercise=display, priority=priorities[item.id]))
    return {
        "workout_id": workout.id,
        "scheduled_date": workout.scheduled_date.isoformat(),
        "status": workout.status,
        "adaptation_ids": [item.id for item in workout.adaptations],
        "exercises": exercises,
    }


def _request_payload(payload: WorkoutAdaptationRequest) -> dict:
    return payload.model_dump(mode="json", exclude={"preview_token"}, exclude_none=True)


def _preview_token(snapshot: dict, request: dict, changes: list[dict]) -> str:
    document = {
        "ruleset_version": RULESET_VERSION,
        "snapshot": snapshot,
        "request": request,
        "changes": changes,
    }
    encoded = json.dumps(document, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def _validate_today_state(
    workout: UserWorkout,
    current_user: User,
    *,
    safety: bool,
    allow_in_progress: bool = False,
) -> None:
    if workout.scheduled_date != today_for_user(current_user):
        raise WorkoutAdaptationError(
            "Можно адаптировать только тренировку на сегодня",
            outcome="rejected_stale",
        )
    allowed = {"planned"}
    if safety or allow_in_progress:
        allowed.add("in_progress")
    if workout.status not in allowed:
        raise WorkoutAdaptationError(
            "Изменить состав можно только до начала тренировки",
            outcome="rejected_stale",
        )
    if workout.user_program is None or not workout.user_program.is_active:
        raise WorkoutAdaptationError("Программа сейчас неактивна", outcome="rejected_stale")


def _find_workout_exercise(workout: UserWorkout, workout_exercise_id: int | None):
    item = next(
        (row for row in workout.exercises if row.id == workout_exercise_id),
        None,
    )
    if item is None:
        raise WorkoutAdaptationError("Упражнение не входит в эту тренировку", status_code=404)
    return item


def _performed_exercises(db: Session, user_id: int) -> set[int]:
    rows = (
        db.query(Exercise.id, Exercise.source_exercise_id)
        .join(UserWorkoutExercise, UserWorkoutExercise.exercise_id == Exercise.id)
        .join(UserWorkout, UserWorkout.id == UserWorkoutExercise.workout_id)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            UserProgram.user_id == user_id,
            UserWorkout.status == "completed",
            UserWorkoutExercise.sets.any(UserWorkoutSet.is_completed.is_(True)),
        )
        .distinct()
    )
    return {source_id or exercise_id for exercise_id, source_id in rows}


def _alternative_candidates(
    db: Session,
    current_user: User,
    target: UserWorkoutExercise,
    available_equipment_ids: set[str],
    *,
    visible: dict[int, Exercise] | None = None,
    pairs: list[ExerciseAlternative] | None = None,
    performed: set[int] | None = None,
    allow_catalog_fallback: bool = False,
    active_profile: dict | None = None,
) -> list[AlternativeCandidate]:
    from fitminiapp_api.services.training_preferences import avoided_exercise_ids

    visible = visible or get_visible_exercise_display_map(db, current_user)
    avoided_ids = avoided_exercise_ids(current_user.profile)
    target_id = _effective_exercise_id(target.exercise)
    if performed is None:
        performed = _performed_exercises(db, current_user.id)
    if pairs is None:
        pairs = (
            db.query(ExerciseAlternative)
            .filter(
                or_(
                    ExerciseAlternative.exercise_id == target_id,
                    ExerciseAlternative.alternative_exercise_id == target_id,
                )
            )
            .all()
        )
    curated_ids = {
        pair.alternative_exercise_id if pair.exercise_id == target_id else pair.exercise_id
        for pair in pairs
        if target_id in {pair.exercise_id, pair.alternative_exercise_id}
    }
    candidate_ids = set(visible) if allow_catalog_fallback else curated_ids
    target_metric = workout_exercise_metric_type(target)
    target_metadata = exercise_catalog_metadata(_source_exercise_slug(target.exercise))
    target_muscles = _primary_muscle_ids(target.exercise)
    candidates = []
    for candidate_id in candidate_ids:
        exercise = visible.get(candidate_id)
        if exercise is None or _effective_exercise_id(exercise) in avoided_ids:
            continue
        if exercise_metric_type(exercise) != target_metric:
            continue
        equipment_ids = _equipment_ids(exercise)
        if active_profile is not None:
            required = exercise_equipment_requirements(exercise)
            available = available_equipment_ids | (
                set(active_profile["equipment_ids"]) & {"rack", "pullup_bar", "dip_bars"}
            )
            if required is None or not set(required).issubset(available):
                continue
            equipment_ids = tuple(sorted(set(equipment_ids) | set(required)))
        elif equipment_ids and not set(equipment_ids).issubset(available_equipment_ids):
            continue
        if _effective_exercise_id(exercise) == target_id:
            continue
        metadata = exercise_catalog_metadata(_source_exercise_slug(exercise))
        reason_keys: list[str] = []
        score = 0
        if _effective_exercise_id(exercise) in curated_ids:
            score += 100
            reason_keys.append("curated_pair")
        if (
            target_metadata
            and metadata
            and target_metadata["movement_pattern"]
            and metadata["movement_pattern"] == target_metadata["movement_pattern"]
        ):
            score += 50
            reason_keys.append("movement_pattern")
        if target_muscles & _primary_muscle_ids(exercise):
            score += 30
            reason_keys.append("primary_muscle")
        # Variant tags alone do not establish that two movements are interchangeable.
        if "curated_pair" not in reason_keys and not {
            "movement_pattern",
            "primary_muscle",
        }.issubset(reason_keys):
            continue
        if target_metadata and metadata:
            if set(target_metadata["machine_variant_tags"]) & set(metadata["machine_variant_tags"]):
                score += 5
                reason_keys.append("machine_variant")
            if set(target_metadata["execution_variant_tags"]) & set(
                metadata["execution_variant_tags"]
            ):
                score += 5
                reason_keys.append("execution_variant")
        if _effective_exercise_id(exercise) in performed:
            score += 1
            reason_keys.append("previously_performed")
        candidates.append(
            AlternativeCandidate(
                exercise=exercise,
                equipment_ids=equipment_ids,
                score=score,
                reason_keys=tuple(reason_keys),
            )
        )
    return sorted(
        candidates,
        key=lambda item: (
            -item.score,
            item.exercise.title.casefold(),
            _effective_exercise_id(item.exercise),
        ),
    )


def list_compatible_alternatives(
    db: Session,
    current_user: User,
    workout: UserWorkout,
    workout_exercise_id: int,
    available_equipment_ids: set[str],
) -> list[dict]:
    _validate_today_state(workout, current_user, safety=False, allow_in_progress=True)
    target = _find_workout_exercise(workout, workout_exercise_id)
    _replacement_boundary(
        workout, target, remaining_only=any(row.is_completed for row in target.sets)
    )
    used_ids = {_effective_exercise_id(item.exercise) for item in workout.exercises}
    alternatives = []
    active_profile, _revision = load_active_equipment_profile(db, current_user.id)
    for candidate in _alternative_candidates(
        db,
        current_user,
        target,
        available_equipment_ids,
        allow_catalog_fallback=workout.status == "planned",
        active_profile=active_profile,
    ):
        if _effective_exercise_id(candidate.exercise) in used_ids:
            continue
        source_slug = _source_exercise_slug(candidate.exercise)
        metadata = exercise_catalog_metadata(source_slug)
        media = get_guide_media_preview(CANONICAL_EXERCISE_REDIRECTS.get(source_slug, source_slug))
        alternatives.append(
            {
                "exercise_id": candidate.exercise.id,
                "title": candidate.exercise.title,
                "aliases": list(metadata["aliases"]) if metadata else [],
                "equipment_ids": list(candidate.equipment_ids),
                "score": candidate.score,
                "reason_keys": list(candidate.reason_keys),
                "media_thumbnail_url": media["thumbnail_url"],
                "media_thumbnail_sources": media["thumbnail_sources"],
            }
        )
    return alternatives


def _replacement_prescription(value: object | None) -> dict | None:
    plan = prescription_json(value)
    if plan is not None:
        for segment in plan["segments"]:
            segment["load_target"] = {"kind": "user_selected", "value": None}
    return plan


def _replacement_change(
    target: UserWorkoutExercise,
    candidate: AlternativeCandidate,
) -> dict:
    return {
        "kind": "replaced",
        "workout_exercise_id": target.id,
        "from_exercise_id": target.exercise.id,
        "from_title": target.exercise.title,
        "to_exercise_id": candidate.exercise.id,
        "to_title": candidate.exercise.title,
        "transfer": "compatible_with_load_reset",
        "load_reset_required": True,
        "reason_keys": list(candidate.reason_keys),
    }


def _replacement_boundary(
    workout: UserWorkout, target: UserWorkoutExercise, *, remaining_only: bool = False
) -> int:
    if workout.status not in {"planned", "in_progress"}:
        raise WorkoutAdaptationError(
            "Заменить упражнение можно только в незавершённой тренировке",
            outcome="rejected_stale",
        )

    def has_execution_evidence(item: UserWorkoutSet) -> bool:
        return bool(
            item.is_completed
            or item.actual_reps is not None
            or item.actual_weight is not None
            or item.duration_minutes is not None
            or item.distance_km is not None
            or item.average_heart_rate_bpm is not None
            or item.heart_rate_zone is not None
            or item.rir is not None
            or item.reached_failure is not None
            or side_facts_present(item)
        )

    if remaining_only:
        rows = sorted(target.sets, key=lambda row: row.set_number)
        done = sum(row.is_completed for row in rows)
        if (
            workout.status == "in_progress"
            and workout_exercise_metric_type(target) == "strength"
            and workout.user_program is not None
            and workout.user_program.assigned_by_user_id in (None, workout.user_program.user_id)
            and target.prescription is None
            and target.superset_group is None
            and target.group_id is None
            and 0 < done < len(rows)
            and len(rows) == target.prescribed_sets
            and all(
                row.set_kind == "working" and row.planned_role is None and row.set_number == i
                for i, row in enumerate(rows, 1)
            )
            and all(row.is_completed for row in rows[:done])
            and all(
                row.version == 1 and not has_execution_evidence(row) and row.execution_mode is None
                for row in rows[done:]
            )
        ):
            return done
        raise WorkoutAdaptationError(
            "Для замены нужны выполненные подходы и нетронутый остаток обычного упражнения",
            outcome="rejected_target_started",
        )
    if any(has_execution_evidence(item) for item in target.sets):
        raise WorkoutAdaptationError(
            "Заменить упражнение нельзя: в нём уже есть фактические данные",
            outcome="rejected_target_started",
        )
    return 0


def _can_trim(item: UserWorkoutExercise) -> bool:
    return bool(
        item.prescription is None
        and item.group_id is None
        and item.superset_group is None
        and workout_exercise_metric_type(item) == "strength"
        and len(item.sets) > 1
        and len(item.sets) == item.prescribed_sets
        and all(
            row.version == 1
            and row.set_kind == "working"
            and row.planned_role is None
            and row.execution_mode is None
            for row in item.sets
        )
    )


def _time_budget_changes(
    workout: UserWorkout, snapshot: dict, budget: int | None, *, reduce_volume: bool = False
) -> tuple[list[dict], list[str]]:
    remaining_ids = {item["workout_exercise_id"] for item in snapshot["exercises"]}
    changes: list[dict] = []
    warnings: list[str] = []
    payload_by_id = {item["workout_exercise_id"]: dict(item) for item in snapshot["exercises"]}
    if reduce_volume:
        program = workout.user_program
        if not program or program.assigned_by_user_id not in (None, program.user_id):
            raise WorkoutAdaptationError(
                "Для изменения назначенного объёма требуется согласование с тренером",
                outcome="rejected_stale",
            )
        for item in sorted(workout.exercises, key=lambda row: (row.sort_order, row.id)):
            source = payload_by_id[item.id]
            if source["priority"] != "accessory" or not _can_trim(item):
                continue
            _replacement_boundary(workout, item)
            source["prescribed_sets"] -= 1
            changes.append(
                {
                    "kind": "reduced",
                    "to_exercise_id": source["exercise_id"],
                    "to_title": source["title"],
                    "transfer": None,
                    "load_reset_required": False,
                    "workout_exercise_id": item.id,
                    "from_exercise_id": source["exercise_id"],
                    "from_title": source["title"],
                    "from_sets": item.prescribed_sets,
                    "to_sets": source["prescribed_sets"],
                    "reason_keys": ["explicit_volume_reduction"],
                }
            )
    if budget is None:
        return changes, warnings
    for group in reversed(_ordered_groups(workout)):
        remaining = [payload_by_id[item_id] for item_id in remaining_ids]
        if _estimated_minutes(remaining) <= budget:
            break
        if any(
            payload_by_id[item.id]["priority"] != "accessory"
            or _contains_warmup(payload_by_id[item.id])
            for item in group
        ):
            continue
        for item in group:
            source = payload_by_id[item.id]
            _replacement_boundary(workout, item)
            remaining_ids.remove(item.id)
            changes.append(
                {
                    "kind": "removed",
                    "workout_exercise_id": item.id,
                    "from_exercise_id": source["exercise_id"],
                    "from_title": source["title"],
                    "to_exercise_id": None,
                    "to_title": None,
                }
            )
    adapted = [payload_by_id[item_id] for item_id in remaining_ids]
    if _estimated_minutes(adapted) > budget:
        warnings.append(
            "Заданный бюджет меньше расчётного времени сохранённой основы тренировки. "
            "Основные и приоритетные упражнения не удалены."
        )
    changes = [
        change
        for change in changes
        if change["kind"] == "removed" or change["workout_exercise_id"] in remaining_ids
    ]
    return sorted(changes, key=lambda item: item["workout_exercise_id"]), warnings


def _replacement_changes(
    db: Session,
    current_user: User,
    workout: UserWorkout,
    payload: WorkoutAdaptationRequest,
    visible: dict[int, Exercise],
    active_profile: dict | None,
    *,
    omitted_ids: frozenset[int] = frozenset(),
) -> list[dict]:
    available: set[str] = set(payload.available_equipment_ids or [])
    if active_profile is not None:
        available |= set(active_profile["equipment_ids"]) & {"rack", "pullup_bar", "dip_bars"}

    def available_for(exercise: Exercise) -> bool | None:
        if active_profile is not None:
            required = exercise_equipment_requirements(exercise)
            return None if required is None else set(required).issubset(available)
        equipment = _equipment_ids(exercise)
        return bool(equipment) and set(equipment).issubset(available)

    if payload.reason in {"unavailable_equipment", "replace_exercise"}:
        targets = [_find_workout_exercise(workout, payload.target_workout_exercise_id)]
        if payload.reason == "unavailable_equipment" and available_for(targets[0].exercise):
            targets = []
    else:
        targets = [
            item
            for item in workout.exercises
            if item.id not in omitted_ids and available_for(item.exercise) is False
        ]
    if not targets:
        return []

    target_ids = {_effective_exercise_id(item.exercise) for item in targets}
    pairs = (
        db.query(ExerciseAlternative)
        .filter(
            or_(
                ExerciseAlternative.exercise_id.in_(target_ids),
                ExerciseAlternative.alternative_exercise_id.in_(target_ids),
            )
        )
        .all()
    )
    used_ids = {_effective_exercise_id(item.exercise) for item in workout.exercises}
    changes = []
    performed = _performed_exercises(db, current_user.id)
    for target in sorted(targets, key=lambda item: (item.sort_order, item.id)):
        _replacement_boundary(workout, target, remaining_only=bool(payload.remaining_only))
        candidates = [
            candidate
            for candidate in _alternative_candidates(
                db,
                current_user,
                target,
                available,
                visible=visible,
                pairs=pairs,
                performed=performed,
                allow_catalog_fallback=(
                    payload.reason == "replace_exercise" and workout.status == "planned"
                ),
                active_profile=active_profile,
            )
            if _effective_exercise_id(candidate.exercise) not in used_ids
        ]
        if payload.reason == "replace_exercise":
            candidate = next(
                (
                    item
                    for item in candidates
                    if payload.replacement_exercise_id
                    in {item.exercise.id, _effective_exercise_id(item.exercise)}
                ),
                None,
            )
            if candidate is None:
                raise WorkoutAdaptationError(
                    "Выбранная замена не входит в проверенные альтернативы или требует "
                    "недоступное оборудование",
                    outcome="no_compatible_alternative",
                )
        else:
            candidate = candidates[0] if candidates else None
            if candidate is None:
                raise WorkoutAdaptationError(
                    f"Для упражнения «{target.exercise.title}» нет проверенной замены "
                    "под выбранное оборудование",
                    outcome="no_compatible_alternative",
                )
        compatible, reason_keys = compatible_for_substitution(
            target.prescription,
            target.prescription,
            source_metric=workout_exercise_metric_type(target),
            target_metric=exercise_metric_type(candidate.exercise),
        )
        if not compatible:
            raise WorkoutAdaptationError(
                "Выбранная замена несовместима с предписанием",
                outcome="no_compatible_alternative",
            )
        change = _replacement_change(target, candidate)
        change["reason_keys"] = list(dict.fromkeys([*change["reason_keys"], *reason_keys]))
        changes.append(change)
        used_ids.add(_effective_exercise_id(candidate.exercise))
    return changes


def build_adaptation_preview(
    db: Session,
    current_user: User,
    workout: UserWorkout,
    payload: WorkoutAdaptationRequest,
) -> dict:
    safety = payload.reason == "pain_or_injury"
    _validate_today_state(
        workout,
        current_user,
        safety=safety,
        allow_in_progress=payload.reason in {"unavailable_equipment", "replace_exercise"},
    )
    visible = get_visible_exercise_display_map(db, current_user)
    snapshot = _snapshot(db, workout, current_user, visible=visible)
    active_profile = None
    if payload.reason in {"unavailable_equipment", "replace_exercise", "different_environment"}:
        active_profile, revision = load_active_equipment_profile(db, current_user.id)
        if active_profile is not None:
            snapshot["equipment_profile"] = {"id": active_profile["id"], "revision": revision}
    completed_count = 0
    if payload.remaining_only:
        partial_target = _find_workout_exercise(workout, payload.target_workout_exercise_id)
        completed_count = _replacement_boundary(workout, partial_target, remaining_only=True)
        snapshot["partial_sets"] = [
            (row.id, row.version, row.is_completed) for row in partial_target.sets
        ]
    original_exercises = snapshot["exercises"]
    if not safety and payload.time_budget_minutes is not None:
        _include_previous_pace(db, workout, original_exercises)
    original_minutes = _estimated_minutes(original_exercises)
    if safety:
        return {
            "status": "safety_stop",
            "workout_id": workout.id,
            "reason": payload.reason,
            "ruleset_version": RULESET_VERSION,
            "original_estimated_minutes": original_minutes,
            "adapted_estimated_minutes": original_minutes,
            "time_budget_minutes": None,
            "changes": [],
            "original_exercises": original_exercises,
            "adapted_exercises": original_exercises,
            "warnings": [],
            "message": (
                "При боли или травме приложение не подбирает медицинскую замену. "
                "Остановите упражнение и обратитесь к квалифицированному специалисту; "
                "при острой или усиливающейся боли прекратите тренировку."
            ),
            "preview_token": None,
        }

    if payload.reason == "limited_time":
        changes, warnings = _time_budget_changes(
            workout,
            snapshot,
            payload.time_budget_minutes,
            reduce_volume=bool(payload.reduce_volume),
        )
    else:
        changes = []
        warnings = []
        if payload.reason == "different_environment" and (
            payload.time_budget_minutes is not None or payload.reduce_volume
        ):
            # Remove only eligible accessory groups. Never request a replacement for an omitted slot.
            changes, warnings = _time_budget_changes(
                workout,
                snapshot,
                payload.time_budget_minutes,
                reduce_volume=bool(payload.reduce_volume),
            )
        omitted = frozenset(
            change["workout_exercise_id"] for change in changes if change["kind"] == "removed"
        )
        changes.extend(
            _replacement_changes(
                db, current_user, workout, payload, visible, active_profile, omitted_ids=omitted
            )
        )
        if (
            active_profile is not None
            and payload.reason == "different_environment"
            and any(
                exercise_equipment_requirements(item.exercise) is None for item in workout.exercises
            )
        ):
            warnings.append(
                "Для некоторых упражнений оборудование неизвестно. Они оставлены без изменений; "
                "проверьте их самостоятельно."
            )

    removed_ids = {
        change["workout_exercise_id"] for change in changes if change["kind"] == "removed"
    }
    replacements = {
        change["workout_exercise_id"]: change for change in changes if change["kind"] == "replaced"
    }
    reduced = {
        change["workout_exercise_id"]: change["to_sets"]
        for change in changes
        if change["kind"] == "reduced"
    }
    adapted_exercises = []
    for item in original_exercises:
        workout_exercise_id = item["workout_exercise_id"]
        if workout_exercise_id in removed_ids:
            continue
        if workout_exercise_id in reduced:
            item = {**item, "prescribed_sets": reduced[workout_exercise_id]}
        replacement = replacements.get(workout_exercise_id)
        if replacement is None:
            if completed_count and item["sort_order"] > partial_target.sort_order:
                item = {**item, "sort_order": item["sort_order"] + 1}
            adapted_exercises.append(item)
            continue
        exercise = next(
            (row for row in visible.values() if row.id == replacement["to_exercise_id"]),
            None,
        )
        if exercise is None:
            raise WorkoutAdaptationError("Проверенная замена больше недоступна")
        if completed_count:
            adapted_exercises.append({**item, "prescribed_sets": completed_count})
            item = {
                **item,
                "workout_exercise_id": None,
                "prescribed_sets": item["prescribed_sets"] - completed_count,
                "sort_order": item["sort_order"] + 1,
            }
        adapted_exercises.append(
            {
                **item,
                "prescription": _replacement_prescription(item["prescription"]),
                "exercise_id": exercise.id,
                "title": exercise.title,
                "equipment_ids": list(_equipment_ids(exercise)),
            }
        )

    status = "preview" if changes else "no_changes"
    request = _request_payload(payload)
    return {
        "status": status,
        "workout_id": workout.id,
        "reason": payload.reason,
        "ruleset_version": RULESET_VERSION,
        "original_estimated_minutes": original_minutes,
        "adapted_estimated_minutes": _estimated_minutes(adapted_exercises),
        "time_budget_minutes": payload.time_budget_minutes,
        "changes": changes,
        "original_exercises": original_exercises,
        "adapted_exercises": adapted_exercises,
        "warnings": warnings,
        "message": (
            "Проверьте изменения перед применением. Будет изменена только эта тренировка."
            if changes
            else "Подходящих изменений для выбранных условий нет."
        ),
        "preview_token": _preview_token(snapshot, request, changes) if changes else None,
    }


_PLAN_COLUMNS = (
    "exercise_id",
    "source_template_exercise_id",
    "source_assignment_slot_id",
    "source_weekly_prescription_id",
    "metric_type",
    "sort_order",
    "prescribed_sets",
    "prescribed_reps",
    "prescribed_duration_minutes",
    "rest_seconds",
    "notes",
    "superset_group",
    "superset_order",
    "group_id",
    "group_kind",
    "group_order",
    "prescription",
)
_SET_COLUMNS = (
    "set_number",
    "set_kind",
    "set_kind_known",
    "planned_role",
    "planned_group_id",
    "planned_group_kind",
    "planned_position",
    "planned_round",
    "plan_version",
)


def _plan_rows(workout: UserWorkout) -> list[dict]:
    return [
        {
            "id": row.id,
            "plan": {key: getattr(row, key) for key in _PLAN_COLUMNS},
            "sets": [
                {
                    "id": item.id,
                    "version": item.version,
                    "plan": {key: getattr(item, key) for key in _SET_COLUMNS},
                }
                for item in row.sets
            ],
        }
        for row in sorted(workout.exercises, key=lambda row: (row.sort_order, row.id))
    ]


def revert_planned_adaptation(
    db: Session, user: User, workout: UserWorkout, adaptation_id: int
) -> None:
    _validate_today_state(workout, user, safety=False)
    program = workout.user_program
    if (
        not program
        or program.user_id != user.id
        or program.assigned_by_user_id not in (None, user.id)
    ):
        raise WorkoutAdaptationError("Изменить назначение тренера нельзя", status_code=403)
    latest = max(workout.adaptations, key=lambda item: item.id, default=None)
    if not latest or latest.id != adaptation_id:
        raise WorkoutAdaptationError("Проверьте последнюю адаптацию")
    snapshot = latest.original_snapshot
    if snapshot.get("reverted"):
        return
    if (
        not snapshot.get("restore_plan")
        or snapshot.get("status") != "planned"
        or snapshot.get("revision") != program.current_revision_number
        or snapshot.get("scheduled_date") != workout.scheduled_date.isoformat()
        or snapshot.get("applied_plan") != _plan_rows(workout)
    ):
        raise WorkoutAdaptationError("После адаптации план изменился. Обновите тренировку.")
    current = {row.id: row for row in workout.exercises}
    changed = {change["workout_exercise_id"] for change in latest.applied_diff}
    for saved in snapshot["restore_plan"]:
        if saved["id"] not in changed:
            continue
        row = current.get(saved["id"])
        plan = {key: saved["plan"][key] for key in _PLAN_COLUMNS}
        if row is None:
            row = UserWorkoutExercise(workout=workout, **plan)
            db.add(row)
        else:
            _replacement_boundary(workout, row)
            if any(item.version != 1 for item in row.sets):
                raise WorkoutAdaptationError("Подходы уже изменились")
            row.exercise_id = plan["exercise_id"]
            row.prescription = plan["prescription"]
            row.metric_type = plan["metric_type"]
            row.prescribed_sets = plan["prescribed_sets"]
        for item in saved["sets"][len(row.sets) :]:
            if item["version"] != 1:
                raise WorkoutAdaptationError("Нельзя восстановить изменённый подход")
            row.sets.append(
                UserWorkoutSet(
                    **{key: item["plan"][key] for key in _SET_COLUMNS}, is_completed=False
                )
            )
    latest.original_snapshot = {**snapshot, "reverted": True}
    record_audit_event(
        db,
        actor_user_id=user.id,
        target_user_id=user.id,
        action="workout.adaptation_reverted",
        resource_type="user_workout",
        resource_id=workout.id,
        details={"adaptation_id": latest.id},
    )
    db.commit()


def apply_adaptation(
    db: Session,
    current_user: User,
    workout: UserWorkout,
    payload: WorkoutAdaptationRequest,
    preview_token: str,
) -> WorkoutAdaptation:
    existing = (
        db.query(WorkoutAdaptation)
        .filter(
            WorkoutAdaptation.workout_id == workout.id,
            WorkoutAdaptation.preview_token == preview_token,
        )
        .first()
    )
    if existing is not None:
        if existing.original_snapshot.get("reverted"):
            raise WorkoutAdaptationError("Вариант отменён. Обновите тренировку.")
        if existing.request_payload != _request_payload(payload):
            raise WorkoutAdaptationError(
                "Preview token не соответствует условиям изменения",
                outcome="rejected_stale",
            )
        return existing

    if payload.reason in {"unavailable_equipment", "replace_exercise", "different_environment"}:
        db.query(User).filter(User.id == current_user.id).with_for_update().one()
    preview = build_adaptation_preview(db, current_user, workout, payload)
    if preview["status"] != "preview" or not preview["changes"]:
        raise WorkoutAdaptationError(
            "Нет изменений, которые можно применить",
            outcome="rejected_stale",
        )
    if preview["preview_token"] != preview_token:
        raise WorkoutAdaptationError(
            "Тренировка или условия изменились. Сформируйте preview заново",
            outcome="rejected_stale",
        )

    original_snapshot = {
        "workout_id": workout.id,
        "scheduled_date": workout.scheduled_date.isoformat(),
        "status": workout.status,
        "adaptation_ids": [item.id for item in workout.adaptations],
        "exercises": preview["original_exercises"],
    }
    if workout.status == "planned":
        original_snapshot["restore_plan"] = _plan_rows(workout)
        original_snapshot["revision"] = workout.user_program.current_revision_number
    by_id = {item.id: item for item in workout.exercises}
    for change in preview["changes"]:
        target = by_id[change["workout_exercise_id"]]
        if change["kind"] == "removed":
            db.delete(target)
        elif change["kind"] == "reduced":
            target.prescribed_sets = change["to_sets"]
            del target.sets[change["to_sets"] :]
        else:
            if payload.remaining_only:
                done = _replacement_boundary(workout, target, remaining_only=True)
                count = len(target.sets) - done
                for other in workout.exercises:
                    if other.sort_order > target.sort_order:
                        other.sort_order += 1
                replacement = UserWorkoutExercise(
                    workout=workout,
                    exercise_id=change["to_exercise_id"],
                    sort_order=target.sort_order + 1,
                    metric_type="strength",
                    prescribed_sets=count,
                    prescribed_reps=target.prescribed_reps,
                    rest_seconds=target.rest_seconds,
                    sets=[
                        UserWorkoutSet(set_number=i, set_kind="working", is_completed=False)
                        for i in range(1, count + 1)
                    ],
                )
                db.add(replacement)
                # Allocate new ids before retiring untouched placeholders, including on SQLite.
                db.flush()
                target.prescribed_sets = done
                del target.sets[done:]
                continue
            target.prescription = _replacement_prescription(target.prescription)
            target.exercise_id = change["to_exercise_id"]
            target.metric_type = workout_exercise_metric_type(target)

    if workout.status == "planned":
        db.flush()
        db.expire(workout, ["exercises"])
        original_snapshot["applied_plan"] = _plan_rows(workout)
    adaptation = WorkoutAdaptation(
        workout_id=workout.id,
        reason=payload.reason,
        preview_token=preview_token,
        request_payload=_request_payload(payload),
        original_snapshot=original_snapshot,
        applied_diff=preview["changes"],
        ruleset_version=RULESET_VERSION,
        applied_at=now_for_user_naive(current_user),
    )
    db.add(adaptation)
    db.flush()
    record_audit_event(
        db,
        actor_user_id=current_user.id,
        target_user_id=current_user.id,
        action="workout.adaptation_applied",
        resource_type="user_workout",
        resource_id=workout.id,
        details={
            "outcome": "applied",
            "adaptation_id": adaptation.id,
            "reason": payload.reason,
            "ruleset_version": RULESET_VERSION,
            "workout_status": workout.status,
            "changed_workout_exercise_ids": [
                change["workout_exercise_id"] for change in preview["changes"]
            ],
        },
    )
    db.commit()
    db.refresh(adaptation)
    return adaptation


def record_adaptation_outcome(
    db: Session,
    current_user: User,
    *,
    workout_id: int,
    reason: str,
    outcome: str,
    workout_status: str | None = None,
    target_workout_exercise_id: int | None = None,
    changed_workout_exercise_ids: list[int] | None = None,
) -> None:
    details: dict[str, object] = {
        "outcome": outcome,
        "reason": reason,
        "ruleset_version": RULESET_VERSION,
    }
    if workout_status is not None:
        details["workout_status"] = workout_status
    if target_workout_exercise_id is not None:
        details["target_workout_exercise_id"] = target_workout_exercise_id
    if changed_workout_exercise_ids is not None:
        details["changed_workout_exercise_ids"] = changed_workout_exercise_ids
    record_audit_event(
        db,
        actor_user_id=current_user.id,
        target_user_id=current_user.id,
        action="workout.adaptation_outcome",
        resource_type="user_workout",
        resource_id=workout_id,
        details=details,
    )
