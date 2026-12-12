from __future__ import annotations

import base64
import hashlib
from typing import Literal
from urllib.parse import urlencode, urlsplit

from cryptography.fernet import Fernet, InvalidToken
from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from starlette.requests import Request
from starlette.responses import Response

from fitminiapp_api.core.config import settings
from fitminiapp_api.schemas.acquisition import FirstTouchAttributionRequest
from fitminiapp_api.schemas.nutrition import NutritionManualTargetSave
from fitminiapp_api.seo import public_origin, public_page_paths
from fitminiapp_api.services.public_exercises import public_exercise
from fitminiapp_api.services.public_programs import PUBLIC_PROGRAM_ACCOUNT_PATH

HANDOFF_MAX_AGE = 30 * 60
ATTRIBUTION_COOKIE = "yfc_public_attribution"
NUTRITION_COOKIE = "yfc_public_nutrition"
_COOKIE_PATHS = {
    ATTRIBUTION_COOKIE: "/api/v1/me/acquisition",
    NUTRITION_COOKIE: "/api/v1/nutrition/targets/public-preview",
}
_MAX_TOKEN_LENGTH = 3500


class PublicNutritionDraft(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    calories: int
    protein_g: int
    fat_g: int
    carbs_g: int

    @model_validator(mode="after")
    def validate_targets(self) -> PublicNutritionDraft:
        NutritionManualTargetSave.model_validate(self.model_dump())
        return self


class PublicAppHandoff(BaseModel):
    model_config = ConfigDict(extra="forbid")

    destination: Literal["program", "exercise", "nutrition", "trainer"]
    exercise_slug: str | None = Field(default=None, max_length=100)
    nutrition: PublicNutritionDraft | None = None
    attribution: FirstTouchAttributionRequest | None = None

    def application_path(self) -> str | None:
        if self.destination == "nutrition" and self.nutrition and self.exercise_slug is None:
            return "/app?section=nutrition&public_kbju=1"
        if self.destination == "program" and self.exercise_slug is None and self.nutrition is None:
            return PUBLIC_PROGRAM_ACCOUNT_PATH
        if self.destination == "trainer" and self.exercise_slug is None and self.nutrition is None:
            return "/login?next=%2Fapp%3Ftrainer_intent%3D1"
        if (
            self.destination == "exercise"
            and self.nutrition is None
            and self.exercise_slug
            and public_exercise(self.exercise_slug)
        ):
            query = urlencode(
                {
                    "section": "programs",
                    "view": "manage",
                    "start": "create",
                    "exercise_slug": self.exercise_slug,
                }
            )
            return f"/app?{query}"
        return None


def app_handoff_origin_allowed(request: Request) -> bool:
    app = urlsplit(settings.frontend_base_url)
    source = request.headers.get("origin")
    if source not in {public_origin(), f"{app.scheme}://{app.netloc}"}:
        return False
    return source is not None and urlsplit(source).netloc == request.url.netloc


def _cookie_domain() -> str | None:
    public_host = urlsplit(public_origin()).hostname
    app_host = urlsplit(settings.frontend_base_url).hostname
    if (
        settings.app_env == "prod"
        and public_host
        and app_host
        and app_host.endswith(f".{public_host}")
    ):
        return public_host
    return None


def _fernet(name: str) -> Fernet:
    context = f"yfc-app-handoff-v1:{name}".encode()
    digest = hashlib.sha256(settings.secret_key.encode() + context).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _write_cookie(response: Response, name: str, data: BaseModel) -> None:
    token = _fernet(name).encrypt(data.model_dump_json().encode())
    response.set_cookie(
        name,
        token.decode("ascii"),
        max_age=HANDOFF_MAX_AGE,
        path=_COOKIE_PATHS[name],
        domain=_cookie_domain(),
        secure=settings.app_env == "prod",
        httponly=True,
        samesite="lax",
    )


def delete_handoff_cookie(response: Response, name: str) -> None:
    response.delete_cookie(
        name,
        path=_COOKIE_PATHS[name],
        domain=_cookie_domain(),
        secure=settings.app_env == "prod",
        httponly=True,
        samesite="lax",
    )


def _read_cookie[Payload: BaseModel](
    request: Request,
    name: str,
    model: type[Payload],
) -> Payload | None:
    token = request.cookies.get(name)
    if not token or len(token) > _MAX_TOKEN_LENGTH:
        return None
    try:
        data = _fernet(name).decrypt(token.encode("ascii"), ttl=HANDOFF_MAX_AGE)
        return model.model_validate_json(data)
    except InvalidToken, UnicodeError, ValidationError:
        return None


def set_public_handoff_cookies(response: Response, handoff: PublicAppHandoff) -> None:
    attribution = handoff.attribution
    if attribution is not None:
        path = attribution.first_landing_path
        if path.startswith("/articles/"):
            path = "/articles"
        if path in public_page_paths() or path in {"/", "/articles"}:
            referrer = urlsplit(attribution.first_referrer or "")
            attribution = attribution.model_copy(
                update={
                    "first_referrer": f"{referrer.scheme}://{referrer.netloc}"
                    if referrer.netloc
                    else None,
                    "first_landing_path": path,
                    "utm_content": None,
                    "utm_term": None,
                }
            )
            _write_cookie(response, ATTRIBUTION_COOKIE, attribution)
    if handoff.nutrition is not None:
        # Keep only the four displayed targets, with no age, weight or account identifiers.
        _write_cookie(response, NUTRITION_COOKIE, handoff.nutrition)


def read_public_attribution(request: Request) -> FirstTouchAttributionRequest | None:
    return _read_cookie(request, ATTRIBUTION_COOKIE, FirstTouchAttributionRequest)


def read_public_nutrition(request: Request) -> PublicNutritionDraft | None:
    return _read_cookie(request, NUTRITION_COOKIE, PublicNutritionDraft)
