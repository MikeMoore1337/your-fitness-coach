from test_app import accept_coach_invite
from test_coach_program_rollout import _auth, _template_payload


def test_v17_from_invitation_to_report(client):
    coach = _auth(client, 7817001, is_coach=True)
    athlete = _auth(client, 7817002)
    accept_coach_invite(client, coach, athlete)
    subject = client.get("/api/v1/me", headers=athlete).json()["id"]

    def post(path, headers, body=None):
        response = client.post("/api/v1/" + path, headers=headers, json=body)
        assert response.is_success, response.text
        return response.json() if response.content else None

    catalog = client.get("/api/v1/programs/exercises", headers=coach).json()
    exercise = next(x["id"] for x in catalog if x["metric_type"] == "strength")
    plan = _template_payload(exercise, title="Силовая", sets=1, telegram_user_id=7817002)
    template = post("programs/templates", coach, plan)["template"]["id"]
    post(
        f"coach/clients/{subject}/templates/{template}/assign",
        {**coach, "Idempotency-Key": "v17-flow-20261220"},
        {key: plan[key] for key in ["start_date", "duration_weeks", "schedule_weekdays"]},
    )
    workout = client.get("/api/v1/workouts/today", headers=athlete).json()
    assert workout["assigned_by_coach"] is True
    post(f"workouts/{workout['id']}/start", athlete)
    set_id = workout["exercises"][0]["sets"][0]["id"]
    assert client.patch(
        f"/api/v1/workouts/sets/{set_id}",
        headers=athlete,
        json={"actual_reps": 8, "actual_weight": 20, "is_completed": True},
    ).is_success
    post(f"workouts/{workout['id']}/finish", athlete)
    post(
        "check-ins/weekly",
        athlete,
        {
            "status": "completed",
            "training_load": 4,
            "recovery": 3,
            "hunger": 2,
            "adherence_difficulty": 1,
        },
    )
    item = client.get("/api/v1/coach/check-ins/review?status=pending", headers=coach).json()[
        "items"
    ][0]
    post(
        f"coach/check-ins/{item['check_in_id']}/review",
        coach,
        {
            "publish_to_relationship_id": item["relationship_id"],
            "response": "Обсудим темп",
            "follow_up_title": "Записать темп",
            "follow_up_due_at": "2030-12-20T18:00:00",
            "follow_up_timezone": "Europe/Moscow",
        },
    )
    path = "/api/v1/check-ins/trainer-feedback"
    task = client.get(path, headers=athlete).json()[0]
    post(f"check-ins/trainer-feedback/{task['id']}/complete", athlete)
    assert client.get(path, headers=athlete).json()[0]["completed_at"]
    report = f"coach/clients/{subject}/progress-report"
    data = client.get("/api/v1/" + report + "?period=days_7", headers=coach).json()
    assert data["training"]["completed_workouts"] == 1
    link = post(report + "/download-link?period=days_7&include_trainer=true", coach)
    assert client.get(link["url"]).content.startswith(b"%PDF-")
