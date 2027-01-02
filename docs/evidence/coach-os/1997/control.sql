-- Disposable yfc1997 only. Do not use records from shared DEV.
BEGIN READ ONLY;
WITH roster AS (
 SELECT id, telegram_user_id - 19970000 AS n FROM users
 WHERE telegram_user_id IN (19970000,19970003,19970010,19970022,19970030,19970100)
 AND measurement_eligibility = 'synthetic'
)
SELECT n,
 (SELECT count(*) FROM coach_clients WHERE coach_user_id=r.id AND operational_status='active') AS active,
 (SELECT count(*) FROM coach_clients WHERE coach_user_id=r.id AND operational_status='paused') AS paused,
 (SELECT count(*) FROM coach_clients WHERE coach_user_id=r.id AND operational_status='archived') AS archived,
 (SELECT count(*) FROM coach_client_invites WHERE coach_user_id=r.id AND status='pending') AS invited,
 (SELECT count(*) FROM weekly_check_ins w JOIN coach_clients c ON w.user_id=c.client_user_id
  WHERE c.coach_user_id=r.id AND c.nutrition_access AND NOT EXISTS
  (SELECT 1 FROM coach_check_in_reviews v WHERE v.coach_user_id=r.id AND v.check_in_id=w.id AND NOT v.note_only)) AS pending,
 (SELECT count(*) FROM coach_tasks WHERE coach_user_id=r.id AND state='open') AS tasks,
 (SELECT count(*) FROM coach_tasks WHERE coach_user_id=r.id AND state='open' AND due_at_utc < now() AT TIME ZONE 'UTC') AS overdue,
 (SELECT count(*) FROM coach_periods WHERE coach_id=r.id AND NOT reminder_seen) AS periods,
 (SELECT count(*) FROM coach_packages WHERE coach_user_id=r.id) AS packages,
 (SELECT count(*) FROM coach_payments WHERE coach_user_id=r.id) AS payments,
 (SELECT count(*) FROM coach_business_sessions WHERE coach_user_id=r.id) AS sessions,
 (SELECT count(*) FROM coach_package_ledger l JOIN coach_packages p ON p.id=l.package_id WHERE p.coach_user_id=r.id) AS charges,
 (SELECT count(*) FROM coach_clients c JOIN client_check_in_feedback f ON f.relationship_id=c.id WHERE c.coach_user_id=r.id AND verified_at IS NOT NULL) AS verified
FROM roster r ORDER BY n;
ROLLBACK;
