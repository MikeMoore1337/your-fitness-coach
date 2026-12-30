from datetime import date, timedelta
from decimal import Decimal

from pydantic import BaseModel
from sqlalchemy.orm import Session

from fitminiapp_api.core.timezone import get_user_timezone_name
from fitminiapp_api.models.check_in import WeeklyCheckIn
from fitminiapp_api.models.user import User
from fitminiapp_api.schemas.check_in import ProgressWeeklyActionResponse
from fitminiapp_api.schemas.progress import NutritionReportPeriod
from fitminiapp_api.services.analytics import build_training_analytics_for_range
from fitminiapp_api.services.nutrition_reports import build_nutrition_report
from fitminiapp_api.services.period_bounds import PeriodBoundsError, resolve_report_bounds
from fitminiapp_api.services.progress import build_progress_summary_for_range
from fitminiapp_api.services.progress_weekly_action import build_progress_weekly_action
from fitminiapp_api.services.weekly_work import WeeklyWork


class ComparisonMetric(BaseModel):
    previous: float | None
    current: float | None
    delta: float | None
    percent: float | None


class ExerciseFacts(BaseModel):
    exercise_id: int
    exercise_title: str
    performed_session_count: int
    completed_set_count: int
    reps_total: int | None
    max_external_load_kg: float | None
    external_load_volume_kg: float | None
    volume_recorded_sets: int


class ComparisonRange(BaseModel):
    start: date
    end: date
    days: int
    nutrition_days: int
    measurement_days: dict[str, int]
    volume_sets: int
    exercises: list[ExerciseFacts]
    nutrition_samples: dict[str, int]
    evaluated_days: dict[str, int]
    target_met_days: dict[str, int]


class ProgressComparison(BaseModel):
    previous: ComparisonRange
    current: ComparisonRange
    timezone: str
    overlaps: bool
    next_action: ProgressWeeklyActionResponse | None
    metrics: dict[str, ComparisonMetric]
    weekly_work: WeeklyWork | None = None


def compare(previous: Decimal | None, current: Decimal | None) -> ComparisonMetric:
    delta = current - previous if previous is not None and current is not None else None
    percent = delta * 100 / previous if delta is not None and previous else None
    return ComparisonMetric.model_validate(
        {"previous": previous, "current": current, "delta": delta, "percent": percent}
    )


def summarize(report: dict) -> tuple[ComparisonRange, dict[str, Decimal | None]]:
    start = date.fromisoformat(report["period_start"])
    end = date.fromisoformat(report["period_end"])
    days = (end - start).days + 1
    training = report["training"]
    cardio = report["cardio"]
    nutrition = report["nutrition"]["summary"]
    values: dict[str, Decimal | None] = {}
    counts = {}
    for trend in report["body"]["trends"]:
        key = trend["metric"]
        if trend["definition_id"] is not None:
            continue
        points = {p["measured_on"]: Decimal(str(p["value"])) for p in trend["points"]}
        if points:
            counts[key] = len(points)
            values[key] = sum(points.values(), Decimal(0)) / len(points)
    for key in ("calories", "protein_g", "fat_g", "carbs_g"):
        average = nutrition[key]["average"]
        values[key] = Decimal(str(average)) if average is not None else None
    completed = training["completed_workouts"]
    if completed or training["planned_workouts"]:
        for key in ("planned_workouts", "completed_workouts", "new_personal_records"):
            values[key] = Decimal(training[key])
    sets = training["volume_recorded_sets"]
    if sets and training["external_load_volume_kg"] is not None:
        volume = Decimal(str(training["external_load_volume_kg"]))
        values["volume_kg"] = volume
        values["volume_kg_week"] = volume * 7 / days
        if completed:
            values["volume_kg_workout"] = volume / completed
    if cardio["completed_sessions"]:
        values["cardio_minutes"] = Decimal(str(cardio["duration_minutes"]))
    return ComparisonRange(
        start=start,
        end=end,
        days=days,
        nutrition_days=nutrition["logged_days"],
        measurement_days=counts,
        volume_sets=sets,
        exercises=[ExerciseFacts.model_validate(e) for e in training["exercises"]],
        nutrition_samples={
            k: nutrition[k]["sample_days"] for k in ("calories", "protein_g", "fat_g", "carbs_g")
        },
        evaluated_days={
            "calories": nutrition["calorie_tolerance_evaluated_days"],
            "protein_g": nutrition["protein_target_evaluated_days"],
        },
        target_met_days={
            "calories": nutrition["days_within_calorie_tolerance"],
            "protein_g": nutrition["days_meeting_protein_target"],
        },
    ), values


def build_comparison(db: Session, user: User, dates: tuple[date | None, ...]) -> ProgressComparison:
    custom = NutritionReportPeriod.CUSTOM
    weekly = all(d is None for d in dates)
    if weekly:
        week = resolve_report_bounds(user, NutritionReportPeriod.CURRENT_WEEK)
        dates = (week.start - timedelta(days=7), week.end - timedelta(days=7), week.start, week.end)
    bounds = [
        resolve_report_bounds(user, custom, date_from=dates[i], date_to=dates[i + 1])
        for i in (0, 2)
    ]
    if any(b.start.year < 2 or b.end.year == 9999 for b in bounds):
        raise PeriodBoundsError("Дата выходит за пределы отчёта")

    def load(index: int) -> dict:
        b = bounds[index]
        summary = build_progress_summary_for_range(
            db, user, b.start, b.end, include_weekly_work=weekly and index == 1
        )
        analytics = build_training_analytics_for_range(
            db, user, b.start, b.end, exercise_history_limit=1
        )
        nutrition = build_nutrition_report(db, user, custom, date_from=b.start, date_to=b.end)
        return {
            "period_start": b.start.isoformat(),
            "period_end": b.end.isoformat(),
            "summary": summary,
            "body": summary["body"],
            "cardio": summary["cardio"],
            "nutrition": nutrition,
            "training": {
                **summary["training"],
                "exercises": analytics["exercises"],
                "volume_recorded_sets": analytics["volume_recorded_sets"],
                "external_load_volume_kg": analytics["external_load_volume_kg"],
            },
        }

    first = load(0)
    a, left = summarize(first)
    second = load(1) if bounds[0] != bounds[1] else first
    b, right = summarize(second)
    action = None
    if weekly and (
        b.measurement_days
        or b.nutrition_days
        or b.volume_sets
        or right.get("planned_workouts")
        or right.get("cardio_minutes")
    ):
        existing = db.query(WeeklyCheckIn).filter_by(user_id=user.id, week_start=b.start).first()
        candidate = build_progress_weekly_action(second["summary"], existing=existing)
        if candidate["status"] == "available" and candidate["kind"] != "none":
            action = ProgressWeeklyActionResponse.model_validate(candidate)
    keys = sorted(
        left.keys()
        | right.keys()
        | {"weight_kg", "waist_cm", "volume_kg", "volume_kg_week", "completed_workouts"}
    )
    return ProgressComparison(
        weekly_work=second["summary"].get("weekly_work"),
        previous=a,
        current=b,
        timezone=get_user_timezone_name(user),
        next_action=action,
        overlaps=max(a.start, b.start) <= min(a.end, b.end),
        metrics={k: compare(left.get(k), right.get(k)) for k in keys},
    )
