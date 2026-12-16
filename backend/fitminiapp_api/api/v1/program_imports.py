from __future__ import annotations

from pathlib import PurePath

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile, status
from sqlalchemy.orm import Session

from fitminiapp_api.api.dependencies.auth import require_user
from fitminiapp_api.core.config import settings
from fitminiapp_api.core.rate_limit import limiter
from fitminiapp_api.db.session import get_db
from fitminiapp_api.models.user import User
from fitminiapp_api.schemas.program_import import (
    ProgramImportAssignmentRequest,
    ProgramImportAssignmentResponse,
    ProgramImportConfirmRequest,
    ProgramImportConfirmResponse,
    ProgramImportResolveRequest,
    ProgramImportResponse,
    ProgramImportTarget,
)
from fitminiapp_api.services.audit import (
    import_attempt_id,
    record_import_attempt,
    record_rejected_import,
)
from fitminiapp_api.services.program_imports import (
    PROGRAM_IMPORT_SUPPORTED_FORMATS,
    ProgramImportError,
    assign_confirmed_program_import,
    build_program_import_template,
    cancel_program_import,
    confirm_program_import,
    create_program_import,
    get_program_import,
    resolve_program_import,
    serialize_import,
)
from fitminiapp_api.services.program_versioning import list_program_import_targets
from fitminiapp_api.services.programs import build_template_response

router = APIRouter()


def _http_error(exc: ProgramImportError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.message)


def _format_from_filename(filename: str | None) -> str:
    suffix = PurePath(filename or "").suffix.casefold().removeprefix(".")
    return suffix


@router.get("/template.csv", response_class=Response)
def download_csv_template(
    current_user: User = Depends(require_user),
) -> Response:
    del current_user
    content, media_type, filename = build_program_import_template("csv")
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store, private",
        },
    )


@router.get("/template.xlsx", response_class=Response)
def download_xlsx_template(
    current_user: User = Depends(require_user),
) -> Response:
    del current_user
    content, media_type, filename = build_program_import_template("xlsx")
    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-store, private",
        },
    )


@router.post("", response_model=ProgramImportResponse, status_code=status.HTTP_201_CREATED)
@limiter.limit("10/hour")
async def upload_program_import(
    request: Request,
    file: UploadFile = File(...),
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    attempt_id, keyed = import_attempt_id(request.headers.get("X-Import-Attempt"))
    source_format = _format_from_filename(file.filename)
    try:
        if source_format not in PROGRAM_IMPORT_SUPPORTED_FORMATS:
            raise ProgramImportError(
                "format_unsupported", "Поддерживаются только файлы .xlsx, .csv, .txt и .docx", 415
            )
        source = await file.read(settings.program_import_max_file_bytes + 1)
        if len(source) > settings.program_import_max_file_bytes:
            raise ProgramImportError("file_too_large", "Файл превышает допустимый размер", 413)
        import_row = create_program_import(
            db,
            current_user,
            source=source,
            source_format=source_format,
        )
        record_import_attempt(
            db,
            actor_user_id=current_user.id,
            kind="program",
            attempt_id=attempt_id,
            keyed=keyed,
            outcome="preview",
            draft_id=import_row.id,
        )
        db.commit()
        return serialize_import(import_row)
    except ProgramImportError as exc:
        db.rollback()
        record_rejected_import(
            db,
            actor_user_id=current_user.id,
            kind="program",
            attempt_id=attempt_id,
            keyed=keyed,
        )
        raise _http_error(exc) from exc
    finally:
        await file.close()


@router.get("/targets", response_model=list[ProgramImportTarget])
def list_import_targets(
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> list[dict[str, object]]:
    return list_program_import_targets(db, current_user)


@router.get("/{import_id}", response_model=ProgramImportResponse)
def get_import_preview(
    import_id: str,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    try:
        import_row = get_program_import(db, current_user, import_id)
        if import_row.status in {"cancelled", "expired"}:
            raise ProgramImportError(
                "import_unavailable", "Предпросмотр импорта больше недоступен", 410
            )
        return serialize_import(import_row)
    except ProgramImportError as exc:
        db.rollback()
        raise _http_error(exc) from exc


@router.post("/{import_id}/resolve", response_model=ProgramImportResponse)
def resolve_import_preview(
    import_id: str,
    payload: ProgramImportResolveRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    try:
        import_row = resolve_program_import(
            db,
            current_user,
            import_id,
            title=payload.title,
            goal=payload.goal,
            level=payload.level,
            provenance=(
                payload.provenance.model_dump(mode="json", exclude_none=True)
                if payload.provenance is not None
                else None
            ),
            row_resolutions=[
                (
                    item.row_number,
                    item.exercise_id,
                    item.prescribed_sets,
                    item.prescribed_reps,
                    item.planned_loads,
                )
                for item in payload.rows
            ],
            expected_draft_version=payload.expected_draft_version,
            assignment_duration_weeks=payload.assignment_duration_weeks,
            repeat=payload.repeat,
            week_types=payload.week_types,
        )
        return serialize_import(import_row)
    except ProgramImportError as exc:
        db.rollback()
        raise _http_error(exc) from exc


@router.post("/{import_id}/confirm", response_model=ProgramImportConfirmResponse)
def confirm_import_preview(
    import_id: str,
    payload: ProgramImportConfirmRequest | None = None,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    try:
        import_row, template, program, workouts_updated, revision_number = confirm_program_import(
            db,
            current_user,
            import_id,
            target_program_id=payload.target_program_id if payload else None,
            expected_revision_number=payload.expected_revision_number if payload else None,
            expected_draft_version=payload.expected_draft_version if payload else None,
        )
        assigned_program_id = (
            program.id
            if program is not None
            else import_row.confirmed_program_id or import_row.self_assigned_program_id
        )
        target = (
            db.query(User).filter(User.id == program.user_id).first()
            if program is not None
            else current_user
        )
        return {
            "import_id": import_row.id,
            "template": build_template_response(template, db, current_user),
            "assigned_program_id": assigned_program_id,
            "revision_number": revision_number,
            "workouts_created": 0,
            "workouts_updated": workouts_updated,
            "target_user": {
                "id": target.id if target is not None else current_user.id,
                "telegram_user_id": target.telegram_user_id if target is not None else None,
                "full_name": getattr(getattr(target, "profile", None), "full_name", None),
            },
        }
    except ProgramImportError as exc:
        db.rollback()
        raise _http_error(exc) from exc


@router.post("/{import_id}/assign-to-me", response_model=ProgramImportAssignmentResponse)
def assign_import_to_me(
    import_id: str,
    payload: ProgramImportAssignmentRequest,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> dict[str, object]:
    try:
        program = assign_confirmed_program_import(db, current_user, import_id, payload)
        return {
            "user_program_id": program.id,
            "status": program.status,
            "start_date": program.start_date,
            "duration_weeks": program.duration_weeks,
        }
    except ProgramImportError as exc:
        db.rollback()
        raise HTTPException(
            status_code=exc.status_code, detail={"code": exc.code, "message": exc.message}
        ) from exc


@router.post("/{import_id}/cancel", status_code=status.HTTP_204_NO_CONTENT)
def cancel_import_preview(
    import_id: str,
    current_user: User = Depends(require_user),
    db: Session = Depends(get_db),
) -> None:
    try:
        cancel_program_import(db, current_user, import_id)
    except ProgramImportError as exc:
        db.rollback()
        raise _http_error(exc) from exc
