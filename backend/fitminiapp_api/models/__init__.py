from fitminiapp_api.models.account import AccountDataExport
from fitminiapp_api.models.acquisition import FirstTouchAttribution
from fitminiapp_api.models.ai_coach import (
    AiCoachConsent,
    AiCoachConversation,
    AiCoachConversationMessage,
    AiCoachConversationMessageRequest,
    AiCoachMemory,
    AiCoachMemoryConsent,
    AiCoachQuotaReservation,
    AiCoachQuotaWindow,
)
from fitminiapp_api.models.audit import AuditEvent
from fitminiapp_api.models.auth_identity import AuthActionToken, AuthIdentity, LocalCredential
from fitminiapp_api.models.billing import Payment, Plan, Subscription
from fitminiapp_api.models.cardio import CardioSession
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.check_in_templates import (
    CoachCheckInAssignment,
    CoachCheckInResponse,
    CoachCheckInTemplate,
    CoachCheckInTemplateVersion,
)
from fitminiapp_api.models.coach_crm import (
    CoachBusinessSession,
    CoachPackage,
    CoachPackageLedgerEntry,
    CoachPayment,
    CoachSessionSeries,
    CoachTask,
)
from fitminiapp_api.models.coach_groups import CoachGroup, CoachGroupMember
from fitminiapp_api.models.coach_nutrition_proposal import CoachNutritionProposal
from fitminiapp_api.models.coach_practice import CoachMovement, CoachPeriod, CoachSignalReceipt
from fitminiapp_api.models.coach_reviews import CoachCheckInReview
from fitminiapp_api.models.coach_workflow_templates import (
    CoachCommunicationDraft,
    CoachWorkflowAssignment,
    CoachWorkflowTemplate,
    CoachWorkflowTemplateVersion,
)
from fitminiapp_api.models.daily_wellbeing import DailyWellbeingCheckIn
from fitminiapp_api.models.exercise import (
    Equipment,
    Exercise,
    ExerciseAlternative,
    ExerciseEquipment,
    ExerciseGuideMetadata,
    ExerciseMuscle,
    Muscle,
)
from fitminiapp_api.models.exercise_setup_memory import ExerciseSetupMemory
from fitminiapp_api.models.feedback import WorkoutComment, WorkoutCommentRevision
from fitminiapp_api.models.food import Food, FoodFavorite
from fitminiapp_api.models.food_diary import (
    FoodDiaryBatchOperation,
    FoodDiaryCopyOperation,
    FoodDiaryDayStatus,
    FoodDiaryEntry,
)
from fitminiapp_api.models.grocery_list import GroceryList, GroceryListItem, GroceryListItemSource
from fitminiapp_api.models.hydration import HydrationEntry, HydrationGoal, HydrationPreset
from fitminiapp_api.models.lifecycle_milestone import LifecycleMilestone
from fitminiapp_api.models.news import (
    HermesWebArticleSubmission,
    NewsCluster,
    NewsDraftRevision,
    NewsEditorialAction,
    NewsImageRevision,
    NewsItem,
    NewsPublicationSnapshot,
    NewsReviewDecision,
    NewsReviewDelivery,
    NewsSource,
    NewsStateTransition,
    WebArticle,
    WebArticleCandidate,
    WebArticleRevision,
)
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
from fitminiapp_api.models.nutrition_label import (
    NutritionCatalogContribution,
    NutritionCatalogIdentifier,
    NutritionLabelDraft,
)
from fitminiapp_api.models.nutrition_notes import NutritionMealNote, NutritionNotesConsent
from fitminiapp_api.models.nutrition_plan import (
    NutritionPlan,
    NutritionPlanItem,
    NutritionPlanOperation,
)
from fitminiapp_api.models.nutrition_power import (
    FoodSearchAlias,
    NutritionMealTemplate,
    NutritionMealTemplateItem,
)
from fitminiapp_api.models.oauth_transaction import OAuthTransaction
from fitminiapp_api.models.personal_goal import PersonalGoalVersion
from fitminiapp_api.models.photo_meal import PhotoMealDraft
from fitminiapp_api.models.program import (
    HiddenProgramTemplate,
    ProgramRevision,
    ProgramTemplate,
    ProgramTemplateDay,
    ProgramTemplateExercise,
    ProgramTemplateExerciseWeekPrescription,
    TrainingBlock,
    TrainingBlockPriorityMuscle,
    UserProgram,
    UserWorkout,
    UserWorkoutExercise,
    UserWorkoutSet,
    UserWorkoutSetSide,
    WorkoutAdaptation,
    WorkoutSetMutation,
)
from fitminiapp_api.models.program_import import ProgramImport
from fitminiapp_api.models.progress_photo import PendingPhotoDeletion, ProgressPhoto
from fitminiapp_api.models.public_share import PublicShare, PublicShareImport
from fitminiapp_api.models.recipe import Recipe, RecipeIngredient
from fitminiapp_api.models.reminder_template import ReminderTemplateSchedule
from fitminiapp_api.models.report_handoff import ReportHandoff
from fitminiapp_api.models.support import BotSupportCase
from fitminiapp_api.models.token import RefreshToken
from fitminiapp_api.models.user import (
    BodyMeasurement,
    BodyMeasurementCustomValue,
    BodyMeasurementDefinition,
    CoachClient,
    CoachClientInvite,
    CoachRoleApplication,
    User,
    UserProfile,
    UserProfilePriorityMuscle,
)
from fitminiapp_api.models.weekly_digest import (
    WeeklyDigestDelivery,
    WeeklyDigestIssue,
    WeeklyDigestIssueItem,
    WeeklyDigestPreference,
)
from fitminiapp_api.models.workout_exercise_note import (
    WorkoutExerciseNote,
    WorkoutExerciseNoteMutation,
)
from fitminiapp_api.models.workout_history_import import ImportedWorkout, WorkoutHistoryImportDraft
from fitminiapp_api.models.workout_rest import WorkoutRestAction, WorkoutRestSession

__all__ = [
    "AccountDataExport",
    "AiCoachConsent",
    "AiCoachConversation",
    "AiCoachConversationMessage",
    "AiCoachConversationMessageRequest",
    "AiCoachMemory",
    "AiCoachMemoryConsent",
    "AiCoachQuotaReservation",
    "AiCoachQuotaWindow",
    "AuditEvent",
    "AuthActionToken",
    "AuthIdentity",
    "BodyMeasurement",
    "BodyMeasurementCustomValue",
    "BodyMeasurementDefinition",
    "BotSupportCase",
    "CardioSession",
    "CoachBusinessSession",
    "CoachCheckInAssignment",
    "CoachCheckInResponse",
    "CoachCheckInReview",
    "CoachCheckInTemplate",
    "CoachCheckInTemplateVersion",
    "CoachClient",
    "CoachClientInvite",
    "CoachCommunicationDraft",
    "CoachGroup",
    "CoachGroupMember",
    "CoachMovement",
    "CoachNutritionProposal",
    "CoachPackage",
    "CoachPackageLedgerEntry",
    "CoachPayment",
    "CoachPeriod",
    "CoachRoleApplication",
    "CoachSessionSeries",
    "CoachSignalReceipt",
    "CoachTask",
    "CoachWorkflowAssignment",
    "CoachWorkflowTemplate",
    "CoachWorkflowTemplateVersion",
    "DailyWellbeingCheckIn",
    "EnergyCalibration",
    "Equipment",
    "Exercise",
    "ExerciseAlternative",
    "ExerciseEquipment",
    "ExerciseGuideMetadata",
    "ExerciseMuscle",
    "ExerciseSetupMemory",
    "FirstTouchAttribution",
    "Food",
    "FoodDiaryBatchOperation",
    "FoodDiaryCopyOperation",
    "FoodDiaryDayStatus",
    "FoodDiaryEntry",
    "FoodFavorite",
    "FoodSearchAlias",
    "GroceryList",
    "GroceryListItem",
    "GroceryListItemSource",
    "HermesWebArticleSubmission",
    "HiddenProgramTemplate",
    "HydrationEntry",
    "HydrationGoal",
    "HydrationPreset",
    "ImportedWorkout",
    "LifecycleMilestone",
    "LocalCredential",
    "Muscle",
    "NewsCluster",
    "NewsDraftRevision",
    "NewsEditorialAction",
    "NewsImageRevision",
    "NewsItem",
    "NewsPublicationSnapshot",
    "NewsReviewDecision",
    "NewsReviewDelivery",
    "NewsSource",
    "NewsStateTransition",
    "Notification",
    "NotificationDelivery",
    "NotificationSetting",
    "NutritionCatalogContribution",
    "NutritionCatalogIdentifier",
    "NutritionImportDraft",
    "NutritionImportUploadAttempt",
    "NutritionLabelDraft",
    "NutritionMealNote",
    "NutritionMealTemplate",
    "NutritionMealTemplateItem",
    "NutritionNotesConsent",
    "NutritionPlan",
    "NutritionPlanItem",
    "NutritionPlanOperation",
    "NutritionScheduleBinding",
    "NutritionTarget",
    "NutritionTargetDateOverride",
    "NutritionTargetDaySnapshot",
    "NutritionTargetScheduleRule",
    "OAuthTransaction",
    "Payment",
    "PendingPhotoDeletion",
    "PersonalGoalVersion",
    "PhotoMealDraft",
    "Plan",
    "ProgramImport",
    "ProgramRevision",
    "ProgramTemplate",
    "ProgramTemplateDay",
    "ProgramTemplateExercise",
    "ProgramTemplateExerciseWeekPrescription",
    "ProgressPhoto",
    "PublicShare",
    "PublicShareImport",
    "Recipe",
    "RecipeIngredient",
    "RefreshToken",
    "ReminderTemplateSchedule",
    "ReportHandoff",
    "Subscription",
    "TrainingBlock",
    "TrainingBlockPriorityMuscle",
    "User",
    "UserProfile",
    "UserProfilePriorityMuscle",
    "UserProgram",
    "UserWorkout",
    "UserWorkoutExercise",
    "UserWorkoutSet",
    "UserWorkoutSetSide",
    "WebArticle",
    "WebArticleCandidate",
    "WebArticleRevision",
    "WebPushSubscription",
    "WeeklyCheckIn",
    "WeeklyDigestDelivery",
    "WeeklyDigestIssue",
    "WeeklyDigestIssueItem",
    "WeeklyDigestPreference",
    "WorkoutAdaptation",
    "WorkoutComment",
    "WorkoutCommentRevision",
    "WorkoutExerciseNote",
    "WorkoutExerciseNoteMutation",
    "WorkoutHistoryImportDraft",
    "WorkoutRestAction",
    "WorkoutRestSession",
    "WorkoutSetMutation",
]
