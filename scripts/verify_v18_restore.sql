\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL search_path = pg_catalog, public;
DO $$
BEGIN
    IF (SELECT count(*) FROM public.alembic_version) <> 1
       OR NOT EXISTS (SELECT FROM public.alembic_version WHERE version_num = '0162_cardio_duration')
    THEN RAISE EXCEPTION 'Expected V18 schema'; END IF;

    IF NOT EXISTS (SELECT FROM public.cardio_sessions WHERE duration_minutes = 0 AND interval_seconds IS NOT NULL)
    THEN RAISE EXCEPTION 'No sub-minute interval evidence'; END IF;

    IF EXISTS (
        SELECT FROM public.cardio_sessions c
        CROSS JOIN LATERAL (
            SELECT count(*) AS stages, sum(value::integer) AS elapsed,
                   bool_and(value::integer BETWEEN 1 AND 3600) AS valid
            FROM json_array_elements_text(c.interval_seconds)
        ) s
        WHERE c.interval_seconds IS NOT NULL AND (
            c.status <> 'completed' OR stages NOT BETWEEN 1 AND 100 OR valid IS NOT TRUE
            OR elapsed > 36000 OR elapsed / 60 <> c.duration_minutes
            OR EXISTS (SELECT FROM json_array_elements(c.interval_seconds) e
                       WHERE json_typeof(e) <> 'number')
        )
    ) THEN RAISE EXCEPTION 'Invalid interval history'; END IF;
END $$;

SELECT format('SELECT %L, count(*) FROM public.%I', tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename
\gexec

SELECT count(*), sum(duration_minutes) FROM public.cardio_sessions WHERE interval_seconds IS NULL;
SELECT count(*), sum(seconds::integer)
FROM public.cardio_sessions, json_array_elements_text(interval_seconds) seconds
WHERE duration_minutes = 0;
-- Keep these ordered fingerprints local to the isolated comparison.
SET LOCAL TIME ZONE 'UTC';
SET LOCAL DateStyle = 'ISO, YMD';
SELECT format(
    'SELECT %L, encode(sha256(convert_to(to_jsonb(t)::text, ''UTF8'')), ''hex'') FROM public.%I t ORDER BY t.id',
    name, name
)
FROM (VALUES ('cardio_sessions'), ('user_workouts'), ('food_diary_entries')) AS history(name)
ORDER BY name
\gexec
COMMIT;
