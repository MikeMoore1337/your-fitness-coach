from __future__ import annotations

from datetime import UTC, datetime
from typing import TYPE_CHECKING

from sqlalchemy import or_
from sqlalchemy.orm import Session, joinedload, selectinload

from fitminiapp_api.models.acquisition import FirstTouchAttribution
from fitminiapp_api.models.ai_coach import (
    AiCoachConsent,
    AiCoachConversation,
    AiCoachConversationMessage,
    AiCoachMemory,
    AiCoachMemoryConsent,
)
from fitminiapp_api.models.audit import AuditEvent
from fitminiapp_api.models.auth_identity import AuthIdentity, LocalCredential
from fitminiapp_api.models.cardio import CardioSession
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.coach_crm import (
    CoachBusinessSession,
    CoachPackage,
    CoachPackageLedgerEntry,
    CoachPayment,
    CoachSessionSeries,
    CoachTask,
)
from fitminiapp_api.models.coach_nutrition_proposal import CoachNutritionProposal
from fitminiapp_api.models.coach_practice import CoachMovement, CoachPeriod, CoachSignalReceipt
from fitminiapp_api.models.coach_reviews import ClientCheckInFeedback, CoachCheckInReview
from fitminiapp_api.models.daily_wellbeing import DailyWellbeingCheckIn
from fitminiapp_api.models.exercise import (
    Exercise,
    ExerciseAlternative,
    ExerciseEquipment,
    ExerciseMuscle,
)
from fitminiapp_api.models.exercise_setup_memory import ExerciseSetupMemory
from fitminiapp_api.models.feedback import WorkoutComment
from fitminiapp_api.models.food import Food, FoodFavorite
from fitminiapp_api.models.food_diary import (
    FoodDiaryBatchOperation,
    FoodDiaryCopyOperation,
    FoodDiaryDayStatus,
    FoodDiaryEntry,
)
from fitminiapp_api.models.grocery_list import GroceryList, GroceryListItem
from fitminiapp_api.models.hydration import HydrationEntry, HydrationGoal, HydrationPreset
from fitminiapp_api.models.lifecycle_milestone import LifecycleMilestone
from fitminiapp_api.models.notification import (
    Notification,
    NotificationDelivery,
    NotificationSetting,
    WebPushSubscription,
)
from fitminiapp_api.models.nutrition import (
    EnergyCalibration,
    NutritionScheduleBinding,
    NutritionTarget,
    NutritionTargetDateOverride,
    NutritionTargetDaySnapshot,
    NutritionTargetScheduleRule,
)
from fitminiapp_api.models.nutrition_import import (
    NutritionImportDraft,
    NutritionImportUploadAttempt,
)
from fitminiapp_api.models.nutrition_label import NutritionCatalogContribution
from fitminiapp_api.models.nutrition_notes import NutritionMealNote, NutritionNotesConsent
from fitminiapp_api.models.nutrition_plan import NutritionPlan
from fitminiapp_api.models.nutrition_power import (
    FoodSearchAlias,
    NutritionMealTemplate,
)
from fitminiapp_api.models.personal_goal import PersonalGoalVersion
from fitminiapp_api.models.program import (
    HiddenProgramTemplate,
    ProgramTemplate,
    ProgramTemplateDay,
    ProgramTemplateExercise,
    TrainingBlock,
    TrainingBlockPriorityMuscle,
    UserProgram,
    UserWorkout,
    UserWorkoutExercise,
    UserWorkoutSet,
)
from fitminiapp_api.models.progress_photo import ProgressPhoto
from fitminiapp_api.models.public_share import PublicShare, PublicShareImport
from fitminiapp_api.models.recipe import Recipe
from fitminiapp_api.models.reminder_template import ReminderTemplateSchedule
from fitminiapp_api.models.report_handoff import ReportHandoff
from fitminiapp_api.models.user import (
    BodyMeasurement,
    BodyMeasurementCustomValue,
    BodyMeasurementDefinition,
    CoachClient,
    CoachRoleApplication,
    User,
)
from fitminiapp_api.models.weekly_digest import WeeklyDigestDelivery, WeeklyDigestPreference
from fitminiapp_api.models.workout_history_import import ImportedWorkout
from fitminiapp_api.models.workout_rest import WorkoutRestSession
from fitminiapp_api.services.cardio_templates import read_library
from fitminiapp_api.services.coach_groups import list_groups
from fitminiapp_api.services.coach_reviews import current_weekly_record, visible_feedback_query
from fitminiapp_api.services.comment_access import COMMENT_NOTICE, visible_comments
from fitminiapp_api.services.profile import serialize_body_priority
from fitminiapp_api.services.workout_sides import serialize_sides

if TYPE_CHECKING:
    from fitminiapp_api.models.recipe import RecipeIngredient


ACCOUNT_EXPORT_SCHEMA_VERSION = 32

# Every ORM table whose rows can be reached from users through ownership or actor FKs must be
# classified here. Tests compare this inventory with SQLAlchemy metadata so a new persistent user
# domain cannot silently bypass an export/privacy decision.
ACCOUNT_EXPORT_DATA_INVENTORY: dict[str, str] = {
    "users": "account",
    "first_touch_attributions": "first_touch_attribution",
    "auth_identities": "auth_identities",
    "local_credentials": "local_credential",
    "user_profiles": "profile",
    "user_profile_priority_muscles": "profile",
    "progress_photos": "progress_photos",
    "personal_goal_versions": "personal_goals",
    "body_measurements": "measurements",
    "body_measurement_definitions": "measurements",
    "body_measurement_custom_values": "measurements",
    "cardio_sessions": "cardio_sessions",
    "cardio_template_libraries": "cardio_templates",
    "nutrition_targets": "nutrition",
    "nutrition_schedule_bindings": "nutrition",
    "nutrition_target_date_overrides": "nutrition",
    "nutrition_target_day_snapshots": "nutrition",
    "nutrition_target_schedule_rules": "nutrition",
    "hydration_goals": "hydration",
    "hydration_entries": "hydration",
    "hydration_presets": "hydration",
    "lifecycle_milestones": "lifecycle_milestones",
    "energy_calibrations": "energy_calibrations",
    "weekly_check_ins": "weekly_check_ins",
    "daily_wellbeing_check_ins": "daily_wellbeing_check_ins",
    "nutrition_meal_notes": "nutrition_meal_notes",
    "nutrition_notes_consents": "nutrition_notes_consent",
    "foods": "private_foods",
    "food_favorites": "food_favorites",
    "recipes": "recipes",
    "recipe_ingredients": "recipes",
    "nutrition_meal_templates": "nutrition_meal_templates",
    "nutrition_meal_template_items": "nutrition_meal_templates",
    "nutrition_plans": "nutrition_plans",
    "nutrition_plan_items": "nutrition_plans",
    "grocery_lists": "grocery_lists",
    "grocery_list_items": "grocery_lists",
    "grocery_list_item_sources": "grocery_lists",
    "food_search_aliases": "food_search_aliases",
    "nutrition_import_drafts": "nutrition_import_drafts",
    "nutrition_import_upload_attempts": "nutrition_import_upload_attempts",
    "food_diary_entries": "food_diary_entries",
    "food_diary_day_statuses": "food_diary_day_statuses",
    "food_diary_copy_operations": "food_diary_copy_operations",
    "food_diary_batch_operations": "food_diary_batch_operations",
    "program_templates": "program_templates",
    "program_template_days": "program_templates",
    "program_template_exercises": "program_templates",
    "program_template_exercise_weeks": "program_templates",
    "public_shares": "public_shares",
    "public_share_imports": "public_share_imports",
    "hidden_program_templates": "hidden_program_templates",
    "user_programs": "programs",
    "program_revisions": "programs",
    "training_blocks": "programs",
    "training_block_priority_muscles": "programs",
    "user_workouts": "programs",
    "imported_workouts": "imported_workouts",
    "workout_adaptations": "programs",
    "user_workout_exercises": "programs",
    "user_workout_sets": "programs",
    "user_workout_set_sides": "programs",
    "workout_rest_sessions": "programs",
    "exercise_setup_memories": "exercise_setup_memories",
    "exercises": "custom_exercises",
    "exercise_muscles": "custom_exercises",
    "exercise_equipment": "custom_exercises",
    "exercise_guide_metadata": "custom_exercises",
    "exercise_alternatives": "custom_exercises",
    "coach_clients": "coaching_relationships",
    "coach_signal_receipts": "coach_signal_receipts",
    "coach_periods": "coach_periods",
    "coach_movements": "coach_movements",
    "coach_groups": "coach_groups",
    "coach_group_members": "coach_groups",
    "coach_nutrition_proposals": "coach_nutrition_proposals",
    "coach_session_series": "coach_session_series",
    "coach_business_sessions": "coach_business_sessions",
    "coach_packages": "coach_packages",
    "coach_package_ledger": "coach_package_ledger",
    "coach_payments": "coach_payments",
    "coach_tasks": "coach_tasks",
    "coach_check_in_reviews": "coach_check_in_reviews",
    "client_check_in_feedback": "client_check_in_feedback",
    "coach_role_applications": "coach_role_applications",
    "workout_comments": "workout_comments",
    "workout_comment_revisions": "workout_comments",
    "notification_settings": "notification_settings",
    "reminder_template_schedules": "reminder_template_schedules",
    "notifications": "notifications",
    "web_push_subscriptions": "web_push_subscriptions",
    "notification_deliveries": "notification_deliveries",
    "report_handoffs": "report_handoffs",
    "weekly_digest_preferences": "weekly_digest_preference",
    "weekly_digest_deliveries": "weekly_digest_deliveries",
    "audit_events": "audit_events",
    "ai_coach_consents": "ai_coach_consent",
    "ai_coach_conversations": "ai_coach_conversations",
    "ai_coach_conversation_messages": "ai_coach_conversation_messages",
    "ai_coach_memory_consents": "ai_coach_memory_consent",
    "ai_coach_memories": "ai_coach_memories",
    "nutrition_catalog_contributions": "nutrition_catalog_contributions",
}

ACCOUNT_EXPORT_EXCLUDED_DATA_INVENTORY: dict[str, str] = {
    "nutrition_catalog_identifiers": "shared catalog identity mappings, not user-owned records",
    "account_data_exports": "short-lived generated archive bytes and download capability metadata",
    "auth_action_tokens": "hashed authentication actions and session-family metadata",
    "oauth_transactions": "short-lived browser OAuth state, PKCE, nonce, and recovery metadata",
    "refresh_tokens": "hashed session credentials and revocation metadata",
    "coach_client_invites": "hashed invitations and managed-client identity data",
    "payments": "retired operational billing/provider records",
    "subscriptions": "retired operational billing records",
    "workout_set_mutations": "idempotency fingerprints used only for sync correctness",
    "workout_rest_actions": "idempotency fingerprints and mutation ids used only for sync correctness",
    "workout_exercise_notes": "private exercise notes excluded until an explicit export policy exists",
    "workout_exercise_note_mutations": "idempotency fingerprints used only for sync correctness",
    "workout_history_import_drafts": (
        "short-lived owner-scoped workout import drafts; normalized source is removed at expiry"
    ),
    "program_imports": (
        "short-lived owner-scoped import drafts; source is never persisted and normalized content "
        "is cleared on terminal state"
    ),
    "nutrition_label_drafts": (
        "short-lived owner-scoped nutrition drafts; the source image and raw OCR are never persisted"
    ),
    "photo_meal_drafts": (
        "short-lived owner-scoped meal photo drafts; the source image is never persisted"
    ),
    "food_diary_repeat_previews": (
        "short-lived owner-scoped repeat preview capabilities and aggregate measurement metadata; "
        "no diary content or raw nutrition facts are persisted"
    ),
    "ai_coach_quota_windows": "operational AI Coach quota window and usage metadata",
    "ai_coach_quota_reservations": (
        "short-lived AI Coach quota reservations and opaque idempotency metadata"
    ),
    "ai_coach_conversation_message_requests": (
        "opaque AI Coach message request keys used only for idempotency"
    ),
    "nutrition_plan_operations": "idempotency fingerprints used only for planner write safety",
    "coach_check_in_templates": "private trainer-owned check-in templates and helper text",
    "coach_check_in_template_versions": "private trainer-owned check-in field definitions",
    "coach_check_in_assignments": "coach-client check-in assignment metadata",
    "coach_check_in_responses": "health-adjacent check-in responses kept out of generic archives",
    "coach_workflow_templates": "private trainer-owned onboarding and communication templates",
    "coach_workflow_template_versions": (
        "private trainer-owned workflow versions and message content"
    ),
    "coach_workflow_assignments": (
        "trainer-owned client assignment metadata kept out of generic archives"
    ),
    "coach_communication_drafts": (
        "trainer-owned client message drafts and confirmation metadata kept out of generic archives"
    ),
}


def _fields(row: object, names: tuple[str, ...]) -> dict[str, object]:
    return {name: getattr(row, name) for name in names}


def _crm_business_session_fields(row: CoachBusinessSession) -> dict[str, object]:
    names: tuple[str, ...] = (
        "id",
        "client_user_id",
        "series_id",
        "package_id",
        "user_workout_id",
        "occurrence_key",
        "starts_at_utc",
        "timezone",
        "duration_minutes",
        "format",
        "location",
        "status",
        "created_at",
        "updated_at",
    )
    return _fields(row, names)


def _crm_package_fields(row: CoachPackage, user_id: int) -> dict[str, object]:
    names: tuple[str, ...] = (
        "id",
        "client_user_id",
        "name",
        "counts_sessions",
        "included_sessions",
        "starts_on",
        "expires_on",
        "state",
        "created_at",
        "updated_at",
    )
    if row.coach_user_id == user_id:
        names = (*names[:-2], "note", *names[-2:])
    return _fields(row, names)


def _crm_payment_fields(row: CoachPayment, user_id: int) -> dict[str, object]:
    names: tuple[str, ...] = (
        "id",
        "client_user_id",
        "package_id",
        "expected_amount_minor",
        "paid_amount_minor",
        "currency",
        "payment_date",
        "method",
        "status",
        "created_at",
        "updated_at",
    )
    if row.coach_user_id == user_id:
        names = (*names[:-2], "note", *names[-2:])
    return _fields(row, names)


def _serialize_ai_coach_conversation_message(
    message: AiCoachConversationMessage,
) -> dict[str, object]:
    payload = _fields(
        message,
        (
            "id",
            "conversation_id",
            "role",
            "content",
            "status",
            "outcome",
            "safety_category",
            "failure_category",
            "request_id",
            "citations",
            "limitations",
            "created_at",
        ),
    )
    if message.content_overflow is not None:
        payload["content"] = message.content_overflow
    return payload


FOOD_FIELDS = (
    "id",
    "name",
    "brand",
    "barcode",
    "energy_kcal_per_100g",
    "protein_g_per_100g",
    "fat_g_per_100g",
    "carbs_g_per_100g",
    "fiber_g_per_100g",
    "standard_serving_amount",
    "standard_serving_unit",
    "standard_serving_weight_g",
    "nutrition_basis_kind",
    "nutrition_basis_amount",
    "nutrition_basis_unit",
    "canonical_facts",
    "nutrition_provenance",
    "canonical_complete",
    "catalog_quality",
    "food_type",
    "provenance",
    "source_name",
    "source_version",
    "source_license",
    "source_url",
    "source_license_url",
    "external_id",
    "trust_level",
    "status",
    "created_at",
    "updated_at",
)

SNAPSHOT_NUTRIENT_FIELDS = (
    "food_name",
    "food_brand",
    "energy_kcal_per_100g",
    "protein_g_per_100g",
    "fat_g_per_100g",
    "carbs_g_per_100g",
    "fiber_g_per_100g",
    "serving_amount",
    "serving_unit",
    "serving_weight_g",
)

DIARY_SNAPSHOT_NUTRIENT_FIELDS = (
    *SNAPSHOT_NUTRIENT_FIELDS,
    "nutrition_basis_kind",
    "nutrition_basis_amount",
    "nutrition_basis_unit",
    "nutrition_snapshot",
    "nutrition_amount",
)

NUTRITION_FIELDS = (
    "id",
    "effective_from",
    "effective_to",
    "target_scope",
    "source",
    "created_by_user_id",
    "created_at",
    "note",
    "superseded_by_id",
    "sex",
    "weight_kg",
    "height_cm",
    "age",
    "daily_activity_level",
    "daily_routine",
    "steps_range",
    "strength_trainings_per_week",
    "strength_training_duration_minutes",
    "strength_training_type",
    "strength_rest",
    "cardio_trainings_per_week",
    "cardio_training_duration_minutes",
    "cardio_intensity",
    "cardio_trainings",
    "goal",
    "bmr",
    "tdee",
    "calories",
    "protein_g",
    "fat_g",
    "carbs_g",
    "saved_at",
)

ENERGY_CALIBRATION_FIELDS = (
    "id",
    "ruleset_version",
    "status",
    "sufficiency_status",
    "period_start",
    "period_end",
    "goal",
    "logged_day_count",
    "eligible_day_count",
    "weight_point_count",
    "weight_span_days",
    "average_intake_kcal",
    "smoothed_start_weight_kg",
    "smoothed_end_weight_kg",
    "estimated_expenditure_kcal",
    "estimate_low_kcal",
    "estimate_high_kcal",
    "previous_target_calories",
    "previous_target_saved_at",
    "proposed_target_calories",
    "sufficiency_counters",
    "sufficiency_reason_keys",
    "rationale_keys",
    "created_at",
    "decided_at",
)

WEEKLY_CHECK_IN_FIELDS = (
    "id",
    "week_start",
    "week_end",
    "submitted_on",
    "timezone",
    "status",
    "summary_version",
    "summary",
    "training_load",
    "recovery",
    "hunger",
    "adherence_difficulty",
    "note",
    "progress_action_kind",
    "progress_action_completed_at",
    "created_at",
)

DAILY_WELLBEING_FIELDS = (
    "id",
    "local_date",
    "timezone_at_entry",
    "sleep_quality",
    "sleep_duration_minutes",
    "mood",
    "note",
    "source",
    "created_at",
    "updated_at",
)

MEASUREMENT_FIELDS = (
    "id",
    "measured_on",
    "weight_kg",
    "chest_cm",
    "waist_cm",
    "hips_cm",
    "biceps_cm",
    "thigh_cm",
    "note",
    "created_at",
)


def _serialize_food(food: Food) -> dict[str, object]:
    return _fields(food, FOOD_FIELDS)


def _serialize_recipe_ingredient(ingredient: RecipeIngredient) -> dict[str, object]:
    return {
        "id": ingredient.id,
        "food_id": ingredient.food_id,
        "position": ingredient.position,
        "amount": ingredient.amount,
        "amount_unit": ingredient.amount_unit,
        "weight_g": ingredient.weight_g,
        **_fields(ingredient, SNAPSHOT_NUTRIENT_FIELDS),
    }


def _serialize_meal_template(template: NutritionMealTemplate) -> dict[str, object]:
    return {
        "id": template.id,
        "name": template.name,
        "created_at": template.created_at,
        "updated_at": template.updated_at,
        "items": [
            {
                "id": item.id,
                "position": item.position,
                "item_kind": item.item_kind,
                "food_id": item.food_id,
                "recipe_id": item.recipe_id,
                "amount": item.amount,
                "amount_unit": item.amount_unit,
                "source_name": item.source_name,
                "source_brand": item.source_brand,
            }
            for item in template.items
        ],
    }


def _serialize_nutrition_plan(plan: NutritionPlan) -> dict[str, object]:
    return {
        "id": plan.id,
        "plan_date": plan.plan_date,
        "revision": plan.revision,
        "created_at": plan.created_at,
        "updated_at": plan.updated_at,
        "items": [
            {
                "id": item.id,
                "source_template_id": item.source_template_id,
                "food_id": item.food_id,
                "recipe_id": item.recipe_id,
                "item_kind": item.item_kind,
                "meal_type": item.meal_type,
                "position": item.position,
                "amount": item.amount,
                "amount_unit": item.amount_unit,
                "source_name": item.source_name,
                "source_brand": item.source_brand,
                "status": item.status or "planned",
                "diary_entry_id": item.diary_entry_id,
                "created_at": item.created_at,
                "updated_at": item.updated_at,
            }
            for item in plan.items
        ],
    }


def _serialize_grocery_list(grocery_list: GroceryList) -> dict[str, object]:
    return {
        "id": grocery_list.id,
        "week_start": grocery_list.week_start,
        "generated_at": grocery_list.generated_at,
        "created_at": grocery_list.created_at,
        "updated_at": grocery_list.updated_at,
        "items": [
            {
                "id": item.id,
                "source_kind": item.source_kind,
                "food_id": item.food_id,
                "aggregation_key": item.aggregation_key,
                "name": item.name,
                "brand": item.brand,
                "amount": item.amount,
                "amount_unit": item.amount_unit,
                "checked": item.checked,
                "owned": item.owned,
                "position": item.position,
                "created_at": item.created_at,
                "updated_at": item.updated_at,
                "sources": [
                    {
                        "id": source.id,
                        "plan_item_id": source.plan_item_id,
                        "recipe_id": source.recipe_id,
                        "plan_date": source.plan_date,
                        "meal_type": source.meal_type,
                        "recipe_name": source.recipe_name,
                    }
                    for source in item.sources
                ],
            }
            for item in grocery_list.items
        ],
    }


def _serialize_program_template(template: ProgramTemplate) -> dict[str, object]:
    return {
        "id": template.id,
        "slug": template.slug,
        "title": template.title,
        "goal": template.goal,
        "level": template.level,
        "split_type": template.split_type,
        "is_public": template.is_public,
        "default_duration_weeks": template.effective_duration_weeks,
        "provenance_type": template.provenance_type or "CUSTOM",
        "provenance": template.provenance,
        "program_metadata": template.program_metadata,
        "created_at": template.created_at,
        "days": [
            {
                "id": day.id,
                "day_number": day.day_number,
                "title": day.title,
                "exercises": [
                    _fields(
                        exercise,
                        (
                            "id",
                            "exercise_id",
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
                        ),
                    )
                    | {
                        "exercise_title": exercise.exercise.title,
                        "metric_type": exercise.exercise.metric_type or "strength",
                        "weekly_prescriptions": [
                            _fields(
                                prescription,
                                (
                                    "id",
                                    "exercise_id",
                                    "week_number",
                                    "prescribed_sets",
                                    "prescribed_reps",
                                    "prescribed_duration_minutes",
                                    "rest_seconds",
                                    "prescription",
                                ),
                            )
                            for prescription in exercise.weekly_prescriptions
                        ],
                    }
                    for exercise in day.exercises
                ],
            }
            for day in template.days
        ],
    }


def _serialize_workout(
    workout: UserWorkout, rest_by_workout: dict[int, list[dict[str, object]]]
) -> dict[str, object]:
    return {
        **_fields(
            workout,
            (
                "id",
                "scheduled_date",
                "scheduled_time",
                "day_number",
                "week_number",
                "rotation_epoch",
                "rotation_role",
                "title",
                "status",
                "started_at",
                "completed_at",
                "completed_at_utc",
                "completion_feedback",
                "completion_note",
                "completion_feedback_updated_at",
            ),
        ),
        "rest_sessions": rest_by_workout.get(workout.id, []),
        "adaptations": [
            _fields(
                adaptation,
                (
                    "id",
                    "reason",
                    "request_payload",
                    "original_snapshot",
                    "applied_diff",
                    "ruleset_version",
                    "applied_at",
                ),
            )
            for adaptation in workout.adaptations
        ],
        "exercises": [
            {
                **_fields(
                    exercise,
                    (
                        "id",
                        "exercise_id",
                        "sort_order",
                        "prescribed_sets",
                        "prescribed_reps",
                        "prescribed_duration_minutes",
                        "rest_seconds",
                        "notes",
                        "superset_group",
                        "superset_order",
                        "source_template_exercise_id",
                        "source_assignment_slot_id",
                        "source_weekly_prescription_id",
                        "group_id",
                        "group_kind",
                        "group_order",
                        "prescription",
                    ),
                ),
                "title": exercise.exercise.title if exercise.exercise else None,
                "metric_type": exercise.metric_type
                or (
                    exercise.exercise.metric_type or "strength" if exercise.exercise else "strength"
                ),
                "sets": [
                    {
                        **_fields(
                            workout_set,
                            (
                                "id",
                                "set_number",
                                "hold_seconds",
                                "actual_reps",
                                "actual_weight",
                                "set_kind_known",
                                "duration_minutes",
                                "distance_km",
                                "average_heart_rate_bpm",
                                "heart_rate_zone",
                                "rir",
                                "set_kind",
                                "reached_failure",
                                "planned_role",
                                "planned_group_id",
                                "planned_group_kind",
                                "planned_position",
                                "planned_round",
                                "is_completed",
                                "version",
                                "execution_mode",
                                "first_side",
                            ),
                        ),
                        "sides": serialize_sides(workout_set),
                    }
                    for workout_set in exercise.sets
                ],
            }
            for exercise in workout.exercises
        ],
    }


def _serialize_program(
    program: UserProgram, rest_by_workout: dict[int, list[dict[str, object]]]
) -> dict[str, object]:
    return {
        "id": program.id,
        "title": program.template.title if program.template else "Архивная программа",
        "assigned_by_user_id": program.assigned_by_user_id,
        "assigned_at": program.assigned_at,
        "start_date": program.start_date,
        "duration_weeks": program.duration_weeks,
        "schedule_weekdays": program.schedule_weekdays,
        "schedule_mode": program.schedule_mode,
        "rotation_epoch": program.rotation_epoch,
        "rotation_first_day": program.rotation_first_day,
        "status": program.status,
        "is_active": program.is_active,
        "completed_at": program.completed_at,
        "archived_at": program.archived_at,
        "current_revision_number": program.current_revision_number,
        "restarted_from_program_id": program.restarted_from_program_id,
        "revisions": [
            _fields(
                revision,
                (
                    "revision_number",
                    "changed_by_user_id",
                    "actor_role",
                    "change_kind",
                    "reason",
                    "changed_fields",
                    "snapshot",
                    "created_at",
                ),
            )
            for revision in program.revisions
        ],
        "training_blocks": [
            {
                **_fields(
                    block,
                    (
                        "id",
                        "title",
                        "start_date",
                        "end_date",
                        "purpose",
                        "notes",
                        "is_deload",
                        "status",
                        "created_by_user_id",
                        "created_at",
                        "updated_at",
                    ),
                ),
                "priority_muscle_ids": [link.muscle.identifier for link in block.priority_links],
            }
            for block in program.training_blocks
        ],
        "workouts": [
            _serialize_workout(workout, rest_by_workout)
            for workout in sorted(program.workouts, key=lambda row: (row.scheduled_date, row.id))
        ],
    }


def build_account_export(db: Session, user: User) -> dict[str, object]:
    """Build schema v1 from data owned by the current account, without credentials."""

    programs = (
        db.query(UserProgram)
        .options(
            joinedload(UserProgram.template),
            selectinload(UserProgram.workouts)
            .selectinload(UserWorkout.exercises)
            .joinedload(UserWorkoutExercise.exercise),
            selectinload(UserProgram.workouts)
            .selectinload(UserWorkout.exercises)
            .selectinload(UserWorkoutExercise.sets)
            .selectinload(UserWorkoutSet.side_results),
            selectinload(UserProgram.workouts).selectinload(UserWorkout.adaptations),
            selectinload(UserProgram.revisions),
            selectinload(UserProgram.training_blocks)
            .selectinload(TrainingBlock.priority_links)
            .joinedload(TrainingBlockPriorityMuscle.muscle),
        )
        .filter(UserProgram.user_id == user.id)
        .order_by(UserProgram.assigned_at.asc(), UserProgram.id.asc())
        .all()
    )
    imported_workouts = (
        db.query(UserWorkout, ImportedWorkout)
        .join(ImportedWorkout, ImportedWorkout.workout_id == UserWorkout.id)
        .options(
            selectinload(UserWorkout.exercises).joinedload(UserWorkoutExercise.exercise),
            selectinload(UserWorkout.exercises)
            .selectinload(UserWorkoutExercise.sets)
            .selectinload(UserWorkoutSet.side_results),
            selectinload(UserWorkout.adaptations),
        )
        .filter(ImportedWorkout.owner_user_id == user.id, UserWorkout.user_program_id.is_(None))
        .order_by(UserWorkout.scheduled_date, UserWorkout.id)
        .all()
    )
    rest_by_workout: dict[int, list[dict[str, object]]] = {}
    for row in (
        db.query(WorkoutRestSession)
        .filter(WorkoutRestSession.user_id == user.id)
        .order_by(WorkoutRestSession.workout_id, WorkoutRestSession.started_at)
        .all()
    ):
        rest_by_workout.setdefault(row.workout_id, []).append(
            _fields(
                row,
                (
                    "id",
                    "source_set_id",
                    "started_at",
                    "ended_at",
                    "planned_seconds",
                    "adjusted_seconds",
                    "measured_seconds",
                    "status",
                    "source",
                    "quality",
                ),
            )
        )
    measurements = (
        db.query(BodyMeasurement)
        .options(
            selectinload(BodyMeasurement.custom_values).joinedload(
                BodyMeasurementCustomValue.definition
            )
        )
        .filter(BodyMeasurement.user_id == user.id)
        .order_by(BodyMeasurement.measured_on.asc(), BodyMeasurement.id.asc())
        .all()
    )
    measurement_definitions = (
        db.query(BodyMeasurementDefinition)
        .filter(BodyMeasurementDefinition.user_id == user.id)
        .order_by(BodyMeasurementDefinition.created_at.asc(), BodyMeasurementDefinition.id.asc())
        .all()
    )
    cardio_sessions = (
        db.query(CardioSession)
        .filter(CardioSession.user_id == user.id)
        .order_by(CardioSession.scheduled_at.asc(), CardioSession.id.asc())
        .all()
    )
    nutrition_history = (
        db.query(NutritionTarget)
        .filter(NutritionTarget.user_id == user.id)
        .order_by(NutritionTarget.effective_from.asc(), NutritionTarget.id.asc())
        .all()
    )
    nutrition = next((row for row in nutrition_history if row.effective_to is None), None)
    nutrition_snapshots = (
        db.query(NutritionTargetDaySnapshot)
        .filter(NutritionTargetDaySnapshot.user_id == user.id)
        .order_by(NutritionTargetDaySnapshot.diary_date.asc())
        .all()
    )
    nutrition_overrides = (
        db.query(NutritionTargetDateOverride)
        .filter(NutritionTargetDateOverride.user_id == user.id)
        .order_by(
            NutritionTargetDateOverride.target_date.asc(), NutritionTargetDateOverride.id.asc()
        )
        .all()
    )
    nutrition_bindings = (
        db.query(NutritionScheduleBinding)
        .filter(NutritionScheduleBinding.user_id == user.id)
        .order_by(NutritionScheduleBinding.effective_from, NutritionScheduleBinding.id)
        .all()
    )
    nutrition_schedule_rules = (
        db.query(NutritionTargetScheduleRule)
        .filter(NutritionTargetScheduleRule.user_id == user.id)
        .order_by(NutritionTargetScheduleRule.effective_from, NutritionTargetScheduleRule.id)
        .all()
    )
    hydration_goals = (
        db.query(HydrationGoal)
        .filter(HydrationGoal.user_id == user.id)
        .order_by(HydrationGoal.effective_from.asc(), HydrationGoal.id.asc())
        .all()
    )
    hydration_entries = (
        db.query(HydrationEntry)
        .filter(HydrationEntry.user_id == user.id)
        .order_by(HydrationEntry.occurred_at.asc(), HydrationEntry.id.asc())
        .all()
    )
    hydration_presets = (
        db.query(HydrationPreset)
        .filter(HydrationPreset.user_id == user.id)
        .order_by(HydrationPreset.position.asc(), HydrationPreset.id.asc())
        .all()
    )
    energy_calibrations = (
        db.query(EnergyCalibration)
        .filter(EnergyCalibration.user_id == user.id)
        .order_by(EnergyCalibration.created_at.asc(), EnergyCalibration.id.asc())
        .all()
    )
    weekly_check_ins = (
        db.query(WeeklyCheckIn)
        .filter(WeeklyCheckIn.user_id == user.id)
        .order_by(WeeklyCheckIn.week_start.asc(), WeeklyCheckIn.id.asc())
        .all()
    )
    lifecycle_milestones = (
        db.query(LifecycleMilestone)
        .filter(LifecycleMilestone.user_id == user.id)
        .order_by(LifecycleMilestone.occurred_at.asc(), LifecycleMilestone.id.asc())
        .all()
    )
    daily_wellbeing_check_ins = (
        db.query(DailyWellbeingCheckIn)
        .filter(DailyWellbeingCheckIn.user_id == user.id)
        .order_by(DailyWellbeingCheckIn.local_date.asc(), DailyWellbeingCheckIn.id.asc())
        .all()
    )
    # Keep consent and note reads ordered with revoke and deletion until export is built.
    db.query(User.id).filter(User.id == user.id).with_for_update().one()
    nutrition_notes_consent = (
        db.query(NutritionNotesConsent).filter_by(user_id=user.id).one_or_none()
    )
    nutrition_meal_notes = (
        db.query(NutritionMealNote)
        .filter(NutritionMealNote.user_id == user.id)
        .order_by(NutritionMealNote.local_date.asc(), NutritionMealNote.id.asc())
        .all()
        if nutrition_notes_consent and nutrition_notes_consent.status in ("enabled", "disabled")
        else []
    )
    auth_identities = (
        db.query(AuthIdentity)
        .filter(AuthIdentity.user_id == user.id)
        .order_by(AuthIdentity.created_at.asc(), AuthIdentity.id.asc())
        .all()
    )
    local_credential = db.query(LocalCredential).filter(LocalCredential.user_id == user.id).first()
    first_touch_attribution = db.get(FirstTouchAttribution, user.id)
    private_foods = (
        db.query(Food)
        .filter(Food.owner_user_id == user.id)
        .order_by(Food.created_at.asc(), Food.id.asc())
        .all()
    )
    nutrition_catalog_contributions = (
        db.query(NutritionCatalogContribution)
        .filter(NutritionCatalogContribution.contributor_user_id == user.id)
        .order_by(
            NutritionCatalogContribution.created_at.asc(),
            NutritionCatalogContribution.id.asc(),
        )
        .all()
    )
    favorite_foods = (
        db.query(FoodFavorite, Food)
        .join(Food, Food.id == FoodFavorite.food_id)
        .filter(
            FoodFavorite.user_id == user.id,
            or_(Food.owner_user_id.is_(None), Food.owner_user_id == user.id),
        )
        .order_by(FoodFavorite.created_at.asc(), FoodFavorite.food_id.asc())
        .all()
    )
    recipes = (
        db.query(Recipe)
        .options(selectinload(Recipe.ingredients))
        .filter(Recipe.owner_user_id == user.id)
        .order_by(Recipe.created_at.asc(), Recipe.id.asc())
        .all()
    )
    meal_templates = (
        db.query(NutritionMealTemplate)
        .options(selectinload(NutritionMealTemplate.items))
        .filter(NutritionMealTemplate.owner_user_id == user.id)
        .order_by(NutritionMealTemplate.created_at.asc(), NutritionMealTemplate.id.asc())
        .all()
    )
    nutrition_plans = (
        db.query(NutritionPlan)
        .options(selectinload(NutritionPlan.items))
        .filter(NutritionPlan.user_id == user.id)
        .order_by(NutritionPlan.plan_date.asc(), NutritionPlan.id.asc())
        .all()
    )
    grocery_lists = (
        db.query(GroceryList)
        .options(selectinload(GroceryList.items).selectinload(GroceryListItem.sources))
        .filter(GroceryList.user_id == user.id)
        .order_by(GroceryList.week_start.asc(), GroceryList.id.asc())
        .all()
    )
    food_search_aliases = (
        db.query(FoodSearchAlias)
        .filter(FoodSearchAlias.user_id == user.id)
        .order_by(FoodSearchAlias.created_at.asc(), FoodSearchAlias.id.asc())
        .all()
    )
    nutrition_import_drafts = (
        db.query(NutritionImportDraft)
        .filter(
            NutritionImportDraft.owner_user_id == user.id,
            NutritionImportDraft.expires_at > datetime.now(UTC).replace(tzinfo=None),
        )
        .order_by(NutritionImportDraft.created_at.asc(), NutritionImportDraft.id.asc())
        .all()
    )
    nutrition_import_upload_attempts = (
        db.query(NutritionImportUploadAttempt)
        .filter(NutritionImportUploadAttempt.owner_user_id == user.id)
        .order_by(
            NutritionImportUploadAttempt.created_at.asc(), NutritionImportUploadAttempt.id.asc()
        )
        .all()
    )
    diary_entries = (
        db.query(FoodDiaryEntry)
        .filter(FoodDiaryEntry.user_id == user.id)
        .order_by(FoodDiaryEntry.diary_date.asc(), FoodDiaryEntry.id.asc())
        .all()
    )
    diary_day_statuses = (
        db.query(FoodDiaryDayStatus)
        .filter(FoodDiaryDayStatus.user_id == user.id)
        .order_by(FoodDiaryDayStatus.diary_date.asc())
        .all()
    )
    diary_copy_operations = (
        db.query(FoodDiaryCopyOperation)
        .filter(FoodDiaryCopyOperation.user_id == user.id)
        .order_by(FoodDiaryCopyOperation.created_at.asc(), FoodDiaryCopyOperation.id.asc())
        .all()
    )
    diary_batch_operations = (
        db.query(FoodDiaryBatchOperation)
        .filter(FoodDiaryBatchOperation.user_id == user.id)
        .order_by(FoodDiaryBatchOperation.created_at.asc(), FoodDiaryBatchOperation.id.asc())
        .all()
    )
    program_templates = (
        db.query(ProgramTemplate)
        .options(
            selectinload(ProgramTemplate.days)
            .selectinload(ProgramTemplateDay.exercises)
            .options(
                joinedload(ProgramTemplateExercise.exercise),
                selectinload(ProgramTemplateExercise.weekly_prescriptions),
            )
        )
        .filter(ProgramTemplate.owner_user_id == user.id)
        .order_by(ProgramTemplate.created_at.asc(), ProgramTemplate.id.asc())
        .all()
    )
    public_shares = (
        db.query(PublicShare)
        .filter(PublicShare.owner_user_id == user.id)
        .order_by(PublicShare.created_at.asc(), PublicShare.id.asc())
        .all()
    )
    public_share_imports = (
        db.query(PublicShareImport)
        .filter(PublicShareImport.recipient_user_id == user.id)
        .order_by(PublicShareImport.created_at.asc(), PublicShareImport.id.asc())
        .all()
    )
    hidden_templates = (
        db.query(HiddenProgramTemplate)
        .filter(HiddenProgramTemplate.user_id == user.id)
        .order_by(HiddenProgramTemplate.hidden_at.asc(), HiddenProgramTemplate.id.asc())
        .all()
    )
    custom_exercises = (
        db.query(Exercise)
        .options(
            selectinload(Exercise.muscle_links).joinedload(ExerciseMuscle.muscle),
            selectinload(Exercise.equipment_links).joinedload(ExerciseEquipment.equipment),
            selectinload(Exercise.guide_metadata),
        )
        .filter(Exercise.created_by_user_id == user.id)
        .order_by(Exercise.id.asc())
        .all()
    )
    custom_exercise_ids = {row.id for row in custom_exercises}
    exercise_setup_memories = (
        db.query(ExerciseSetupMemory)
        .filter(ExerciseSetupMemory.user_id == user.id)
        .order_by(ExerciseSetupMemory.created_at.asc(), ExerciseSetupMemory.id.asc())
        .all()
    )
    visible_exercise_ids = {
        row.id
        for row in db.query(Exercise.id)
        .filter(or_(Exercise.created_by_user_id.is_(None), Exercise.created_by_user_id == user.id))
        .all()
    }
    alternatives = (
        db.query(ExerciseAlternative)
        .filter(
            or_(
                ExerciseAlternative.exercise_id.in_(custom_exercise_ids),
                ExerciseAlternative.alternative_exercise_id.in_(custom_exercise_ids),
            ),
            ExerciseAlternative.exercise_id.in_(visible_exercise_ids),
            ExerciseAlternative.alternative_exercise_id.in_(visible_exercise_ids),
        )
        .all()
        if custom_exercise_ids
        else []
    )
    alternatives_by_exercise = {
        exercise_id: sorted(
            {
                row.alternative_exercise_id if row.exercise_id == exercise_id else row.exercise_id
                for row in alternatives
                if exercise_id in {row.exercise_id, row.alternative_exercise_id}
            }
        )
        for exercise_id in custom_exercise_ids
    }
    setting = db.query(NotificationSetting).filter(NotificationSetting.user_id == user.id).first()
    reminder_template_schedules = (
        db.query(ReminderTemplateSchedule)
        .filter(ReminderTemplateSchedule.user_id == user.id)
        .order_by(ReminderTemplateSchedule.template_key.asc())
        .all()
    )
    notifications = (
        db.query(Notification)
        .filter(Notification.user_id == user.id)
        .order_by(Notification.created_at.asc(), Notification.id.asc())
        .all()
    )
    web_push_subscriptions = (
        db.query(WebPushSubscription)
        .filter(WebPushSubscription.user_id == user.id)
        .order_by(WebPushSubscription.created_at.asc(), WebPushSubscription.id.asc())
        .all()
    )
    notification_deliveries = (
        db.query(NotificationDelivery)
        .join(Notification, Notification.id == NotificationDelivery.notification_id)
        .filter(Notification.user_id == user.id)
        .order_by(NotificationDelivery.created_at.asc(), NotificationDelivery.id.asc())
        .all()
    )
    digest_preference = (
        db.query(WeeklyDigestPreference).filter(WeeklyDigestPreference.user_id == user.id).first()
    )
    digest_deliveries = (
        db.query(WeeklyDigestDelivery)
        .filter(WeeklyDigestDelivery.user_id == user.id)
        .order_by(WeeklyDigestDelivery.created_at.asc(), WeeklyDigestDelivery.id.asc())
        .all()
    )
    relations = (
        db.query(CoachClient)
        .filter(or_(CoachClient.coach_user_id == user.id, CoachClient.client_user_id == user.id))
        .order_by(CoachClient.created_at.asc(), CoachClient.id.asc())
        .all()
    )
    coach_nutrition_proposals = (
        db.query(CoachNutritionProposal)
        .filter(CoachNutritionProposal.client_user_id == user.id)
        .order_by(CoachNutritionProposal.id.asc())
        .all()
    )
    session_series = (
        db.query(CoachSessionSeries)
        .filter(
            or_(
                CoachSessionSeries.coach_user_id == user.id,
                CoachSessionSeries.client_user_id == user.id,
            )
        )
        .order_by(CoachSessionSeries.start_date.asc(), CoachSessionSeries.id.asc())
        .all()
    )
    business_sessions = (
        db.query(CoachBusinessSession)
        .filter(
            or_(
                CoachBusinessSession.coach_user_id == user.id,
                CoachBusinessSession.client_user_id == user.id,
            )
        )
        .order_by(CoachBusinessSession.starts_at_utc.asc(), CoachBusinessSession.id.asc())
        .all()
    )
    packages = (
        db.query(CoachPackage)
        .filter(or_(CoachPackage.coach_user_id == user.id, CoachPackage.client_user_id == user.id))
        .order_by(CoachPackage.created_at.asc(), CoachPackage.id.asc())
        .all()
    )
    package_ids = [package.id for package in packages if package.coach_user_id == user.id]
    package_ledger = (
        db.query(CoachPackageLedgerEntry)
        .filter(CoachPackageLedgerEntry.package_id.in_(package_ids))
        .order_by(CoachPackageLedgerEntry.created_at.asc(), CoachPackageLedgerEntry.id.asc())
        .all()
        if package_ids
        else []
    )
    payments = (
        db.query(CoachPayment)
        .filter(CoachPayment.coach_user_id == user.id)
        .order_by(CoachPayment.created_at.asc(), CoachPayment.id.asc())
        .all()
    )
    coach_tasks = (
        db.query(CoachTask)
        .filter(
            CoachTask.coach_user_id == user.id,
            or_(
                CoachTask.source_kind.is_distinct_from("weekly_check_in"),
                current_weekly_record(CoachTask),
            ),
        )
        .order_by(CoachTask.created_at.asc(), CoachTask.id.asc())
        .all()
    )
    client_feedback = visible_feedback_query(db, user).order_by(ClientCheckInFeedback.id).all()
    coach_check_in_reviews = (
        db.query(CoachCheckInReview)
        .filter(
            CoachCheckInReview.coach_user_id == user.id, current_weekly_record(CoachCheckInReview)
        )
        .order_by(CoachCheckInReview.created_at.asc(), CoachCheckInReview.id.asc())
        .all()
    )
    report_handoffs = (
        db.query(ReportHandoff)
        .filter(
            or_(
                ReportHandoff.sender_user_id == user.id,
                ReportHandoff.trainer_user_id == user.id,
            )
        )
        .order_by(ReportHandoff.created_at.asc(), ReportHandoff.id.asc())
        .all()
    )
    coach_applications = (
        db.query(CoachRoleApplication)
        .filter(CoachRoleApplication.user_id == user.id)
        .order_by(CoachRoleApplication.created_at.asc(), CoachRoleApplication.id.asc())
        .all()
    )
    audit_events = (
        db.query(AuditEvent)
        .filter(or_(AuditEvent.actor_user_id == user.id, AuditEvent.target_user_id == user.id))
        .order_by(AuditEvent.created_at.asc(), AuditEvent.id.asc())
        .all()
    )
    ai_coach_consent = (
        db.query(AiCoachConsent).filter(AiCoachConsent.user_id == user.id).one_or_none()
    )
    ai_coach_memory_consent = (
        db.query(AiCoachMemoryConsent).filter(AiCoachMemoryConsent.user_id == user.id).one_or_none()
    )
    ai_coach_memories = (
        db.query(AiCoachMemory)
        .filter(AiCoachMemory.user_id == user.id)
        .order_by(AiCoachMemory.created_at.asc(), AiCoachMemory.id.asc())
        .all()
    )
    ai_coach_conversations = (
        db.query(AiCoachConversation)
        .filter(AiCoachConversation.user_id == user.id)
        .order_by(AiCoachConversation.created_at.asc(), AiCoachConversation.id.asc())
        .all()
    )
    ai_coach_conversation_ids = [conversation.id for conversation in ai_coach_conversations]
    ai_coach_conversation_messages = (
        db.query(AiCoachConversationMessage)
        .filter(AiCoachConversationMessage.conversation_id.in_(ai_coach_conversation_ids))
        .order_by(
            AiCoachConversationMessage.created_at.asc(),
            AiCoachConversationMessage.id.asc(),
        )
        .all()
        if ai_coach_conversation_ids
        else []
    )
    workout_comments = (
        visible_comments(db, user.id)
        .options(joinedload(WorkoutComment.revisions))
        .order_by(WorkoutComment.created_at.asc(), WorkoutComment.id.asc())
        .all()
    )
    profile = user.profile
    return {
        "schema_version": ACCOUNT_EXPORT_SCHEMA_VERSION,
        "exported_at": datetime.now(UTC),
        "account": {
            "id": user.id,
            "telegram_user_id": user.telegram_user_id,
            "username": user.username,
            "app_focus": user.app_focus,
            "first_name": user.first_name,
            "last_name": user.last_name,
            "photo_url": user.photo_url,
            "created_at": user.created_at,
            "is_coach": user.is_coach,
            "is_admin": user.is_admin,
            "is_active": user.is_active,
        },
        "custom_avatar": (
            {
                "content_type": user.custom_avatar_content_type,
                "byte_size": user.custom_avatar_byte_size,
                "width": user.custom_avatar_width,
                "height": user.custom_avatar_height,
                "sha256": user.custom_avatar_sha256,
                "created_at": user.custom_avatar_created_at,
                "updated_at": user.custom_avatar_updated_at,
                "file": "avatar/avatar.webp",
            }
            if user.custom_avatar_updated_at is not None
            else None
        ),
        "auth_identities": [
            _fields(
                identity,
                (
                    "id",
                    "provider",
                    "subject",
                    "email",
                    "email_verified",
                    "created_at",
                    "last_login_at",
                ),
            )
            for identity in auth_identities
        ],
        "local_credential": (
            _fields(
                local_credential,
                ("username_normalized", "created_at", "password_changed_at"),
            )
            if local_credential
            else None
        ),
        "first_touch_attribution": (
            _fields(
                first_touch_attribution,
                (
                    "first_touch_source",
                    "first_touch_medium",
                    "first_touch_campaign",
                    "first_landing_path",
                    "first_referrer",
                    "first_touch_at",
                    "utm_source",
                    "utm_medium",
                    "utm_campaign",
                    "utm_content",
                    "utm_term",
                    "created_at",
                ),
            )
            if first_touch_attribution
            else None
        ),
        "profile": (
            {
                "full_name": profile.full_name,
                "birth_date": profile.birth_date,
                "sex": profile.sex,
                "goal": profile.goal,
                "level": profile.level,
                "height_cm": profile.height_cm,
                "weight_kg": profile.weight_kg,
                "workouts_per_week": profile.workouts_per_week,
                "cardio_trainings_per_week": profile.cardio_trainings_per_week,
                "resting_heart_rate": profile.resting_heart_rate,
                "body_priority": serialize_body_priority(profile),
                "equipment_profiles": {
                    "active_profile_id": profile.active_equipment_profile_id,
                    "profiles": profile.equipment_profiles or [],
                },
                "training_preferences": {
                    "preferred_duration_min": profile.preferred_workout_duration_min,
                    "preferred_duration_max": profile.preferred_workout_duration_max,
                    "preferred_weekdays": profile.preferred_training_weekdays,
                    "preferred_time": profile.preferred_training_time,
                    "location_profiles": profile.training_location_profiles,
                    "preferred_exercise_ids": profile.preferred_exercise_ids,
                    "avoided_exercises": profile.avoided_exercises,
                    "note": profile.training_preferences_note,
                    "updated_at": profile.training_preferences_updated_at,
                    "updated_by_user_id": profile.training_preferences_updated_by_user_id,
                },
                "timezone": profile.timezone,
            }
            if profile
            else None
        ),
        "nutrition": (_fields(nutrition, NUTRITION_FIELDS) if nutrition else None),
        "nutrition_target_history": [
            _fields(target, NUTRITION_FIELDS) for target in nutrition_history
        ],
        "nutrition_target_day_snapshots": [
            _fields(snapshot, ("diary_date", "target_id", "captured_at"))
            for snapshot in nutrition_snapshots
        ],
        "nutrition_target_date_overrides": [
            _fields(
                override,
                ("id", "target_date", "day_type", "target_id", "created_by_user_id", "created_at"),
            )
            for override in nutrition_overrides
        ],
        "nutrition_schedule_bindings": [
            _fields(
                item,
                ("id", "program_revision_id", "effective_from", "created_by_user_id", "created_at"),
            )
            for item in nutrition_bindings
        ],
        "nutrition_target_schedule_rules": [
            _fields(
                item,
                (
                    "id",
                    "target_id",
                    "program_id",
                    "scope",
                    "day_type",
                    "week_type",
                    "effective_from",
                    "source_cycle_week",
                    "cycle_boundary",
                    "weekday",
                    "created_by_user_id",
                    "created_at",
                ),
            )
            for item in nutrition_schedule_rules
        ],
        "hydration": {
            "goals": [
                _fields(
                    row,
                    (
                        "id",
                        "status",
                        "target_ml",
                        "source",
                        "method_version",
                        "reference_scope",
                        "sex",
                        "adult_confirmed",
                        "effective_from",
                        "effective_to",
                        "created_at",
                    ),
                )
                for row in hydration_goals
            ],
            "entries": [
                _fields(
                    row,
                    (
                        "id",
                        "occurred_at",
                        "diary_date",
                        "timezone",
                        "volume_ml",
                        "beverage_type",
                        "source",
                        "created_at",
                        "updated_at",
                    ),
                )
                for row in hydration_entries
            ],
            "presets": [
                _fields(
                    row,
                    ("id", "label", "volume_ml", "beverage_type", "position", "created_at"),
                )
                for row in hydration_presets
            ],
        },
        "energy_calibrations": [
            _fields(row, ENERGY_CALIBRATION_FIELDS) for row in energy_calibrations
        ],
        "weekly_check_ins": [_fields(row, WEEKLY_CHECK_IN_FIELDS) for row in weekly_check_ins],
        "lifecycle_milestones": [
            _fields(
                row,
                (
                    "id",
                    "milestone_type",
                    "schema_version",
                    "occurred_at",
                    "workout_id",
                    "program_id",
                    "program_revision_number",
                    "missed_at",
                    "surface",
                    "server_confirmed",
                    "authoritative_outcome_status",
                ),
            )
            for row in lifecycle_milestones
        ],
        "daily_wellbeing_check_ins": [
            _fields(row, DAILY_WELLBEING_FIELDS) for row in daily_wellbeing_check_ins
        ],
        "nutrition_meal_notes": [
            _fields(
                row,
                (
                    "local_date",
                    "meal_type",
                    "timezone_at_entry",
                    "hunger_before",
                    "fullness_after",
                    "energy",
                    "note",
                    "created_at",
                    "updated_at",
                ),
            )
            for row in nutrition_meal_notes
        ],
        "nutrition_notes_consent": (
            _fields(
                nutrition_notes_consent, ("status", "consent_version", "granted_at", "revoked_at")
            )
            if nutrition_notes_consent
            else None
        ),
        "measurement_definitions": [
            {
                "id": definition.id,
                "label": definition.label,
                "unit": definition.unit,
                "archived": definition.archived_at is not None,
                "created_at": definition.created_at,
                "updated_at": definition.updated_at,
            }
            for definition in measurement_definitions
        ],
        "progress_photos": [
            {
                "id": photo.id,
                "day": photo.day.isoformat(),
                "pose": photo.pose,
                "consented_at": photo.consented_at.isoformat(),
                "link_id": photo.link_id,
            }
            for photo in db.query(ProgressPhoto).filter_by(user_id=user.id).all()
        ],
        "personal_goals": [
            _fields(
                row,
                (
                    "goal_id",
                    "exercise_id",
                    "condition_value",
                    "version",
                    "title",
                    "metric",
                    "baseline",
                    "target",
                    "started_on",
                    "deadline",
                    "archived",
                    "created_at",
                ),
            )
            for row in db.query(PersonalGoalVersion)
            .filter_by(user_id=user.id)
            .order_by(PersonalGoalVersion.goal_id, PersonalGoalVersion.version)
        ],
        "measurements": [
            {
                **_fields(row, MEASUREMENT_FIELDS),
                "custom_values": [
                    {
                        "definition_id": value.definition_id,
                        "value": value.value,
                    }
                    for value in sorted(
                        row.custom_values,
                        key=lambda item: (item.definition_id, item.id),
                    )
                ],
            }
            for row in measurements
        ],
        "cardio_templates": read_library(db, user.id).model_dump(mode="json")["templates"],
        "cardio_sessions": [
            _fields(
                row,
                (
                    "id",
                    "activity_type",
                    "interval_seconds",
                    "interval_kinds",
                    "duration_minutes",
                    "distance_km",
                    "average_heart_rate_bpm",
                    "heart_rate_zone",
                    "note",
                    "scheduled_at",
                    "status",
                    "source",
                    "completed_at",
                    "created_at",
                    "updated_at",
                ),
            )
            for row in cardio_sessions
        ],
        "private_foods": [_serialize_food(row) for row in private_foods],
        "food_favorites": [
            {"created_at": favorite.created_at, "food": _serialize_food(food)}
            for favorite, food in favorite_foods
        ],
        "nutrition_catalog_contributions": [
            _fields(
                contribution,
                (
                    "id",
                    "food_id",
                    "visibility",
                    "state",
                    "payload_digest",
                    "canonical_payload",
                    "source_version",
                    "created_at",
                    "updated_at",
                ),
            )
            for contribution in nutrition_catalog_contributions
        ],
        "recipes": [
            {
                **_fields(recipe, ("id", "name", "final_weight_g", "created_at", "updated_at")),
                "ingredients": [
                    _serialize_recipe_ingredient(ingredient) for ingredient in recipe.ingredients
                ],
            }
            for recipe in recipes
        ],
        "nutrition_meal_templates": [_serialize_meal_template(row) for row in meal_templates],
        "nutrition_plans": [_serialize_nutrition_plan(row) for row in nutrition_plans],
        "grocery_lists": [_serialize_grocery_list(row) for row in grocery_lists],
        "food_search_aliases": [
            _fields(
                row,
                ("id", "alias", "normalized_alias", "food_id", "created_at", "updated_at"),
            )
            for row in food_search_aliases
        ],
        "nutrition_import_drafts": [
            _fields(
                row,
                (
                    "id",
                    "provider",
                    "source",
                    "parser_version",
                    "adapter_id",
                    "schema_version",
                    "status",
                    "revision",
                    "document",
                    "skipped_rows",
                    "resolutions",
                    "receipt",
                    "catalog_receipt",
                    "created_at",
                    "expires_at",
                ),
            )
            for row in nutrition_import_drafts
        ],
        "nutrition_import_upload_attempts": [
            _fields(row, ("created_at",)) for row in nutrition_import_upload_attempts
        ],
        "food_diary_entries": [
            {
                **_fields(
                    row,
                    (
                        "id",
                        "food_id",
                        "recipe_id",
                        "copy_operation_id",
                        "batch_operation_id",
                        "copied_from_entry_id",
                        "diary_date",
                        "meal_type",
                        "logged_at",
                        "entry_kind",
                        "nutrition_source",
                        "amount",
                        "amount_unit",
                        "weight_g",
                        "quick_energy_kcal",
                        "quick_protein_g",
                        "quick_fat_g",
                        "quick_carbs_g",
                    ),
                ),
                **_fields(row, DIARY_SNAPSHOT_NUTRIENT_FIELDS),
                "created_at": row.created_at,
                "updated_at": row.updated_at,
            }
            for row in diary_entries
        ],
        "food_diary_day_statuses": [
            _fields(row, ("diary_date", "status", "updated_at")) for row in diary_day_statuses
        ],
        "food_diary_copy_operations": [
            _fields(
                row,
                (
                    "id",
                    "copy_scope",
                    "source_entry_id",
                    "source_date",
                    "source_meal_type",
                    "target_date",
                    "target_meal_type",
                    "created_at",
                ),
            )
            for row in diary_copy_operations
        ],
        "food_diary_batch_operations": [
            _fields(
                row,
                ("id", "operation_kind", "template_id", "diary_date", "meal_type", "created_at"),
            )
            for row in diary_batch_operations
        ],
        "program_templates": [_serialize_program_template(row) for row in program_templates],
        "public_shares": [
            {
                "share_id": row.share_id,
                "share_type": row.share_type,
                "status": row.status,
                "snapshot_hash": row.snapshot_hash,
                "public_snapshot": row.public_snapshot,
                "created_at": row.created_at,
                "revoked_at": row.revoked_at,
            }
            for row in public_shares
        ],
        "public_share_imports": [
            _fields(row, ("template_id", "user_program_id", "created_at"))
            for row in public_share_imports
        ],
        "hidden_program_templates": [
            _fields(row, ("id", "template_id", "hidden_at")) for row in hidden_templates
        ],
        "programs": [_serialize_program(program, rest_by_workout) for program in programs],
        "imported_workouts": [
            {
                **_serialize_workout(workout, rest_by_workout),
                "completed_at_utc": workout.completed_at_utc,
                "source_timezone": provenance.source_timezone,
                "source_data": provenance.source_data,
                "source_provider": provenance.provider,
                "parser_version": provenance.parser_version,
            }
            for workout, provenance in imported_workouts
        ],
        "exercise_setup_memories": [
            _fields(
                row,
                ("id", "exercise_id", "body", "version", "created_at", "updated_at"),
            )
            for row in exercise_setup_memories
        ],
        "custom_exercises": [
            {
                **_fields(
                    exercise,
                    (
                        "id",
                        "slug",
                        "title",
                        "primary_muscle",
                        "equipment",
                        "difficulty_level",
                        "source_exercise_id",
                        "is_deleted",
                    ),
                ),
                "muscles": [
                    {
                        "identifier": link.muscle.identifier,
                        "role": link.role,
                        "position": link.position,
                    }
                    for link in exercise.muscle_links
                ],
                "equipment_items": [
                    {
                        "identifier": link.equipment.identifier,
                        "position": link.position,
                    }
                    for link in exercise.equipment_links
                ],
                "guide": (
                    _fields(
                        exercise.guide_metadata,
                        (
                            "safety_notes",
                            "source_name",
                            "source_url",
                            "source_license",
                            "source_license_url",
                            "media_reference",
                        ),
                    )
                    if exercise.guide_metadata
                    else None
                ),
                "alternative_exercise_ids": alternatives_by_exercise[exercise.id],
            }
            for exercise in custom_exercises
        ],
        "coaching_relationships": [
            {
                "id": relation.id,
                "role": "coach" if relation.coach_user_id == user.id else "client",
                "status": relation.status,
                "nutrition_access": relation.nutrition_access is not False,
                **(
                    {"operational_status": relation.operational_status or "active"}
                    if relation.coach_user_id == user.id
                    else {}
                ),
                "created_at": relation.created_at,
                "accepted_at": relation.accepted_at,
                "ended_at": relation.ended_at,
                "ended_reason": relation.ended_reason,
            }
            for relation in relations
        ],
        "coach_nutrition_proposals": [
            _fields(
                proposal,
                (
                    "id",
                    "coach_user_id",
                    "relationship_id",
                    "version",
                    "target_date",
                    "target_id",
                    "plan_revision",
                    "request",
                    "before",
                    "status",
                    "created_at",
                    "decided_at",
                ),
            )
            for proposal in coach_nutrition_proposals
        ],
        "coach_signal_receipts": [
            _fields(receipt, ("link_id", "signal", "handled_at"))
            for receipt in db.query(CoachSignalReceipt)
            .join(CoachClient, CoachSignalReceipt.link_id == CoachClient.id)
            .filter(CoachClient.coach_user_id == user.id)
            .order_by(CoachSignalReceipt.link_id, CoachSignalReceipt.signal)
        ],
        "coach_periods": [
            _fields(period, ("id", "payment_id", "service", "starts_on", "ends_on", "version"))
            for period in db.query(CoachPeriod).filter_by(coach_id=user.id).order_by(CoachPeriod.id)
        ],
        "coach_movements": [
            _fields(
                entry,
                ("id", "period_id", "kind", "occurred_on", "amount_minor", "note", "created_at"),
            )
            for entry in db.query(CoachMovement)
            .join(CoachPeriod, CoachMovement.period_id == CoachPeriod.id)
            .filter(CoachPeriod.coach_id == user.id)
            .order_by(CoachMovement.id)
        ],
        "coach_groups": [
            group.model_dump() for group in list_groups(db, user, search="", offset=0, limit=None)
        ],
        "coach_session_series": [
            _fields(
                series,
                (
                    "id",
                    "client_user_id",
                    "package_id",
                    "recurrence_kind",
                    "weekdays",
                    "start_date",
                    "start_time",
                    "recurrence_end_date",
                    "occurrence_count",
                    "timezone",
                    "duration_minutes",
                    "format",
                    "location",
                    "status",
                    "created_at",
                    "updated_at",
                ),
            )
            for series in session_series
        ],
        "coach_business_sessions": [
            _crm_business_session_fields(session) for session in business_sessions
        ],
        "coach_packages": [_crm_package_fields(package, user.id) for package in packages],
        "coach_package_ledger": [
            _fields(
                entry,
                (
                    "id",
                    "package_id",
                    "session_id",
                    "entry_type",
                    "quantity",
                    "reason",
                    "created_at",
                ),
            )
            for entry in package_ledger
        ],
        "coach_payments": [_crm_payment_fields(payment, user.id) for payment in payments],
        "coach_tasks": [
            _fields(
                task,
                (
                    "id",
                    "client_user_id",
                    "title",
                    "due_at_utc",
                    "timezone",
                    "kind",
                    "source_kind",
                    "source_id",
                    "reason",
                    "state",
                    "completed_at",
                    "reopened_at",
                    "created_at",
                    "updated_at",
                ),
            )
            for task in coach_tasks
        ],
        "client_check_in_feedback": [
            _fields(
                row,
                (
                    "id",
                    "check_in_id",
                    "response",
                    "task_title",
                    "due_at",
                    "created_at",
                    "completed_at",
                ),
            )
            for row in client_feedback
        ],
        "coach_check_in_reviews": [
            _fields(
                review,
                (
                    "id",
                    "client_user_id",
                    "check_in_id",
                    "follow_up_task_id",
                    "status",
                    "response",
                    "reviewed_at",
                    "created_at",
                    "updated_at",
                ),
            )
            for review in coach_check_in_reviews
        ],
        "report_handoffs": [
            {
                "id": handoff.id,
                "role": "sender" if handoff.sender_user_id == user.id else "trainer",
                "sender_user_id": handoff.sender_user_id,
                "trainer_user_id": handoff.trainer_user_id,
                "relationship_id": handoff.relationship_id,
                "period": handoff.period,
                "period_start": handoff.period_start,
                "period_end": handoff.period_end,
                "timezone": handoff.timezone,
                "report_contract_version": handoff.report_contract_version,
                "included_section_ids": handoff.included_section_ids,
                "client_comment": handoff.client_comment,
                "delivery_attempt": handoff.delivery_attempt,
                "notification_id": handoff.notification_id,
                "created_at": handoff.created_at,
            }
            for handoff in report_handoffs
        ],
        "workout_comments": [
            {
                "id": comment.id,
                "trainer_author_id": comment.trainer_author_id,
                "workout_id": comment.workout_id,
                "workout_exercise_id": comment.workout_exercise_id,
                "body": comment.body,
                "body_format": "plain_text",
                "created_at": comment.created_at,
                "updated_at": comment.updated_at,
                "revisions": [
                    _fields(
                        revision,
                        ("revision_number", "body", "edited_by_user_id", "created_at"),
                    )
                    for revision in comment.revisions
                ],
            }
            for comment in workout_comments
        ],
        "coach_role_applications": [
            _fields(
                application,
                ("id", "status", "source", "created_at", "reviewed_at"),
            )
            for application in coach_applications
        ],
        "notification_settings": (
            _fields(
                setting,
                (
                    "workout_reminders_enabled",
                    "weekly_check_in_reminders_enabled",
                    "measurement_reminders_enabled",
                    "meal_reminders_enabled",
                    "hydration_reminders_enabled",
                    "movement_reminders_enabled",
                    "telegram_enabled",
                    "reminder_hour",
                    "quiet_hours_start",
                    "quiet_hours_end",
                ),
            )
            if setting
            else None
        ),
        "reminder_template_schedules": [
            _fields(
                schedule,
                (
                    "template_key",
                    "template_version",
                    "weekdays",
                    "schedule_times",
                    "window_start",
                    "window_end",
                    "interval_minutes",
                    "max_per_day",
                    "minimum_spacing_minutes",
                    "created_at",
                    "updated_at",
                ),
            )
            for schedule in reminder_template_schedules
        ],
        "notifications": [
            _fields(
                row,
                (
                    "id",
                    "channel",
                    "category",
                    "event_kind",
                    "title",
                    "body",
                    "scheduled_for",
                    "status",
                    "created_at",
                    "sent_at",
                    "read_at",
                    "action_url",
                ),
            )
            | ({"body": COMMENT_NOTICE} if row.category == "trainer_comment" else {})
            for row in notifications
        ],
        # Browser capability URLs and encryption keys are intentionally excluded from exports.
        "web_push_subscriptions": [
            _fields(
                subscription,
                (
                    "id",
                    "created_at",
                    "updated_at",
                    "last_success_at",
                    "last_failure_at",
                    "failure_count",
                    "last_error",
                ),
            )
            for subscription in web_push_subscriptions
        ],
        "notification_deliveries": [
            _fields(
                delivery,
                (
                    "id",
                    "notification_id",
                    "subscription_id",
                    "channel",
                    "status",
                    "attempt_count",
                    "last_error",
                    "created_at",
                    "sent_at",
                ),
            )
            for delivery in notification_deliveries
        ],
        "weekly_digest_preference": (
            _fields(
                digest_preference,
                (
                    "weekly_news_digest_enabled",
                    "consent_version",
                    "subscribed_at",
                    "unsubscribed_at",
                    "disabled_reason",
                    "last_digest_issue_id",
                    "last_sent_at",
                ),
            )
            if digest_preference
            else None
        ),
        "weekly_digest_deliveries": [
            _fields(
                row,
                (
                    "issue_id",
                    "status",
                    "attempt_count",
                    "last_error_code",
                    "created_at",
                    "sent_at",
                ),
            )
            for row in digest_deliveries
        ],
        "audit_events": [
            _fields(
                event,
                ("id", "action", "resource_type", "resource_id", "details", "created_at"),
            )
            for event in audit_events
        ],
        "ai_coach_consent": (
            _fields(
                ai_coach_consent,
                (
                    "status",
                    "scope",
                    "consent_version",
                    "provider_name",
                    "provider_policy_revision",
                    "consent_source",
                    "granted_at",
                    "revoked_at",
                    "created_at",
                    "updated_at",
                ),
            )
            if ai_coach_consent is not None
            else None
        ),
        "ai_coach_conversations": [
            _fields(conversation, ("id", "title", "created_at", "updated_at"))
            for conversation in ai_coach_conversations
        ],
        "ai_coach_conversation_messages": [
            _serialize_ai_coach_conversation_message(message)
            for message in ai_coach_conversation_messages
        ],
        "ai_coach_memory_consent": (
            _fields(
                ai_coach_memory_consent,
                (
                    "status",
                    "scope",
                    "consent_version",
                    "consent_source",
                    "granted_at",
                    "paused_at",
                    "revoked_at",
                    "created_at",
                    "updated_at",
                ),
            )
            if ai_coach_memory_consent is not None
            else None
        ),
        "ai_coach_memories": [
            _fields(
                memory,
                (
                    "id",
                    "category",
                    "value_text",
                    "source_kind",
                    "confidence",
                    "status",
                    "source_ref",
                    "version",
                    "created_at",
                    "updated_at",
                    "last_used_at",
                    "expires_at",
                ),
            )
            for memory in ai_coach_memories
        ],
    }
