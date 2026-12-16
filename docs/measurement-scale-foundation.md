# Product v7 measurement and scale foundation

This document is the bounded contract for Task 544. It describes the existing
first-party lifecycle ledger and the admin-only aggregate report. It does not
introduce a provider, event warehouse, data lake, opaque score or raw event
archive.

## Lifecycle evidence contract

The ledger contract is `yfc-lifecycle-milestone-v2`:

- supported schema versions are `1` and `2`; new writes use version `2`;
- stored fields are an internal account key, an allowlisted milestone type,
  schema version, UTC timestamp, optional internal workout/program references,
  server surface, server-confirmed flag and authoritative outcome status;
- the server is the only writer. Browser and TMA retries use the same
  server-side deduplication key, so one authoritative outcome produces at most
  one row;
- workout/program context is checked against the owning account before a row is
  written. Cross-account or missing context is rejected;
- no names, contact identifiers, Telegram identifiers, food/exercise values,
  body or health data, notes, prompts, provider payloads, tokens or token-bearing
  URLs are stored in this ledger.

The coarse `users.measurement_eligibility` value is an operational boundary, not
a product score. `real_client` is the only eligible value for production client
cohorts. `demo`, `test`, `synthetic`, `load_test` and `technical` rows remain
reconcilable but are excluded from KPI denominators. Accounts created before
this additive migration receive the bounded `real_client` default. Non-production
reports are also fail-closed.

## Retention and deletion

Account-linked evidence is pruned by the worker using:

- `LIFECYCLE_MILESTONE_RETENTION_DAYS` — default `180` days, configurable with
  a minimum of 180 days;
- `LIFECYCLE_AGGREGATE_RETENTION_DAYS` — default and maximum `730` days (24
  months). Reports are computed on demand; no account-level aggregate snapshot
  is persisted.

`delete_user_cascade` removes lifecycle rows before account deletion, and the
ledger foreign key also uses `ON DELETE CASCADE`. The report counts any orphan
row as `post_deletion_milestones`; retained aggregate output contains no account
identifier and therefore cannot restore an account after deletion.

## Reconciliation output

`GET /api/v1/admin/funnel` returns factual aggregate metadata and
`data_quality` counters for:

- duplicate milestones and duplicate Web/TMA authoritative outcomes;
- impossible order relative to registration and the program/workout sequence;
- known demo/test/technical contamination;
- client-only success without a server-confirmed outcome;
- post-deletion/orphan rows;
- unauthorized or cross-account workout/program references;
- malformed schema versions and retention-expired rows.

The report excludes invalid rows from KPI evidence. It always includes the
cohort date range, `period_days`, KPI window, numerator, denominator, cohort
size, exclusions and `sample_status`. Product effect remains
`NOT_YET_PROVEN`; `INSUFFICIENT_SAMPLE` is returned until there are at least
four completed weekly cohorts and preferably 100 eligible real accounts.

Client activation/retention KPIs and trainer capacity/share metrics remain
separate reports. No percentage is presented without its numerator and
denominator.

## Bounded scale evidence

The deterministic backend test
`backend/tests/test_lifecycle_measurement_foundation.py` exercises realistic
client/trainer fixtures at 10, 30 and 100 clients. It records only aggregate
query count and local p50/p95 duration; it does not emit account identifiers or
claim production latency.

The current local SQLite evidence showed:

- trainer capacity: 8 SQL queries at each fixture size, with p50/p95 in the
  low single-digit milliseconds;
- client lifecycle report: 22/42/112 SQL queries for 10/30/100 clients and
  approximately 6/13/31 ms p50/p95 at the 100-client fixture.

The linear client-report query growth is the existing per-account recovery
schedule check. It is recorded as the current bottleneck evidence; no index or
infrastructure change is claimed or added without production-like EXPLAIN/load
evidence. These local synthetic numbers are not a production SLO or a device/TMA
benchmark.

For this foundation, `env change required: no`: defaults are safe and no new
provider, secret, credential, DNS record or production integration is added.

## V15: complete windows and weekly activity

The existing funnel report uses server-confirmed milestones, not client page views. Its
registration cohort contains real client accounts created during the requested period. For
first-use KPIs, accounts whose registration local day begins before the milestone retention
cutoff are excluded: daily markers from that day may already have been deleted.
`cohort_accounts_outside_milestone_retention` reports
that count; the full registration cohort remains visible as `cohort_size`.

- Activation: accounts completing onboarding, receiving a program assignment and starting a
  program-backed workout within 24 hours, divided by accounts whose complete 24-hour window
  has elapsed. Both numerator and denominator use mature windows.
- Time to first useful action: median time from registration to the first program-backed
  workout start observed as of the report; the numerator is the number of observed starts.
- First workout completion: first starts with a server-confirmed matching workout completion
  within 72 hours, divided by first starts with an identified workout and a complete 72-hour
  window. `legacy_first_workout_unattributed` counts mature first starts without a workout ID;
  those starts are excluded rather than classified as failures. Old unlinked starts are not
  reconstructed from unrelated completions.
- D1/D7/D30: real client registrations whose target local calendar day has ended and contains
  at least one confirmed meaningful action, divided by registrations with that completed target
  day. The profile timezone is used, with UTC fallback; calendar boundaries handle DST. Login
  and opening a page do not count.
- Nutrition repeat: users logging nutrition on at least two of their first seven local calendar
  dates, divided by users with at least one logging date in that period. Include only accounts
  whose full seven-day interval since registration has elapsed. Daily markers are normalized to
  local midnight, so a first-day marker can precede the registration timestamp.
- Weekly review and selected-action completion: use the actual creation time from the
  existing completed check-in and its recorded timezone, rather than the daily midnight
  marker. Match a recorded completion to a server-confirmed action event before measuring
  elapsed time. First-week accounts with missing, ambiguous or unmatched review evidence
  are excluded from both weekly denominators and counted in `unattributed_weekly_reviews`.
  No notes, summaries or health details are read for this timing calculation.
- Recovery conversions: a missed workout enters the recovery denominator only after its
  complete seven-day recovery window; a confirmed recovery enters the completion denominator
  only after its own complete seven-day completion window. Outcomes must refer to the same
  workout instance and fall within the respective window. Median time to recovery describes
  observed confirmations, including those whose later completion window is still open.
- `weekly_activity` covers the seven completed local calendar days immediately before each
  account's current local day. WAU is the number of distinct real client accounts with at least
  one meaningful server-confirmed milestone. Nutrition frequency is distinct logging days
  divided by distinct accounts with a confirmed nutrition entry in that period. It reports both
  counts and returns null for the average when the denominator is zero. Daily retries are
  deduplicated; no meal contents or individual identifiers are returned.

These periods are evaluated per account, so their UTC endpoints differ between timezones.
Future-dated milestones do not become KPI outcomes. The report's sample status and data-quality
counters remain separate from the observed counts; neither indicates a proven product effect.
Historical first-workout identity coverage and production baseline must be checked before using
these metrics for comparison.

For the same seven completed local dates, workout completion uses server-confirmed starts
with a workout ID and a fully elapsed 72-hour observation window. The numerator is those
workouts with a server-confirmed completion of the same workout within 72 hours; the
rate is the numerator divided by evaluable starts. Starts without an ID are counted separately
and excluded. A zero denominator returns null, not zero percent. This is a client metric and
is not a count of workouts that were scheduled but never started.

Daily milestones retain a normalized timestamp rather than the historical timezone setting.
Reports use the current profile timezone, so a later timezone change can shift a historical
marker to a neighbouring date. The exact action time and former timezone cannot be recovered
from that marker; comparisons across such changes require this limitation to be stated.

`program_import_metrics` is a narrower conversion measure, not a complete import success rate.
For valid program previews created by real client accounts in the requested report period,
it divides confirmed previews by previews whose original expiry time has passed. Cancelled and
expired previews remain in the denominator; a zero denominator gives null. Unexpired previews
are excluded from both counts. Rejected uploads or parse failures before a valid preview,
nutrition and history imports, trainer accounts, and attempts deleted with their account are
outside this measure. No file names, hashes, parsed content or account identifiers are returned.

`observed_import_metrics` is an incomplete, forward-looking measure of keyed import attempts,
not a complete Import Success Rate. It uses server audit events for program, nutrition and
workout-history uploads and importing a shared program. A random UUID identifies a logical
request; repeated events with the same user, type and UUID count once. Missing or invalid keys are counted separately and excluded
from the rate. The 24-hour window starts when the server records the first observed result or
client validation report; an attempt is evaluable only after the entire window elapses. A
server-confirmed import of the linked draft, or a completed shared-program import, within that
window is a success. Rejected attempts are included in evaluable attempts.
Ambiguous attempts with more than one linked draft are excluded and counted separately.
A shared program already imported by the recipient is counted separately as a prevented duplicate;
a newly imported share is a confirmed outcome.

Only aggregate counts are returned; no UUIDs, names, file contents or nutrition facts are
returned. Audit retention and account/role eligibility still apply. Validation errors on authenticated upload and shared-program import requests are recorded
even when request validation rejects them before the handler. Rejections before authentication, including body limits,
undelivered client-side reports, storage failures and historical attempts before this
instrumentation are not completely covered. Client-side file-validation
rejections are reported separately when delivery succeeds; they are client assertions, and the
request contains neither filename nor file contents. Therefore `coverage_complete` remains false.
The observed-sample status is `NOT_ENOUGH_DATA` until at least 100 distinct eligible accounts
and four completed UTC weeks have evaluable attempts. Passing that heuristic does not establish
complete coverage, statistical power or product effect. This measure must not be presented as
the full import-success baseline.

The trainer report also exposes a separate seven-day coach activation cohort. Its denominator
is the number of eligible real accounts with a trainer-capability activation in the report
period whose full seven-day window has elapsed. The numerator is those accounts with at least
one allowlisted, server-audited trainer action after that activation and within seven days;
repeated actions count once. The cohort start is limited to the configured audit retention
period. The report returns both counts, the actual cohort start and null when the denominator
is zero. Current inactive trainers remain in this historical cohort; test, demo, technical,
admin and root accounts are excluded. This cohort is separate from the older period-based
trainer-capability share, whose denominator includes new accounts and accounts activating during
the period. Neither measure treats login as a useful action.

## Event dictionary used by V15 aggregates

| Evidence | Server boundary and deduplication | Reporting role |
| --- | --- | --- |
| `onboarding_completed` | The first saved profile goal; account-scoped milestone. | One input to the 24-hour activation definition; never a meaningful return by itself. |
| `program_activated` | Assignment of a program, including a scheduled assignment; a timestamp-scoped milestone. | Combined with a later workout start for the existing first-use definition. Assignment alone is not a workout. |
| `workout_started`, `workout_completed` | Confirmed workout transition; new milestones are deduplicated by workout ID and type. Earlier rows may lack that ID. | Meaningful activity and instance-matched workout completion. |
| `nutrition_entry_confirmed` | Confirmed diary mutation; normalized and deduplicated per account-local date. | Meaningful activity, logging frequency and first-week nutrition repeat. |
| `weekly_review_completed` | Confirmed weekly check-in; normalized per account-local date. | Meaningful activity and first-week value. |
| `recovery_action_confirmed` | Server-confirmed workout recovery action, scoped to the workout. | Meaningful activity and existing recovery metrics. |
| `progress_next_action_completed` | Server-confirmed completion of the selected weekly action. | Meaningful activity and the existing weekly loop. |
| `trainer_capability.activated` and `TRAINER_CLIENT_ACTIONS` | Existing server audit events. The coach cohort deduplicates by eligible account and uses only actions after activation. | Separate seven-day coach activation; see `trainer_capacity_reporting.py` for the allowlist. |
| Program-import draft status | Existing client-owned program import draft; one mature valid preview is one denominator item. | Narrow program preview confirmation only; rejected uploads and other import types are not covered. |

`workout_missed` supports recovery reconciliation and is not included in the meaningful-action
set. Client `yfc:product-event` events are typed and privacy-restricted, but a client intent alone
is not proof of a server-confirmed outcome. First-touch attribution is a separate, existing
account contract described in `docs/seo/growth-analytics-foundation.md`.
