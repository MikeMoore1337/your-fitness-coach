from fastapi import APIRouter

from fitminiapp_api.api.v1 import (
    admin,
    ai_coach,
    assistance_events,
    auth,
    bot,
    check_ins,
    coach,
    coach_nutrition_proposals,
    coach_practice,
    demo,
    hermes,
    hermes_articles,
    me,
    notifications,
    nutrition,
    nutrition_imports,
    nutrition_notes,
    personal_goals,
    program_imports,
    programs,
    progress_events,
    progress_photos,
    public,
    report_handoffs,
    shares,
    workout_copy,
    workout_exercise_notes,
    workout_history_import,
    workout_previous_note,
    workout_rest,
    workouts,
)

api_router = APIRouter(prefix="/v1")

api_router.include_router(progress_events.router, prefix="/workouts", tags=["workouts"])
api_router.include_router(public.router, tags=["public"])
api_router.include_router(demo.router, prefix="/demo", tags=["demo"])
api_router.include_router(auth.router, prefix="/auth", tags=["auth"])
api_router.include_router(ai_coach.router, prefix="/ai-coach", tags=["ai-coach"])
api_router.include_router(progress_photos.router, prefix="/me/progress-photos", tags=["me"])
api_router.include_router(personal_goals.router, prefix="/me/goals", tags=["me"])
api_router.include_router(me.router, prefix="/me", tags=["me"])
api_router.include_router(programs.router, prefix="/programs", tags=["programs"])
api_router.include_router(
    program_imports.router, prefix="/programs/imports", tags=["program-imports"]
)
api_router.include_router(coach.router, prefix="/coach", tags=["coach"])
api_router.include_router(coach_practice.router, prefix="/coach", tags=["coach"])
api_router.include_router(
    coach_nutrition_proposals.router,
    prefix="/coach-nutrition-proposals",
    tags=["coach-nutrition-proposals"],
)
api_router.include_router(workouts.router, prefix="/workouts", tags=["workouts"])
api_router.include_router(workout_copy.router, prefix="/workouts", tags=["workouts"])
api_router.include_router(
    workout_history_import.router,
    prefix="/workout-history-imports",
    tags=["workout-history-imports"],
)
api_router.include_router(workout_exercise_notes.router, prefix="/workouts", tags=["workouts"])
api_router.include_router(workout_previous_note.router, prefix="/workouts", tags=["workouts"])
api_router.include_router(workout_rest.router, prefix="/workouts", tags=["workouts"])
api_router.include_router(check_ins.router, prefix="/check-ins", tags=["check-ins"])
api_router.include_router(nutrition.router, prefix="/nutrition", tags=["nutrition"])
api_router.include_router(
    nutrition_notes.router, prefix="/nutrition-notes", tags=["nutrition-notes"]
)
api_router.include_router(
    nutrition_imports.router, prefix="/nutrition/imports", tags=["nutrition-imports"]
)
api_router.include_router(notifications.router, prefix="/notifications", tags=["notifications"])
api_router.include_router(
    report_handoffs.router, prefix="/report-handoffs", tags=["report-handoffs"]
)
api_router.include_router(shares.router, prefix="/shares", tags=["shares"])
api_router.include_router(assistance_events.router, tags=["assistance"])
api_router.include_router(admin.router, prefix="/admin", tags=["admin"])
api_router.include_router(bot.router, prefix="/bot", tags=["bot"])
api_router.include_router(hermes.router, prefix="/hermes", tags=["hermes"])
api_router.include_router(hermes_articles.router, prefix="/hermes", tags=["hermes"])
