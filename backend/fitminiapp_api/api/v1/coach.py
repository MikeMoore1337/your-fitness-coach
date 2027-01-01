from datetime import date, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Response, status
from sqlalchemy.orm import Session

from fitminiapp_api.api.dependencies.auth import require_coach
from fitminiapp_api.core.config import settings
from fitminiapp_api.core.timezone import (
    get_user_timezone_name,
    now_for_user_naive,
    today_in_timezone,
)
from fitminiapp_api.db.session import get_db
from fitminiapp_api.models.program import (
    UserProgram,
    UserWorkout,
)
from fitminiapp_api.models.user import CoachClient, User
from fitminiapp_api.schemas.check_in import WeeklyCheckInHistoryResponse
from fitminiapp_api.schemas.check_in_templates import (
    CheckInTemplateAssignmentCreate,
    CheckInTemplateAssignmentResponse,
    CheckInTemplateCreate,
    CheckInTemplateListResponse,
    CheckInTemplateResponse,
    CheckInTemplateResponseHistory,
    CheckInTemplateStateUpdate,
    CheckInTemplateVersionCreate,
    CheckInTemplateVersionResponse,
)
from fitminiapp_api.schemas.coach_attention import CoachAttentionResponse
from fitminiapp_api.schemas.coach_capacity import CoachCapacityResponse
from fitminiapp_api.schemas.coach_crm import (
    CoachAgendaResponse,
    CoachClientLabelsResponse,
    CoachClientLabelsUpdate,
    CoachClientOperationalStatusUpdate,
    CoachClientOperationsResponse,
    CoachOperationsTodayResponse,
    CoachPackageCreate,
    CoachPackageResponse,
    CoachPackageStateUpdate,
    CoachPaymentCreate,
    CoachPaymentResponse,
    CoachPaymentUpdate,
    CoachSessionCreate,
    CoachSessionResponse,
    CoachSessionUpdate,
    CoachTaskCreate,
    CoachTaskResponse,
    CoachTaskStateUpdate,
)
from fitminiapp_api.schemas.coach_groups import GroupInput, GroupUpdate, GroupView
from fitminiapp_api.schemas.coach_inbox import CoachInboxResponse
from fitminiapp_api.schemas.coach_program_rollout import (
    CoachProgramRolloutApplyRequest,
    CoachProgramRolloutApplyResponse,
    CoachProgramRolloutPreviewRequest,
    CoachProgramRolloutPreviewResponse,
)
from fitminiapp_api.schemas.coach_review_workspace import CoachReviewWorkspaceResponse
from fitminiapp_api.schemas.coach_reviews import (
    AssignmentTarget,
    CoachAccess,
    CoachCheckInEvents,
    CoachCheckInReviewItem,
    CoachCheckInReviewListResponse,
    CoachCheckInReviewRequest,
    PreviousAssignment,
    VerifyAssignment,
)
from fitminiapp_api.schemas.coach_workflow_automation import (
    CoachWorkflowAutomationResponse,
)
from fitminiapp_api.schemas.coach_workflow_templates import (
    CommunicationDraftCreate,
    CommunicationDraftResponse,
    CommunicationDraftUpdate,
    CommunicationTemplateCreate,
    CommunicationTemplateListResponse,
    CommunicationTemplateResponse,
    CommunicationTemplateVersionCreate,
    CommunicationTemplateVersionResponse,
    OnboardingTemplateAssignmentCreate,
    OnboardingTemplateCreate,
    OnboardingTemplateListResponse,
    OnboardingTemplateResponse,
    OnboardingTemplateVersionCreate,
    OnboardingTemplateVersionResponse,
    WorkflowAssignmentResponse,
)
from fitminiapp_api.schemas.feedback import (
    WorkoutCommentCreate,
    WorkoutCommentResponse,
    WorkoutCommentUpdate,
)
from fitminiapp_api.schemas.invite import CoachInviteLinkResponse
from fitminiapp_api.schemas.program import (
    AssignTemplateToClientRequest,
    ClientResponse,
    CoachAssignedProgramResponse,
    CoachProgramExerciseAssignmentResponse,
    CoachProgramExerciseCreate,
    ProgramAssignmentResponse,
)
from fitminiapp_api.schemas.progress import (
    NutritionReportPeriod,
    NutritionReportResponse,
    ProgressPeriodDays,
    ProgressReportDownloadLinkResponse,
    ProgressReportResponse,
    ProgressSummaryResponse,
    TrainerClientProgressListResponse,
)
from fitminiapp_api.schemas.report_handoff import ReportHandoffResponse
from fitminiapp_api.schemas.user import UserProfileUpdate
from fitminiapp_api.schemas.workout import (
    BodyMeasurementDefinitionResponse,
    BodyMeasurementResponse,
    BodyMeasurementSave,
    TrainingAnalyticsResponse,
    WorkoutProgressResponse,
    WorkoutRescheduleRequest,
    WorkoutScheduleItem,
    WorkoutTimelineItem,
)
from fitminiapp_api.services import coach_groups
from fitminiapp_api.services.analytics import (
    build_training_analytics_for_range,
    build_user_progress,
    build_workout_timeline,
)
from fitminiapp_api.services.assignment_outcome import assignment_targets, previous_assignment
from fitminiapp_api.services.audit import record_audit_event
from fitminiapp_api.services.check_in_templates import (
    CheckInTemplateError,
    assign_template,
    create_template,
    create_template_version,
    list_response_history,
    list_templates,
    set_template_active,
)
from fitminiapp_api.services.coach_attention import build_coach_attention
from fitminiapp_api.services.coach_capacity import build_coach_capacity_snapshot
from fitminiapp_api.services.coach_clients import (
    create_coach_invite_link,
    get_client_managed_by_coach,
    get_client_with_nutrition_access,
    remove_client_for_coach,
    revoke_coach_invite,
    update_client_labels,
)
from fitminiapp_api.services.coach_crm import (
    CoachCrmError,
    client_operations,
    create_package,
    create_payment,
    create_sessions,
    create_task,
    list_packages,
    list_payments,
    list_sessions,
    list_tasks,
    operations_today,
    read_operation,
    update_client_operational_status,
    update_package_state,
    update_payment,
    update_session,
    update_task_state,
)
from fitminiapp_api.services.coach_inbox import build_coach_inbox
from fitminiapp_api.services.coach_practice import check_assignment_groups
from fitminiapp_api.services.coach_program_rollout import (
    CoachProgramRolloutError,
    apply_coach_program_rollout,
    assignment_receipt,
    preview_coach_program_rollout,
)
from fitminiapp_api.services.coach_review_workspace import build_coach_review_workspace
from fitminiapp_api.services.coach_reviews import (
    CoachReviewError,
    check_in_events,
    list_coach_check_in_reviews,
    pending_by_client,
    review_coach_check_in,
)
from fitminiapp_api.services.coach_workflow_automation import evaluate_coach_workflow
from fitminiapp_api.services.coach_workflow_templates import (
    CoachWorkflowTemplateError,
    assign_onboarding_template,
    confirm_communication_draft,
    create_communication_draft,
    create_communication_template,
    create_communication_template_version,
    create_onboarding_template,
    create_onboarding_template_version,
    get_communication_draft,
    list_communication_templates,
    list_onboarding_templates,
    set_communication_template_active,
    update_communication_draft,
)
from fitminiapp_api.services.exercise_catalog import _effective_exercise_id, list_exercises
from fitminiapp_api.services.measurements import (
    MeasurementError,
    MeasurementNotFoundError,
    delete_measurement,
    list_custom_measurement_definitions,
    list_measurements,
    save_measurement,
    serialize_custom_measurement_definition,
    serialize_measurement,
)
from fitminiapp_api.services.notifications import cancel_workout_reminder, queue_notification
from fitminiapp_api.services.nutrition import NutritionError
from fitminiapp_api.services.nutrition_reports import (
    NutritionReportError,
    build_nutrition_report,
    nutrition_report_csv,
)
from fitminiapp_api.services.period_bounds import (
    PeriodBoundsError,
    resolve_progress_bounds,
    resolve_report_bounds,
)
from fitminiapp_api.services.profile import ProfileError, update_profile
from fitminiapp_api.services.program_common import ProgramError, assignment_error_status
from fitminiapp_api.services.program_versioning import upsert_future_program_exercise
from fitminiapp_api.services.programs import (
    assign_template_to_user,
    get_template_for_user,
    list_clients,
    list_coach_assigned_programs,
)
from fitminiapp_api.services.progress import (
    build_progress_summary_for_range,
    build_trainer_client_summaries,
)
from fitminiapp_api.services.progress_report_downloads import create_progress_report_download_token
from fitminiapp_api.services.progress_reports import build_progress_report
from fitminiapp_api.services.report_handoffs import (
    ReportHandoffError,
    list_trainer_report_handoffs,
)
from fitminiapp_api.services.weekly_check_ins import list_weekly_check_ins
from fitminiapp_api.services.weekly_work import WeeklyWork
from fitminiapp_api.services.workout_comments import (
    WorkoutCommentError,
    create_workout_comment,
    edit_workout_comment,
    list_trainer_workout_comments,
    serialize_workout_comment,
)

router = APIRouter()

WorkoutCommentIdempotencyKey = Annotated[
    str | None,
    Header(alias="Idempotency-Key", min_length=8, max_length=128),
]
CoachCrmIdempotencyKey = Annotated[
    str | None,
    Header(alias="Idempotency-Key", min_length=8, max_length=128),
]
CheckInTemplateIdempotencyKey = Annotated[
    str | None,
    Header(alias="Idempotency-Key", min_length=8, max_length=128),
]
CoachProgramRolloutIdempotencyKey = Annotated[
    str | None,
    Header(alias="Idempotency-Key", min_length=8, max_length=128),
]
CoachWorkflowIdempotencyKey = Annotated[
    str | None,
    Header(alias="Idempotency-Key", min_length=8, max_length=128),
]


def _crm_error(exc: CoachCrmError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


def _comment_error(exc: WorkoutCommentError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


def _review_error(exc: CoachReviewError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


def _check_in_template_error(exc: CheckInTemplateError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


def _workflow_template_error(exc: CoachWorkflowTemplateError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


@router.get(
    "/clients/{client_id}/workouts/{workout_id}/comments",
    response_model=list[WorkoutCommentResponse],
)
def get_client_workout_comments(
    client_id: int,
    workout_id: int,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    try:
        comments = list_trainer_workout_comments(
            db, current_user, client_id=client_id, workout_id=workout_id
        )
    except WorkoutCommentError as exc:
        raise _comment_error(exc) from exc
    return [serialize_workout_comment(comment) for comment in comments]


@router.post(
    "/clients/{client_id}/workouts/{workout_id}/comments",
    response_model=WorkoutCommentResponse,
    status_code=status.HTTP_201_CREATED,
)
def add_client_workout_comment(
    client_id: int,
    workout_id: int,
    payload: WorkoutCommentCreate,
    idempotency_key: WorkoutCommentIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    try:
        comment = create_workout_comment(
            db,
            current_user,
            client_id=client_id,
            workout_id=workout_id,
            workout_exercise_id=payload.workout_exercise_id,
            body=payload.body,
            idempotency_key=idempotency_key,
        )
    except WorkoutCommentError as exc:
        raise _comment_error(exc) from exc
    return serialize_workout_comment(comment)


@router.patch(
    "/clients/{client_id}/workouts/{workout_id}/comments/{comment_id}",
    response_model=WorkoutCommentResponse,
)
def update_client_workout_comment(
    client_id: int,
    workout_id: int,
    comment_id: int,
    payload: WorkoutCommentUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    try:
        comment = edit_workout_comment(
            db,
            current_user,
            client_id=client_id,
            workout_id=workout_id,
            comment_id=comment_id,
            body=payload.body,
        )
    except WorkoutCommentError as exc:
        raise _comment_error(exc) from exc
    return serialize_workout_comment(comment)


def _managed_client(db: Session, coach: User, client_id: int) -> User:
    try:
        return get_client_managed_by_coach(db, coach, client_id)
    except ProgramError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _nutrition_client(db: Session, coach: User, client_id: int) -> User:
    try:
        return get_client_with_nutrition_access(db, coach, client_id)
    except ProgramError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _client_list_entry(db: Session, coach: User, client_id: int) -> dict:
    return next(
        row
        for row in list_clients(db, coach, include_preferences_context=True)
        if row["id"] == client_id
    )


@router.get("/clients", response_model=list[ClientResponse])
def coach_clients(
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    return list_clients(db, current_user)


@router.get("/attention", response_model=CoachAttentionResponse)
def coach_attention(
    limit: int = Query(default=50, ge=1, le=100),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachAttentionResponse:
    return CoachAttentionResponse.model_validate(
        {
            **build_coach_attention(db, current_user, limit=limit),
            "pending_by_client": pending_by_client(db, current_user),
        }
    )


@router.get("/inbox", response_model=CoachInboxResponse)
def coach_inbox(
    limit: int = Query(default=50, ge=1, le=100),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachInboxResponse:
    return CoachInboxResponse.model_validate(build_coach_inbox(db, current_user, limit=limit))


@router.get(
    "/workflow-automation/preview",
    response_model=CoachWorkflowAutomationResponse,
)
def coach_workflow_automation_preview(
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachWorkflowAutomationResponse:
    return CoachWorkflowAutomationResponse.model_validate(
        evaluate_coach_workflow(db, current_user, apply=False)
    )


@router.post(
    "/workflow-automation/evaluate",
    response_model=CoachWorkflowAutomationResponse,
)
def coach_workflow_automation_evaluate(
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachWorkflowAutomationResponse:
    return CoachWorkflowAutomationResponse.model_validate(
        evaluate_coach_workflow(db, current_user, apply=True)
    )


@router.post(
    "/program-rollouts/preview",
    response_model=CoachProgramRolloutPreviewResponse,
)
def coach_program_rollout_preview(
    payload: CoachProgramRolloutPreviewRequest,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachProgramRolloutPreviewResponse:
    try:
        return CoachProgramRolloutPreviewResponse.model_validate(
            preview_coach_program_rollout(db, current_user, payload)
        )
    except CoachProgramRolloutError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post(
    "/program-rollouts/apply",
    response_model=CoachProgramRolloutApplyResponse,
)
def coach_program_rollout_apply(
    payload: CoachProgramRolloutApplyRequest,
    idempotency_key: CoachProgramRolloutIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachProgramRolloutApplyResponse:
    try:
        return CoachProgramRolloutApplyResponse.model_validate(
            apply_coach_program_rollout(
                db,
                current_user,
                payload,
                header_idempotency_key=idempotency_key,
            )
        )
    except CoachProgramRolloutError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.get("/capacity", response_model=CoachCapacityResponse)
def coach_capacity(
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachCapacityResponse:
    return CoachCapacityResponse.model_validate(build_coach_capacity_snapshot(db, current_user))


@router.get(
    "/check-ins/review",
    response_model=CoachCheckInReviewListResponse,
)
def coach_check_in_reviews(
    review_status: str | None = Query(default=None, alias="status", pattern="^(pending|reviewed)$"),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10_000),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachCheckInReviewListResponse:
    return CoachCheckInReviewListResponse.model_validate(
        list_coach_check_in_reviews(
            db,
            current_user,
            status=review_status,
            limit=limit,
            offset=offset,
        )
    )


@router.get(
    "/clients/{client_id}/review-workspace",
    response_model=CoachReviewWorkspaceResponse,
)
def coach_client_review_workspace(
    client_id: int,
    check_in_id: int | None = Query(default=None, gt=0, le=2_147_483_647),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachReviewWorkspaceResponse:
    client = _managed_client(db, current_user, client_id)
    try:
        return build_coach_review_workspace(db, current_user, client, check_in_id=check_in_id)
    except CoachReviewError as exc:
        raise _review_error(exc) from exc


@router.post(
    "/check-ins/{check_in_id}/review",
    response_model=CoachCheckInReviewItem,
)
def review_coach_check_in_route(
    check_in_id: int,
    payload: CoachCheckInReviewRequest,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachCheckInReviewItem:
    try:
        return review_coach_check_in(db, current_user, check_in_id, payload)
    except CoachReviewError as exc:
        raise _review_error(exc) from exc


@router.get("/check-ins/{check_in_id}/assignment-targets")
def list_assignment_targets(
    check_in_id: int,
    client_id: int = Query(gt=0, le=2147483647),
    relationship_id: int = Query(gt=0, le=2147483647),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> list[AssignmentTarget]:
    try:
        return assignment_targets(db, current_user, client_id, check_in_id, relationship_id)
    except CoachReviewError as exc:
        raise _review_error(exc) from exc


@router.get("/check-ins/{check_in_id}/previous-assignment")
def read_previous_assignment(
    check_in_id: int,
    client_id: int = Query(gt=0, le=2147483647),
    relationship_id: int = Query(gt=0, le=2147483647),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> PreviousAssignment | None:
    try:
        return previous_assignment(db, current_user, client_id, check_in_id, relationship_id)
    except CoachReviewError as exc:
        raise _review_error(exc) from exc


@router.post("/check-ins/{check_in_id}/previous-assignment/verify")
def verify_previous_assignment(
    check_in_id: int,
    payload: VerifyAssignment,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> PreviousAssignment | None:
    try:
        return previous_assignment(
            db, current_user, payload.client_id, check_in_id, payload.relationship_id, payload
        )
    except CoachReviewError as exc:
        raise _review_error(exc) from exc


@router.get("/check-in-templates", response_model=CheckInTemplateListResponse)
def coach_check_in_templates(
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CheckInTemplateListResponse:
    return CheckInTemplateListResponse.model_validate(list_templates(db, current_user))


@router.post(
    "/check-in-templates",
    response_model=CheckInTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_coach_check_in_template(
    payload: CheckInTemplateCreate,
    idempotency_key: CheckInTemplateIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CheckInTemplateResponse:
    try:
        return CheckInTemplateResponse.model_validate(
            create_template(db, current_user, payload, idempotency_key)
        )
    except CheckInTemplateError as exc:
        raise _check_in_template_error(exc) from exc


@router.post(
    "/check-in-templates/{template_id}/versions",
    response_model=CheckInTemplateVersionResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_coach_check_in_template_version(
    template_id: int,
    payload: CheckInTemplateVersionCreate,
    idempotency_key: CheckInTemplateIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CheckInTemplateVersionResponse:
    try:
        return CheckInTemplateVersionResponse.model_validate(
            create_template_version(db, current_user, template_id, payload, idempotency_key)
        )
    except CheckInTemplateError as exc:
        raise _check_in_template_error(exc) from exc


@router.patch(
    "/check-in-templates/{template_id}",
    response_model=CheckInTemplateResponse,
)
def update_coach_check_in_template_state(
    template_id: int,
    payload: CheckInTemplateStateUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CheckInTemplateResponse:
    try:
        return CheckInTemplateResponse.model_validate(
            set_template_active(db, current_user, template_id, payload.is_active)
        )
    except CheckInTemplateError as exc:
        raise _check_in_template_error(exc) from exc


@router.post(
    "/check-in-templates/{template_id}/assignments",
    response_model=CheckInTemplateAssignmentResponse,
    status_code=status.HTTP_201_CREATED,
)
def assign_coach_check_in_template(
    template_id: int,
    payload: CheckInTemplateAssignmentCreate,
    idempotency_key: CheckInTemplateIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CheckInTemplateAssignmentResponse:
    try:
        return CheckInTemplateAssignmentResponse.model_validate(
            assign_template(db, current_user, template_id, payload, idempotency_key)
        )
    except CheckInTemplateError as exc:
        raise _check_in_template_error(exc) from exc


@router.get(
    "/check-in-templates/{template_id}/responses",
    response_model=CheckInTemplateResponseHistory,
)
def coach_check_in_template_responses(
    template_id: int,
    client_id: int | None = Query(default=None, gt=0),
    limit: int = Query(default=50, ge=1, le=100),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CheckInTemplateResponseHistory:
    try:
        return CheckInTemplateResponseHistory.model_validate(
            list_response_history(
                db,
                current_user,
                template_id,
                client_id,
                limit=limit,
            )
        )
    except CheckInTemplateError as exc:
        raise _check_in_template_error(exc) from exc


@router.get(
    "/workflow-templates/onboarding",
    response_model=OnboardingTemplateListResponse,
)
def coach_onboarding_templates(
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> OnboardingTemplateListResponse:
    return OnboardingTemplateListResponse.model_validate(
        list_onboarding_templates(db, current_user)
    )


@router.post(
    "/workflow-templates/onboarding",
    response_model=OnboardingTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_coach_onboarding_template(
    payload: OnboardingTemplateCreate,
    idempotency_key: CoachWorkflowIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> OnboardingTemplateResponse:
    try:
        return OnboardingTemplateResponse.model_validate(
            create_onboarding_template(db, current_user, payload, idempotency_key)
        )
    except CoachWorkflowTemplateError as exc:
        raise _workflow_template_error(exc) from exc


@router.post(
    "/workflow-templates/onboarding/{template_id}/versions",
    response_model=OnboardingTemplateVersionResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_coach_onboarding_template_version(
    template_id: int,
    payload: OnboardingTemplateVersionCreate,
    idempotency_key: CoachWorkflowIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> OnboardingTemplateVersionResponse:
    try:
        return OnboardingTemplateVersionResponse.model_validate(
            create_onboarding_template_version(
                db,
                current_user,
                template_id,
                payload,
                idempotency_key,
            )
        )
    except CoachWorkflowTemplateError as exc:
        raise _workflow_template_error(exc) from exc


@router.post(
    "/workflow-templates/onboarding/{template_id}/assignments",
    response_model=WorkflowAssignmentResponse,
    status_code=status.HTTP_201_CREATED,
)
def assign_coach_onboarding_template(
    template_id: int,
    payload: OnboardingTemplateAssignmentCreate,
    idempotency_key: CoachWorkflowIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> WorkflowAssignmentResponse:
    try:
        return WorkflowAssignmentResponse.model_validate(
            assign_onboarding_template(
                db,
                current_user,
                template_id,
                payload.client_id,
                payload.version,
                idempotency_key,
            )
        )
    except CoachWorkflowTemplateError as exc:
        raise _workflow_template_error(exc) from exc


@router.get(
    "/workflow-templates/communication",
    response_model=CommunicationTemplateListResponse,
)
def coach_communication_templates(
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CommunicationTemplateListResponse:
    return CommunicationTemplateListResponse.model_validate(
        list_communication_templates(db, current_user)
    )


@router.post(
    "/workflow-templates/communication",
    response_model=CommunicationTemplateResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_coach_communication_template(
    payload: CommunicationTemplateCreate,
    idempotency_key: CoachWorkflowIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CommunicationTemplateResponse:
    try:
        return CommunicationTemplateResponse.model_validate(
            create_communication_template(db, current_user, payload, idempotency_key)
        )
    except CoachWorkflowTemplateError as exc:
        raise _workflow_template_error(exc) from exc


@router.put("/workflow-templates/communication/{template_id}/active", status_code=204)
def change_coach_communication_template_activity(
    template_id: int,
    active: bool,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> Response:
    try:
        set_communication_template_active(db, current_user, template_id, active)
    except CoachWorkflowTemplateError as exc:
        raise _workflow_template_error(exc) from exc
    return Response(status_code=204)


@router.post(
    "/workflow-templates/communication/{template_id}/versions",
    response_model=CommunicationTemplateVersionResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_coach_communication_template_version(
    template_id: int,
    payload: CommunicationTemplateVersionCreate,
    idempotency_key: CoachWorkflowIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CommunicationTemplateVersionResponse:
    try:
        return CommunicationTemplateVersionResponse.model_validate(
            create_communication_template_version(
                db,
                current_user,
                template_id,
                payload,
                idempotency_key,
            )
        )
    except CoachWorkflowTemplateError as exc:
        raise _workflow_template_error(exc) from exc


@router.post(
    "/workflow-templates/communication/{template_id}/drafts",
    response_model=CommunicationDraftResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_coach_communication_draft(
    template_id: int,
    payload: CommunicationDraftCreate,
    idempotency_key: CoachWorkflowIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CommunicationDraftResponse:
    try:
        return CommunicationDraftResponse.model_validate(
            create_communication_draft(
                db,
                current_user,
                template_id,
                payload,
                idempotency_key,
            )
        )
    except CoachWorkflowTemplateError as exc:
        raise _workflow_template_error(exc) from exc


@router.patch(
    "/communication-drafts/{draft_id}",
    response_model=CommunicationDraftResponse,
)
def update_coach_communication_draft(
    draft_id: int,
    payload: CommunicationDraftUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CommunicationDraftResponse:
    try:
        return CommunicationDraftResponse.model_validate(
            update_communication_draft(db, current_user, draft_id, payload)
        )
    except CoachWorkflowTemplateError as exc:
        raise _workflow_template_error(exc) from exc


@router.get(
    "/communication-drafts/{draft_id}",
    response_model=CommunicationDraftResponse,
)
def get_coach_communication_draft(
    draft_id: int,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CommunicationDraftResponse:
    try:
        return CommunicationDraftResponse.model_validate(
            get_communication_draft(db, current_user, draft_id)
        )
    except CoachWorkflowTemplateError as exc:
        raise _workflow_template_error(exc) from exc


@router.post(
    "/communication-drafts/{draft_id}/confirm",
    response_model=CommunicationDraftResponse,
)
def confirm_coach_communication_draft(
    draft_id: int,
    idempotency_key: CoachWorkflowIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CommunicationDraftResponse:
    try:
        return CommunicationDraftResponse.model_validate(
            confirm_communication_draft(db, current_user, draft_id, idempotency_key)
        )
    except CoachWorkflowTemplateError as exc:
        raise _workflow_template_error(exc) from exc


@router.get("/operations/today", response_model=CoachOperationsTodayResponse)
def coach_operations_today(
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    try:
        return operations_today(db, current_user)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.get("/clients/{client_id}/operations/{kind}/{operation_id}")
def coach_operation(
    client_id: Annotated[int, Path(gt=0, le=2147483647)],
    kind: Literal["task", "session", "package", "payment"],
    operation_id: Annotated[int, Path(gt=0, le=2147483647)],
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachTaskResponse | CoachSessionResponse | CoachPackageResponse | CoachPaymentResponse:
    try:
        return read_operation(db, current_user, client_id, kind, operation_id)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.get("/agenda", response_model=CoachAgendaResponse)
def coach_agenda(
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachAgendaResponse:
    resolved_from = date_from or today_in_timezone(get_user_timezone_name(current_user))
    resolved_to = date_to or (resolved_from + timedelta(days=6))
    try:
        return CoachAgendaResponse(
            date_from=resolved_from,
            date_to=resolved_to,
            timezone=get_user_timezone_name(current_user),
            items=list_sessions(db, current_user, date_from=resolved_from, date_to=resolved_to),
        )
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.post(
    "/sessions", response_model=list[CoachSessionResponse], status_code=status.HTTP_201_CREATED
)
def create_coach_sessions(
    payload: CoachSessionCreate,
    idempotency_key: CoachCrmIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> list[CoachSessionResponse]:
    try:
        return create_sessions(db, current_user, payload, idempotency_key=idempotency_key)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.patch("/sessions/{session_id}", response_model=CoachSessionResponse)
def update_coach_session(
    session_id: int,
    payload: CoachSessionUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachSessionResponse:
    try:
        return update_session(db, current_user, session_id, payload)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.get("/clients/{client_id}/operations", response_model=CoachClientOperationsResponse)
def coach_client_operations(
    client_id: int,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    try:
        return client_operations(db, current_user, client_id)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.patch("/clients/{client_id}/operational-status")
def update_coach_client_operational_status(
    client_id: int,
    payload: CoachClientOperationalStatusUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> dict[str, str]:
    try:
        update_client_operational_status(db, current_user, client_id, payload.operational_status)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc
    return {"operational_status": payload.operational_status}


@router.patch(
    "/clients/{client_id}/labels",
    response_model=CoachClientLabelsResponse,
)
def update_coach_client_labels(
    client_id: int,
    payload: CoachClientLabelsUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachClientLabelsResponse:
    try:
        labels = update_client_labels(db, current_user, client_id, payload.labels)
    except ProgramError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return CoachClientLabelsResponse(client_id=client_id, labels=labels)


@router.get("/packages", response_model=list[CoachPackageResponse])
def coach_packages(
    client_id: int | None = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> list[CoachPackageResponse]:
    try:
        return list_packages(db, current_user, client_id)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.post("/packages", response_model=CoachPackageResponse, status_code=status.HTTP_201_CREATED)
def create_coach_package(
    payload: CoachPackageCreate,
    idempotency_key: CoachCrmIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachPackageResponse:
    try:
        return create_package(db, current_user, payload, idempotency_key=idempotency_key)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.patch("/packages/{package_id}/state", response_model=CoachPackageResponse)
def update_coach_package_state(
    package_id: int,
    payload: CoachPackageStateUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachPackageResponse:
    try:
        return update_package_state(db, current_user, package_id, payload.state)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.get("/payments", response_model=list[CoachPaymentResponse])
def coach_payments(
    client_id: int | None = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> list[CoachPaymentResponse]:
    try:
        return list_payments(db, current_user, client_id)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.post("/payments", response_model=CoachPaymentResponse, status_code=status.HTTP_201_CREATED)
def create_coach_payment(
    payload: CoachPaymentCreate,
    idempotency_key: CoachCrmIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachPaymentResponse:
    try:
        return create_payment(db, current_user, payload, idempotency_key=idempotency_key)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.patch("/payments/{payment_id}", response_model=CoachPaymentResponse)
def update_coach_payment(
    payment_id: int,
    payload: CoachPaymentUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachPaymentResponse:
    try:
        return update_payment(db, current_user, payment_id, payload)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.get("/tasks", response_model=list[CoachTaskResponse])
def coach_tasks(
    client_id: int | None = None,
    state: str | None = Query(default=None, pattern="^(open|completed)$"),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> list[CoachTaskResponse]:
    try:
        return list_tasks(db, current_user, client_id=client_id, state=state)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.post("/tasks", response_model=CoachTaskResponse, status_code=status.HTTP_201_CREATED)
def create_coach_task(
    payload: CoachTaskCreate,
    idempotency_key: CoachCrmIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachTaskResponse:
    try:
        return create_task(db, current_user, payload, idempotency_key=idempotency_key)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.patch("/tasks/{task_id}/state", response_model=CoachTaskResponse)
def update_coach_task_state(
    task_id: int,
    payload: CoachTaskStateUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachTaskResponse:
    try:
        return update_task_state(db, current_user, task_id, payload.state)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.get(
    "/assigned-programs",
    response_model=list[CoachAssignedProgramResponse],
)
def coach_assigned_programs(
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    return list_coach_assigned_programs(db, current_user)


@router.get(
    "/clients/{client_id}/analytics",
    response_model=WorkoutProgressResponse,
)
def coach_client_analytics(
    client_id: int,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    return build_user_progress(db, client)


@router.get(
    "/clients/{client_id}/access",
    response_model=CoachAccess,
    responses={204: {"description": "Relationship active"}},
)
def coach_client_access(
    client_id: int,
    response: Response,
    x_coach_access_details: bool = Header(default=False),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> CoachAccess | Response:
    # Preserve the bodyless probe for old clients.
    link = (
        db.query(CoachClient.id, CoachClient.nutrition_access)
        .join(User, User.id == CoachClient.client_user_id)
        .filter(
            CoachClient.coach_user_id == current_user.id,
            CoachClient.client_user_id == client_id,
            CoachClient.status == "active",
            User.is_active.is_(True),
        )
        .one_or_none()
    )
    if not link:
        raise HTTPException(status_code=404, detail="Связь недоступна")
    if not x_coach_access_details:
        return Response(status_code=204, headers={"Cache-Control": "no-store"})
    response.headers["Cache-Control"] = "no-store"
    return CoachAccess(relationship_id=link.id, nutrition=link.nutrition_access is not False)


@router.get("/clients/{client_id}/weekly-work", response_model=WeeklyWork)
def coach_client_weekly_work(
    client_id: int,
    response: Response,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    bounds = resolve_report_bounds(client, NutritionReportPeriod.CURRENT_WEEK)
    response.headers["Cache-Control"] = "no-store"
    summary = build_progress_summary_for_range(
        db,
        client,
        bounds.start,
        bounds.end,
        nutrition_visible=False,
        include_weekly_work=True,
    )
    return summary["weekly_work"]


@router.get(
    "/clients/{client_id}/summary",
    response_model=ProgressSummaryResponse,
)
def coach_client_progress_summary(
    client_id: int,
    period_days: ProgressPeriodDays | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    try:
        try:
            get_client_with_nutrition_access(db, current_user, client_id)
            nutrition_visible = True
        except ProgramError:
            nutrition_visible = False
        bounds = resolve_progress_bounds(
            client,
            period_days,
            date_from=date_from,
            date_to=date_to,
        )
        return build_progress_summary_for_range(
            db, client, bounds.start, bounds.end, nutrition_visible=nutrition_visible
        )
    except PeriodBoundsError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))


def _client_nutrition_report_or_422(
    db: Session,
    client: User,
    period: NutritionReportPeriod,
    date_from: date | None,
    date_to: date | None,
) -> dict:
    try:
        return build_nutrition_report(
            db,
            client,
            period,
            date_from=date_from,
            date_to=date_to,
        )
    except NutritionReportError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))


@router.get(
    "/clients/{client_id}/nutrition-report",
    response_model=NutritionReportResponse,
)
def coach_client_nutrition_report(
    client_id: int,
    period: NutritionReportPeriod = NutritionReportPeriod.DAYS_30,
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _nutrition_client(db, current_user, client_id)
    return _client_nutrition_report_or_422(db, client, period, date_from, date_to)


@router.get(
    "/clients/{client_id}/progress-report",
    response_model=ProgressReportResponse,
)
def coach_client_progress_report(
    client_id: int,
    period: NutritionReportPeriod = NutritionReportPeriod.DAYS_30,
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _nutrition_client(db, current_user, client_id)
    try:
        return build_progress_report(
            db,
            client,
            period,
            date_from=date_from,
            date_to=date_to,
            subject_role="client",
        )
    except NutritionReportError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))


@router.get(
    "/clients/{client_id}/report-handoffs",
    response_model=list[ReportHandoffResponse],
)
def coach_client_report_handoffs(
    client_id: int,
    limit: int = Query(default=5, ge=1, le=20),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> list[ReportHandoffResponse]:
    try:
        return list_trainer_report_handoffs(db, current_user, client_id, limit=limit)
    except ReportHandoffError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.post(
    "/clients/{client_id}/progress-report/download-link",
    response_model=ProgressReportDownloadLinkResponse,
)
def coach_client_progress_report_download_link(
    client_id: int,
    include_trainer: bool = False,
    period: NutritionReportPeriod = NutritionReportPeriod.DAYS_30,
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> ProgressReportDownloadLinkResponse:
    client = _nutrition_client(db, current_user, client_id)
    try:
        report = build_progress_report(
            db,
            client,
            period,
            date_from=date_from,
            date_to=date_to,
            subject_role="client",
        )
    except NutritionReportError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))
    token, expires_at = create_progress_report_download_token(
        include_trainer=include_trainer,
        actor_user_id=current_user.id,
        subject_user_id=client.id,
        subject_role="client",
        period=NutritionReportPeriod.CUSTOM,
        date_from=date.fromisoformat(report["period_start"]),
        date_to=date.fromisoformat(report["period_end"]),
    )
    filename = f"progress-report-{report['period_start']}_{report['period_end']}.pdf"
    return ProgressReportDownloadLinkResponse(
        url=f"{settings.frontend_base_url.rstrip('/')}/api/v1/workouts/progress/report/file/{token}",
        filename=filename,
        expires_at=expires_at,
    )


@router.get("/clients/{client_id}/nutrition-report.csv")
def coach_client_nutrition_report_export(
    client_id: int,
    period: NutritionReportPeriod = NutritionReportPeriod.DAYS_30,
    date_from: date | None = None,
    date_to: date | None = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _nutrition_client(db, current_user, client_id)
    report = _client_nutrition_report_or_422(db, client, period, date_from, date_to)
    filename = f"nutrition-report-{report['period_start']}-{report['period_end']}.csv"
    return Response(
        content="\ufeff" + nutrition_report_csv(report),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get(
    "/clients/{client_id}/weekly-check-ins",
    response_model=WeeklyCheckInHistoryResponse,
    response_model_exclude={"items": {"__all__": {"summary": {"weekly_facts"}}}},
)
def coach_client_weekly_check_ins(
    client_id: int,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10_000),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _nutrition_client(db, current_user, client_id)
    return list_weekly_check_ins(db, client, limit=limit, offset=offset)


@router.get("/clients/{client_id}/weekly-check-ins/events", response_model=CoachCheckInEvents)
def coach_client_check_in_events(
    client_id: int,
    response: Response,
    limit: int = Query(default=12, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10_000),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _nutrition_client(db, current_user, client_id)
    response.headers["Cache-Control"] = "no-store, private"
    return check_in_events(db, current_user, client, limit, offset)


@router.get(
    "/clients/{client_id}/training-analytics",
    response_model=TrainingAnalyticsResponse,
)
def coach_client_training_analytics(
    client_id: int,
    period_days: ProgressPeriodDays | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    exercise_history_limit: int = Query(default=20, ge=1, le=100),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    try:
        bounds = resolve_progress_bounds(
            client,
            period_days,
            date_from=date_from,
            date_to=date_to,
        )
        return build_training_analytics_for_range(
            db,
            client,
            bounds.start,
            bounds.end,
            exercise_history_limit=exercise_history_limit,
        )
    except PeriodBoundsError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))


@router.get(
    "/client-summaries",
    response_model=TrainerClientProgressListResponse,
)
def coach_client_progress_summaries(
    period_days: ProgressPeriodDays | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0, le=10_000),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    try:
        return build_trainer_client_summaries(
            db,
            current_user,
            period_days,
            limit=limit,
            offset=offset,
            date_from=date_from,
            date_to=date_to,
        )
    except PeriodBoundsError as exc:
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))


@router.get(
    "/clients/{client_id}/workouts",
    response_model=list[WorkoutTimelineItem],
)
def coach_client_workout_timeline(
    client_id: int,
    limit: int = Query(default=30, ge=1, le=100),
    workout_id: int | None = Query(default=None, gt=0, le=2_147_483_647),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    return build_workout_timeline(db, client, limit=limit, workout_id=workout_id)


@router.patch(
    "/clients/{client_id}/workouts/{workout_id}/schedule",
    response_model=WorkoutScheduleItem,
)
def coach_reschedule_client_workout(
    client_id: int,
    workout_id: int,
    payload: WorkoutRescheduleRequest,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    managed_client = _managed_client(db, current_user, client_id)
    workout = (
        db.query(UserWorkout)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            UserWorkout.id == workout_id,
            UserProgram.user_id == managed_client.id,
            UserProgram.is_active.is_(True),
        )
        .with_for_update()
        .first()
    )
    if workout is None:
        raise HTTPException(status_code=404, detail="Тренировка клиента не найдена")
    if workout.status != "planned":
        raise HTTPException(
            status_code=409,
            detail="Перенести можно только запланированную тренировку",
        )

    now = now_for_user_naive(managed_client)
    if payload.scheduled_date < now.date() or (
        payload.scheduled_date == now.date()
        and payload.scheduled_time is not None
        and payload.scheduled_time < now.time()
    ):
        raise HTTPException(status_code=422, detail="Нельзя назначить дату и время в прошлом")

    collision = (
        db.query(UserWorkout.id)
        .join(UserProgram, UserProgram.id == UserWorkout.user_program_id)
        .filter(
            UserProgram.user_id == managed_client.id,
            UserProgram.is_active.is_(True),
            UserWorkout.id != workout.id,
            UserWorkout.scheduled_date == payload.scheduled_date,
            UserWorkout.status.notin_({"completed", "skipped", "cancelled"}),
        )
        .first()
    )
    if collision is not None:
        raise HTTPException(status_code=409, detail="На эту дату уже назначена тренировка")

    workout.scheduled_date = payload.scheduled_date
    workout.scheduled_time = payload.scheduled_time
    cancel_workout_reminder(db, workout.id)
    time_text = f" в {payload.scheduled_time.strftime('%H:%M')}" if payload.scheduled_time else ""
    queue_notification(
        db,
        managed_client,
        category="workout_change",
        title="Тренер изменил тренировку",
        body=(
            f"Тренер перенёс тренировку «{workout.title}» на "
            f"{payload.scheduled_date:%d.%m.%Y}{time_text}."
        ),
        action_url="/app?section=progress",
    )
    db.commit()
    return {
        "id": workout.id,
        "scheduled_date": workout.scheduled_date,
        "scheduled_time": workout.scheduled_time,
        "title": workout.title,
        "status": workout.status,
        "day_number": workout.day_number,
        "week_number": workout.week_number,
    }


@router.post(
    "/clients/{client_id}/programs/{program_id}/exercises",
    response_model=CoachProgramExerciseAssignmentResponse,
)
def add_exercise_to_client_program(
    client_id: int,
    program_id: int,
    payload: CoachProgramExerciseCreate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    """Add or update an exercise in future occurrences of one selected program day."""
    managed_client = _managed_client(db, current_user, client_id)
    if (
        db.query(UserProgram.id)
        .filter(
            UserProgram.id == program_id,
            UserProgram.user_id == managed_client.id,
            UserProgram.assigned_by_user_id == current_user.id,
        )
        .first()
        is None
    ):
        raise HTTPException(status_code=404, detail="Программа клиента не найдена")
    try:
        workouts_updated, revision_number = upsert_future_program_exercise(
            db,
            current_user,
            program_id,
            payload,
        )
    except ProgramError as exc:
        detail = str(exc)
        if detail == "Assigned program not found":
            raise HTTPException(status_code=404, detail=detail) from exc
        if detail in {
            "Program revision conflict",
            "Assigned program is not editable",
            "No future planned workouts for the selected day",
            "Superset position is already occupied",
        }:
            raise HTTPException(status_code=409, detail=detail) from exc
        raise HTTPException(status_code=422, detail=detail) from exc
    return {
        "workouts_updated": workouts_updated,
        "current_revision_number": revision_number,
    }


@router.post(
    "/invite-links",
    response_model=CoachInviteLinkResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_invite_link(
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> dict:
    return create_coach_invite_link(db, current_user)


@router.patch("/clients/{client_id}/profile", response_model=ClientResponse)
def update_coach_client_profile(
    client_id: int,
    payload: UserProfileUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    profile_changes = payload.model_dump(exclude_unset=True)
    changed_fields = sorted(profile_changes)
    if "full_name" in profile_changes:
        relation = (
            db.query(CoachClient)
            .filter(
                CoachClient.coach_user_id == current_user.id,
                CoachClient.client_user_id == client.id,
                CoachClient.status == "active",
            )
            .one()
        )
        private_name = profile_changes.pop("full_name")
        relation.private_name = (private_name.strip() or None) if private_name else None

    if profile_changes:
        try:
            update_profile(
                db,
                client,
                UserProfileUpdate.model_validate(profile_changes),
                changed_by=current_user,
                commit=False,
            )
        except (NutritionError, ProfileError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    record_audit_event(
        db,
        actor_user_id=current_user.id,
        target_user_id=client.id,
        action="coach.client_profile_updated",
        resource_type="user_profile",
        resource_id=client.profile.id if client.profile else None,
        details={"fields": changed_fields},
    )
    db.commit()
    return _client_list_entry(db, current_user, client_id)


@router.get(
    "/clients/{client_id}/measurements",
    response_model=list[BodyMeasurementResponse],
)
def coach_client_measurements(
    client_id: int,
    limit: int = Query(default=12, ge=1, le=60),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    return [serialize_measurement(row) for row in list_measurements(db, client, limit=limit)]


@router.get(
    "/clients/{client_id}/measurements/custom-definitions",
    response_model=list[BodyMeasurementDefinitionResponse],
)
def coach_client_measurement_definitions(
    client_id: int,
    include_archived: bool = Query(default=True),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    return [
        serialize_custom_measurement_definition(row)
        for row in list_custom_measurement_definitions(
            db,
            client,
            include_archived=include_archived,
        )
    ]


@router.post(
    "/clients/{client_id}/measurements",
    response_model=BodyMeasurementResponse,
)
def save_coach_client_measurement(
    client_id: int,
    payload: BodyMeasurementSave,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    try:
        row = save_measurement(db, client, payload, changed_by=current_user)
    except MeasurementError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return serialize_measurement(row)


@router.delete(
    "/clients/{client_id}/measurements/{measurement_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_coach_client_measurement(
    client_id: int,
    measurement_id: int,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    try:
        delete_measurement(db, client, measurement_id, changed_by=current_user)
    except MeasurementNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except MeasurementError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/clients/{client_id}/templates/{template_id}/assign",
    response_model=ProgramAssignmentResponse,
)
def assign_template_to_coach_client(
    client_id: int,
    template_id: int,
    payload: AssignTemplateToClientRequest | None = None,
    idempotency_key: CoachProgramRolloutIdempotencyKey = None,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    client = _managed_client(db, current_user, client_id)
    try:
        request = payload or AssignTemplateToClientRequest()
        # Preserve fingerprints written before recipient checks were introduced.
        parameters = request.model_dump(
            mode="json", exclude={"groups", "link_id"} if request.link_id is None else set()
        )
        receipt, replay = assignment_receipt(
            db,
            current_user,
            client,
            template_id,
            parameters,
            idempotency_key,
        )
        if replay is not None:
            return replay
        if request.link_id is not None:
            check_assignment_groups(db, current_user, request.link_id, request.groups)
        template = get_template_for_user(db, current_user, template_id)
        visible_exercise_ids = {
            _effective_exercise_id(exercise) for exercise in list_exercises(db, client)
        }
        template_exercise_ids = {
            exercise.exercise_id for day in template.days for exercise in day.exercises
        }
        if not template_exercise_ids.issubset(visible_exercise_ids):
            raise ProgramError("Template contains exercises unavailable to client")
        program, created = assign_template_to_user(
            db,
            template,
            client,
            current_user,
            start_date=request.start_date,
            duration_weeks=request.duration_weeks,
            schedule_weekdays=request.schedule_weekdays,
            replace_active=request.replace_active,
        )
        result = {
            "user_program_id": program.id,
            "workouts_created": created,
            "status": program.status,
            "start_date": program.start_date,
            "duration_weeks": program.duration_weeks,
        }
        if receipt:
            receipt["assignment_result"] = {**result, "start_date": program.start_date.isoformat()}
        record_audit_event(
            db,
            actor_user_id=current_user.id,
            target_user_id=client.id,
            action="coach.program_assigned",
            resource_type="user_program",
            resource_id=program.id,
            details={
                **receipt,
                "template_id": template.id,
                "workouts_created": created,
                "duration_weeks": program.duration_weeks,
            },
        )
        db.commit()
    except (CoachProgramRolloutError, CoachCrmError) as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    except ProgramError as exc:
        detail = str(exc)
        if detail == "Template not found":
            raise HTTPException(status_code=404, detail=detail) from exc
        error_status = assignment_error_status(detail)
        if error_status != 400:
            raise HTTPException(status_code=error_status, detail=detail) from exc
        raise HTTPException(status_code=403, detail=detail) from exc
    return result


@router.delete("/clients/{client_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_coach_client(
    client_id: int,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    try:
        remove_client_for_coach(db, current_user, client_id)
    except ProgramError as exc:
        detail = str(exc)
        if detail == "Client link not found":
            raise HTTPException(status_code=404, detail=detail)
        raise HTTPException(status_code=400, detail=detail)


@router.delete("/client-invites/id/{invite_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_coach_client_invite_by_id(
    invite_id: int,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
):
    try:
        revoke_coach_invite(db, current_user, invite_id)
    except ProgramError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/groups")
def list_coach_groups(
    search: str = Query("", max_length=80),
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> list[GroupView]:
    return coach_groups.list_groups(db, current_user, search, offset, limit)


@router.post("/groups", status_code=201)
def create_coach_group(
    payload: GroupInput, current_user: User = Depends(require_coach), db: Session = Depends(get_db)
) -> GroupView:
    try:
        return coach_groups.save_group(db, current_user, payload)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.put("/groups/{group_id}")
def replace_coach_group(
    group_id: int,
    payload: GroupUpdate,
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> GroupView:
    try:
        return coach_groups.save_group(db, current_user, payload, group_id, payload.version)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc


@router.delete("/groups/{group_id}", status_code=204)
def remove_coach_group(
    group_id: int,
    version: int = Query(gt=0),
    current_user: User = Depends(require_coach),
    db: Session = Depends(get_db),
) -> Response:
    try:
        coach_groups.delete_group(db, current_user, group_id, version)
    except CoachCrmError as exc:
        raise _crm_error(exc) from exc
    return Response(status_code=204)
