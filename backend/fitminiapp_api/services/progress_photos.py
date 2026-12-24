import logging
import os
from io import BytesIO
from pathlib import Path
from threading import BoundedSemaphore
from uuid import UUID

from fastapi import HTTPException
from PIL import Image, ImageOps
from sqlalchemy import event
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from fitminiapp_api.models.progress_photo import PendingPhotoDeletion, ProgressPhoto

logger = logging.getLogger(__name__)


def storage() -> Path | None:
    root = Path("/var/lib/yfc-progress")
    if os.getenv("PROGRESS_PHOTO_ROOT") != str(root) or not root.is_dir() or root.is_symlink():
        return None
    try:
        if root.stat().st_mode & 0o077 or not os.access(root, os.W_OK | os.R_OK):
            return None
        if any(
            line.split()[4] == str(root)
            for line in Path("/proc/self/mountinfo").read_text().splitlines()
        ):
            return root
    except OSError:
        return None
    return None


def required_root() -> Path:
    root = storage()
    if not root:
        raise HTTPException(503, "Хранилище фотографий недоступно.")
    return root


def path(root: Path, key: str, thumb: bool) -> Path:
    return root / (UUID(key).hex + (".small.jpg" if thumb else ".jpg"))


_decode_slot = BoundedSemaphore(1)


def normalize(data: bytes) -> tuple[bytes, bytes]:
    # Keep peak decode memory bounded inside the DEV backend container.
    if not _decode_slot.acquire(blocking=False):
        raise HTTPException(429, "Обрабатываем другой снимок. Повторите через несколько секунд.")
    try:
        return _decode(data)
    finally:
        _decode_slot.release()


def _decode(data: bytes) -> tuple[bytes, bytes]:
    if len(data) > 12 * 1024**2:
        raise HTTPException(413, "Размер файла не должен превышать 12 МБ.")
    try:
        with Image.open(BytesIO(data), formats=["JPEG", "PNG"]) as source:
            if source.width * source.height > 24000000 or getattr(source, "is_animated", False):
                raise HTTPException(422, "Нужен один снимок до 24 мегапикселей.")
            source.draft("RGB", (2048, 2048))
            image = ImageOps.exif_transpose(source).convert("RGB")
            image.info.clear()

            def encode(edge: int, limit: int) -> bytes:
                image.thumbnail((edge, edge), Image.Resampling.LANCZOS)
                for quality in (87, 76, 62, 48):
                    output = BytesIO()
                    image.save(output, format="JPEG", quality=quality)
                    if output.tell() <= limit:
                        return output.getvalue()
                raise HTTPException(413, "Уменьшите разрешение фотографии.")

            return encode(2048, 2097152), encode(360, 131072)
    except (OSError, ValueError, Image.DecompressionBombError, SyntaxError) as exc:
        raise HTTPException(
            422, "Выберите исправный JPEG или PNG. На iPhone экспортируйте HEIC в JPEG."
        ) from exc


def purge(db: Session) -> None:
    root = storage()
    if root is None:
        return
    for item in db.query(PendingPhotoDeletion).limit(100):
        try:
            for small in (False, True):
                path(root, item.id, small).unlink(missing_ok=True)
            db.delete(item)
        except OSError:
            logger.warning("Private photo deletion pending")


def schedule_delete(db: Session, photos: list[ProgressPhoto]) -> None:
    if not photos:
        return
    for photo in photos:
        db.add(PendingPhotoDeletion(id=photo.id))
        db.delete(photo)
    bind = db.get_bind()

    def cleanup(session: Session) -> None:
        if session.in_nested_transaction():
            return
        try:
            with Session(bind) as worker, worker.begin():
                purge(worker)
        except SQLAlchemyError:
            logger.warning("Private photo cleanup deferred")

    event.listen(db, "after_commit", cleanup, once=True)
