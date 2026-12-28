import {
  AUTHENTICATED_USER_ID_STORAGE_KEY,
  LEGACY_AUTH_CANARY_KEY,
} from './auth/legacySessionKeys';
import { resetHydrationFences } from './browser/hydrationFence';

export { AUTHENTICATED_USER_ID_STORAGE_KEY } from './auth/legacySessionKeys';
const LAST_AUTHENTICATED_USER_ID_STORAGE_KEY = 'fit_last_authenticated_user_id_v1';
export const HYDRATION_PENDING_SESSION_PREFIX = 'fit_hydration_pending_v1_';
export const HYDRATION_PENDING_STORAGE_PREFIX = 'fit_hydration_pending_v2_';
export const NUTRITION_IMPORT_RECOVERY_SESSION_KEY = 'nutrition-import-confirm-v1';
export const NUTRITION_HISTORY_RECOVERY_SESSION_KEY = 'nutrition-history-confirm-v1';

export const LEGACY_INTERVAL_PREFIX = 'yfc:cardio:interval:v1:';
export const INTERVAL_STORAGE_PREFIX = 'yfc:cardio:interval:v2:';

export const ACTIVE_WORKOUT_STORAGE_PREFIXES = {
  queue: 'fit_active_workout_v1_',
  protectedQueue: 'fit_active_workout_queue_v4_',
  rest: 'fit_active_workout_rest_v1_',
  pointer: 'fit_active_workout_current_v1_user_',
  protectedPointer: 'fit_active_workout_pointer_v2_user_',
} as const;

export const LEGACY_ACTIVE_WORKOUT_STORAGE_PREFIXES = [
  'fit_workout_set_',
  'fit_workout_pending_',
  'fit_workout_rest_deadline_',
] as const;

export const USER_SCOPED_PERSISTENT_STORAGE_REGISTRY = [
  { domain: 'favorite_cardio', prefixes: ['fit_cardio_favorite_v1_'] },
  {
    domain: 'active_workout',
    prefixes: [
      INTERVAL_STORAGE_PREFIX,
      ACTIVE_WORKOUT_STORAGE_PREFIXES.queue,
      ACTIVE_WORKOUT_STORAGE_PREFIXES.protectedQueue,
      ACTIVE_WORKOUT_STORAGE_PREFIXES.rest,
      ACTIVE_WORKOUT_STORAGE_PREFIXES.pointer,
      ACTIVE_WORKOUT_STORAGE_PREFIXES.protectedPointer,
      ...LEGACY_ACTIVE_WORKOUT_STORAGE_PREFIXES,
    ],
  },
  { domain: 'food_draft', prefixes: ['fit_food_draft_'] },
  { domain: 'hydration_pending', prefixes: [HYDRATION_PENDING_STORAGE_PREFIX] },
  { domain: 'nutrition_label_draft', prefixes: ['fit_nutrition_label_draft_v1_'] },
  { domain: 'nutrition_natural_input', prefixes: ['fit_nutrition_natural_input_v1_'] },
  { domain: 'measurement_draft', prefixes: ['fit_measurement_draft_'] },
  {
    domain: 'exercise_setup_memory_draft',
    prefixes: ['fit_exercise_setup_memory_draft_v1_'],
  },
  { domain: 'exercise_note', prefixes: ['fit_exercise_note_v1_'] },
  { domain: 'nutrition_draft', prefixes: ['fit_nutrition_draft_v2_', 'fit_nutrition_draft_'] },
  { domain: 'profile_draft', prefixes: ['fit_profile_draft_'] },
  { domain: 'training_preferences_draft', prefixes: ['fit_training_preferences_draft_'] },
  { domain: 'coach_client_profile_draft', prefixes: ['fit_coach_client_profile_draft_'] },
  { domain: 'notification_draft', prefixes: ['fit_notification_draft_'] },
  { domain: 'weekly_review_draft', prefixes: ['fit_weekly_review_draft_v1_'] },
  {
    domain: 'program_draft',
    prefixes: [
      'fit_program_title_',
      'fit_program_goal_',
      'fit_program_level_',
      'fit_program_days_',
      'fit_program_rest_',
      'fit_program_start_',
      'fit_program_duration_',
      'fit_program_week-cycle_',
      'fit_program_weekdays_',
    ],
  },
] as const;

const SENSITIVE_LOCAL_STORAGE_EXACT_KEYS = [
  'fit_access_token',
  'fit_refresh_token',
  LAST_AUTHENTICATED_USER_ID_STORAGE_KEY,
] as const;

const sensitiveLocalStoragePrefixes = USER_SCOPED_PERSISTENT_STORAGE_REGISTRY.flatMap(
  ({ prefixes }) => prefixes,
);

export function activeWorkoutQueueStorageKey(userId: number, workoutId: number): string {
  return `${ACTIVE_WORKOUT_STORAGE_PREFIXES.queue}user_${userId}_workout_${workoutId}`;
}

export function protectedWorkoutQueueStorageKey(userId: number, workoutId: number): string {
  return `${ACTIVE_WORKOUT_STORAGE_PREFIXES.protectedQueue}user_${userId}_workout_${workoutId}`;
}

export function lastAuthenticatedUserId(): number | undefined {
  try {
    const id = Number(localStorage.getItem(LAST_AUTHENTICATED_USER_ID_STORAGE_KEY));
    return Number.isSafeInteger(id) && id > 0 ? id : undefined;
  } catch {
    return undefined;
  }
}

export function rememberAuthenticatedUserId(userId: number): void {
  try {
    localStorage.setItem(LAST_AUTHENTICATED_USER_ID_STORAGE_KEY, String(userId));
  } catch {
    // Authentication still works when persistent storage is unavailable.
  }
}

export function activeWorkoutRestStorageKey(userId: number, workoutId: number): string {
  return `${ACTIVE_WORKOUT_STORAGE_PREFIXES.rest}user_${userId}_workout_${workoutId}`;
}

export function activeWorkoutPointerStorageKey(userId: number): string {
  return `${ACTIVE_WORKOUT_STORAGE_PREFIXES.pointer}${userId}`;
}

export function protectedWorkoutPointerStorageKey(userId: number): string {
  return `${ACTIVE_WORKOUT_STORAGE_PREFIXES.protectedPointer}${userId}`;
}

export function legacyWorkoutSetStorageKey(setId: number): string {
  return `fit_workout_set_${setId}`;
}

export function legacyWorkoutPendingStorageKey(setId: number): string {
  return `fit_workout_pending_${setId}`;
}

export function legacyWorkoutRestStorageKey(workoutId: number): string {
  return `fit_workout_rest_deadline_${workoutId}`;
}

export function foodDraftStorageKey(
  userId: number | 'anonymous',
  diaryDate: string,
  mealType: string,
): string {
  return `fit_food_draft_${userId}_${diaryDate}_${mealType}`;
}

export function nutritionLabelDraftStorageKey(userId: number | 'anonymous'): string {
  return `fit_nutrition_label_draft_v1_${userId}`;
}

export function naturalInputDraftStorageKey(
  userId: number | 'anonymous',
  diaryDate: string,
  mealType: string,
): string {
  return `fit_nutrition_natural_input_v1_${userId}_${diaryDate}_${mealType}`;
}

export function quickWeightKey(userId: number) {
  return measurementDraftStorageKey('quick_weight_v1_' + userId);
}

export function measurementDraftStorageKey(scope: string): string {
  return `fit_measurement_draft_${scope}`;
}

export function exerciseSetupMemoryDraftStorageKey(
  userId: number | 'anonymous',
  exerciseId: number,
): string {
  return `fit_exercise_setup_memory_draft_v1_${userId}_${exerciseId}`;
}

export function nutritionDraftStorageKey(scope: string): string {
  return `fit_nutrition_draft_v2_${scope}`;
}

export function profileDraftStorageKey(userId: number | 'anonymous'): string {
  return `fit_profile_draft_${userId}`;
}

export function trainingPreferencesDraftStorageKey(userId: number | 'anonymous'): string {
  return `fit_training_preferences_draft_${userId}`;
}

export function coachClientProfileDraftStorageKey(clientId: number | null | undefined): string {
  return `fit_coach_client_profile_draft_${clientId}`;
}

export function notificationDraftStorageKey(userId: number | 'anonymous'): string {
  return `fit_notification_draft_${userId}`;
}

export function weeklyReviewDraftStorageKey(userId: number | 'anonymous'): string {
  return `fit_weekly_review_draft_v1_${userId}`;
}

export function programDraftStorageKey(
  field:
    'title' | 'goal' | 'level' | 'days' | 'rest' | 'start' | 'duration' | 'weekdays' | 'week-cycle',
  scope: string,
): string {
  return `fit_program_${field}_${scope}`;
}

type PendingWorkoutRetention = { pendingOnly: true; userId?: number };

export function clearSensitiveUserScopedStorage(
  preserveActiveWorkoutForUserId?: number | PendingWorkoutRetention,
): void {
  const preserveId =
    typeof preserveActiveWorkoutForUserId === 'number' &&
    Number.isSafeInteger(preserveActiveWorkoutForUserId) &&
    preserveActiveWorkoutForUserId > 0
      ? preserveActiveWorkoutForUserId
      : undefined;
  const pendingUserId =
    typeof preserveActiveWorkoutForUserId === 'object'
      ? preserveActiveWorkoutForUserId.userId
      : preserveId;
  const retainedHydrationKey =
    pendingUserId && Number.isSafeInteger(pendingUserId) && pendingUserId > 0
      ? `${HYDRATION_PENDING_STORAGE_PREFIX}user_${pendingUserId}`
      : null;
  const preservedPrefixes = preserveId
    ? [
        `${ACTIVE_WORKOUT_STORAGE_PREFIXES.queue}user_${preserveId}_workout_`,
        `${ACTIVE_WORKOUT_STORAGE_PREFIXES.protectedQueue}user_${preserveId}_workout_`,
        `${ACTIVE_WORKOUT_STORAGE_PREFIXES.rest}user_${preserveId}_workout_`,
      ]
    : [];
  try {
    const keys = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index));
    const pendingKeys = new Set<string>();
    const rememberedId = lastAuthenticatedUserId();
    if (preserveId && rememberedId === preserveId)
      pendingKeys.add(LAST_AUTHENTICATED_USER_ID_STORAGE_KEY);
    if (typeof preserveActiveWorkoutForUserId === 'object') {
      const requestedId = preserveActiveWorkoutForUserId.userId;
      const validRequestedId =
        requestedId === undefined || (Number.isSafeInteger(requestedId) && requestedId > 0);
      if (
        rememberedId &&
        validRequestedId &&
        (requestedId === undefined || requestedId === rememberedId)
      )
        pendingKeys.add(LAST_AUTHENTICATED_USER_ID_STORAGE_KEY);
      for (const key of keys) {
        const match = key?.match(
          /^fit_active_workout_(?:v1|queue_v4)_user_([1-9]\d*)_workout_([1-9]\d*)(?::v3)?$/,
        );
        if (!match || !validRequestedId) continue;
        const userId = Number(match[1]);
        const workoutId = Number(match[2]);
        if (
          !Number.isSafeInteger(userId) ||
          !Number.isSafeInteger(workoutId) ||
          (requestedId !== undefined && requestedId !== userId)
        )
          continue;
        try {
          const stored = JSON.parse(localStorage.getItem(key!) || 'null') as {
            schema_version?: number;
            user_id?: number;
            workout_id?: number;
            queue?: unknown;
          } | null;
          if (
            !stored ||
            ![1, 2, 3].includes(stored.schema_version ?? 0) ||
            stored.user_id !== userId ||
            stored.workout_id !== workoutId ||
            !Array.isArray(stored.queue) ||
            stored.queue.length === 0
          )
            continue;
          const queueKey = activeWorkoutQueueStorageKey(userId, workoutId);
          pendingKeys.add(queueKey);
          pendingKeys.add(`${queueKey}:v3`);
          pendingKeys.add(protectedWorkoutQueueStorageKey(userId, workoutId));
          for (const pointerKey of [
            activeWorkoutPointerStorageKey(userId),
            protectedWorkoutPointerStorageKey(userId),
          ]) {
            if (localStorage.getItem(pointerKey) === String(workoutId)) pendingKeys.add(pointerKey);
          }
        } catch {
          // Invalid local records cannot be recovered as an active workout.
        }
      }
    }
    for (const key of keys) {
      if (
        key &&
        !pendingKeys.has(key) &&
        key !== LEGACY_AUTH_CANARY_KEY &&
        key !== retainedHydrationKey &&
        key !== (pendingUserId ? quickWeightKey(pendingUserId) : null) &&
        key !== (preserveId ? INTERVAL_STORAGE_PREFIX + preserveId : null) &&
        key !== (pendingUserId ? INTERVAL_STORAGE_PREFIX + pendingUserId : null) &&
        key !== (preserveId ? activeWorkoutPointerStorageKey(preserveId) : null) &&
        key !== (preserveId ? protectedWorkoutPointerStorageKey(preserveId) : null) &&
        !preservedPrefixes.some((prefix) => key.startsWith(prefix)) &&
        (SENSITIVE_LOCAL_STORAGE_EXACT_KEYS.some((candidate) => candidate === key) ||
          sensitiveLocalStoragePrefixes.some((prefix) => key.startsWith(prefix)))
      ) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Storage is optional in restrictive webviews.
  }

  void resetHydrationFences(retainedHydrationKey).catch(() => undefined);

  try {
    const retainedKey = pendingUserId
      ? `${HYDRATION_PENDING_SESSION_PREFIX}${pendingUserId}`
      : null;
    const keys = Array.from({ length: sessionStorage.length }, (_, index) =>
      sessionStorage.key(index),
    );
    for (const key of keys) {
      if (
        key?.startsWith(LEGACY_INTERVAL_PREFIX) &&
        key !== LEGACY_INTERVAL_PREFIX + pendingUserId
      ) {
        sessionStorage.removeItem(key);
      }
      if (key?.startsWith(HYDRATION_PENDING_SESSION_PREFIX) && key !== retainedKey) {
        sessionStorage.removeItem(key);
      }
    }
    sessionStorage.removeItem(AUTHENTICATED_USER_ID_STORAGE_KEY);
    for (const recoveryKey of [
      NUTRITION_IMPORT_RECOVERY_SESSION_KEY,
      NUTRITION_HISTORY_RECOVERY_SESSION_KEY,
    ]) {
      const savedImport = sessionStorage.getItem(recoveryKey);
      let retainImport = false;
      if (
        savedImport &&
        pendingUserId &&
        Number.isSafeInteger(pendingUserId) &&
        pendingUserId > 0
      ) {
        try {
          const parsed = JSON.parse(savedImport) as { userId?: unknown };
          retainImport = parsed.userId === String(pendingUserId);
        } catch {
          // Invalid records are cleared.
        }
      }
      if (!retainImport) sessionStorage.removeItem(recoveryKey);
    }
  } catch {
    // Storage is optional in restrictive webviews.
  }
}
