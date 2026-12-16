# Product V15: AS-IS / GAP / TARGET

Source inspected: `origin/dev` at `7b67ea831573332524f3f3af3062b78d65628dd2` and the
working changes for #1659. GitHub Issues remain the acceptance contract. Code existence is not
evidence of complete user, device, DEV or production acceptance.

| Issue | AS-IS | GAP / evidence still needed | TARGET |
| --- | --- | --- | --- |
| #1659 | `productEvents.ts` emits typed client events; `lifecycle_milestones.py` writes server-confirmed facts; `lifecycle_reporting.py` and `trainer_capacity_reporting.py` provide separate client and trainer reports. First-touch is described in `docs/seo/growth-analytics-foundation.md`. | Obtain the authenticated production aggregate baseline. The reports have different client/trainer populations. The current change adds program-preview confirmation and a privacy-safe observed keyed-upload aggregate for program, nutrition, workout history and shared programs. The latter has incomplete coverage: rejections before authentication (including request body limits), undelivered client-side rejection reports, storage failures, unkeyed clients and historical attempts are not fully covered. Authenticated pre-handler validation is included for all four import types. Use the bounded observed rate and explicit coverage counters; requests never observed by the server cannot be counted reliably without separate instrumentation. Production baseline and current-head acceptance remain outstanding. First-run and contextual-help synthetic tests passed; live DEV and real-device evidence remain incomplete. | Exact definitions and denominators, complete windows, safe dedupe, required client and trainer metrics, import coverage, and baseline or explicit insufficient-data status. |
| #1660 | `TodayWorkout.tsx`, `WarmupProposal.tsx`, `PlateCalculator.tsx`, `WorkoutCopyButton.tsx` and `useActiveWorkoutQueue.ts` already cover parts of the workout journey. | Real action counts, latency and the one-action confirmation requirement have not been measured. Offline, history, timer, RIR and supersets require scenario verification. | Fix demonstrated friction while preserving confirmed data, history and existing flows. |
| #1661 | `FoodPickerDialog.tsx` and `NutritionDiary.tsx` provide food entry; `food_diary.py` retains food snapshots and repeat/copy operations. An existing `food_search_coverage_v2.json` fixture is available. | Measure a representative Russian query set, relevance, hit rate and entry actions/time; verify barcode, brands, spelling, portions, repeats and provenance in the current flow. | Correct demonstrated search and daily-entry gaps without inventing nutrition data or duplicating existing functionality. |
| #1662 | `shared/api/client.ts` handles session and account-switch events; the workout feature has an existing bounded offline queue and `test_offline_workout_sync.py`. | Cross-device concurrency, conflict outcomes, replay, session expiry and account isolation have not been proved end to end for this stage. | Server-canonical state with test-account evidence for conflict handling, retries and recovery; retain the existing bounded workout offline mechanism. |
| #1663 | `TodayDashboard.tsx` and `nextAction.ts` already select among workout, nutrition, weekly review and progress actions. | Verify priority and incomplete-data states against the current experience; a substantially new composition needs a complete owner-reviewed visual proposal. | One useful next action from existing facts, retaining V14 visual and recommendation contracts. |
| #1664 | Onboarding, TMA smoke, mobile regression and offline browser test files already exist. | Current Chromium/WebKit, keyboard, screen reader, 200% zoom, safe-area and responsiveness evidence has not been collected for V15; real iPhone and Telegram checks require actual access. | Complete cross-scenario acceptance with environment and device limits stated. |

## Native dependency and release boundary

GitHub currently marks #1660, #1661 and #1662 as blocked by open #1659; #1663 is blocked by
those three; #1664 is blocked by #1663. If #1659 requires the combined V15 production acceptance
before closure, and later implementation must wait for #1659 to close, those rules form a cycle.
Do not close #1659 merely to clear the graph. A possible owner decision is to represent the
technical baseline as a distinct, narrowly specified native prerequisite, verify it, and attach
later dependencies to that prerequisite while retaining #1659 open through its complete DoD.
Another option is an explicitly authorized earlier release of #1659. Either option requires
reconciling the current Issue and dependency contract before implementation proceeds across the
block; this document does not change GitHub relationships or grant release approval.
