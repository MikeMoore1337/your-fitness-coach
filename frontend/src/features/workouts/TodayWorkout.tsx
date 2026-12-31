import { PublicWebLink } from '../../shared/navigation/PublicWebLink';
import './WorkoutFocus.css';
import { currentFirst, ExerciseOverview, setTarget, WorkoutSheet } from './WorkoutFocus';
import { PreviousSetDetails } from './PreviousSetDetails';
import {
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../app/AuthProvider';
import { api, ApiError } from '../../shared/api/client';
import type {
  ExerciseHistory,
  Workout,
  WorkoutScheduleItem,
  WorkoutSetHistory,
} from '../../shared/api/types';
import { haptic } from '../../shared/telegram/useTelegram';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { ContextualHelp } from '../../shared/ui/ContextualHelp';
import { AppThemeToggle } from '../../shared/ui/AppThemeToggle';
import { Icon } from '../../shared/ui/Icon';
import { glassProps } from '../../shared/ui/Glass';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import { TaskProgress } from '../../shared/ui/DataViz';
import {
  DisclosureIcon,
  Badge,
  Button,
  Card,
  CheckIcon,
  CloseIcon,
  IconButton,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../shared/ui/common';
import { readStorage, removeStorage, writeStorage } from '../../shared/storage';
import { SetTextInput } from './SetTextInput';
import { ExerciseGuideDialog } from '../exercises/ExerciseGuideDialog';
import { ExerciseMediaAsset } from '../exercises/ExerciseMediaAsset';
import {
  ACTIVE_WORKOUT_QUEUE_CHANGED_EVENT,
  activeWorkoutQueueKey,
  activeWorkoutRestKey,
  loadCurrentActiveWorkoutSnapshot,
  type ActiveWorkoutMutation,
  type ActiveWorkoutSetValues,
} from './activeWorkoutQueue';
import { legacyWorkoutRestStorageKey } from '../../shared/userScopedStorage';
import {
  acknowledgeRestPlan,
  activeRestJournalSession,
  beginMeasuredRest,
  loadRestJournal,
  listenToRestJournal,
  pendingRestSessions,
  restartMeasuredRest,
  markRestBackground,
  recoverRestAfterAbsence,
  syncRestJournal,
  updateMeasuredRest,
  toggleRestCountdown,
} from './restSessions';
import {
  canReplaceRemaining,
  hasWorkoutExecutionEvidence,
  WorkoutAdaptation,
} from './WorkoutAdaptation';
import { WorkoutCompletionSummary } from './WorkoutCompletionSummary';
import { PreviousWorkoutNote } from './PreviousWorkoutNote';
import { WorkoutRecovery } from './WorkoutRecovery';
import { WorkoutSetPlanEditor } from './WorkoutSetPlanEditor';
import { plural } from './progressFormat';
import { reconcileFinishedWorkout } from './finishWorkoutRecovery';
import { useActiveWorkoutQueue } from './useActiveWorkoutQueue';
import { ActiveWorkoutSyncContext } from './ActiveWorkoutSync';
import {
  useWorkoutFormDraft,
  type CompletedCardioDraft,
  type CompletedStrengthDraft,
  type SideDraft,
  type SidesDraft,
} from './workoutFormDrafts';
import { useRuntimeCapabilities } from '../../shared/runtime/runtime';
import { useOnlineStatus } from '../../shared/ui/OnlineStatus';
import { dateInputValue, formatCalendarDate } from '../../shared/dateTime';
import {
  productEventSurface,
  trackCoreProductEvent,
  trackGrowthEvent,
  trackProductEvent,
} from '../../shared/analytics/productEvents';
import {
  isPwaStandalone,
  isTelegramSurface,
  PWA_SAFE_UPDATE_EVENT,
} from '../../shared/pwa/pwaRuntime';
import { ProgressionGuidance, ProgressionSettings } from './ProgressionGuidance';
import { weekTypeLabels } from './weekTypes';
import { useScreenWakeLock } from './useScreenWakeLock';
import { AiCoachContextualEntry } from '../ai/AiCoachContextualEntry';
import { WarmupProposal } from './WarmupProposal';
import { PlateCalculator } from './PlateCalculator';
import { ExerciseSetupMemory } from './ExerciseSetupMemory';
import { ExerciseExecutionNote } from './ExerciseExecutionNote';
import { ExerciseNoteRecovery } from './ExerciseNoteRecovery';
import { noteIdentity } from './exerciseNoteQueue';
import { ActiveSessionSummary } from './ActiveSessionSummary';
import { boundSetHistory, previousCompletedSet } from './workoutSetHistory';
import {
  hasDecimalScale,
  isCompleteDecimalDraft,
  parseDecimalDraft,
} from '../../shared/numeric/decimalDraft';
import './SideWorkout.css';

type WorkoutSet = Workout['exercises'][number]['sets'][number];
type RirValue = NonNullable<WorkoutSet['rir']>;
type SetKind = NonNullable<WorkoutSet['set_kind']>;
type PlannedRole = NonNullable<WorkoutSet['planned_role']>;
type PlannedGroupKind = NonNullable<WorkoutSet['planned_group_kind']>;
type PreviousSetValues = {
  actual_reps: number | null | undefined;
  actual_weight: number | null | undefined;
  duration_minutes: number | null | undefined;
  distance_km: number | null | undefined;
};
type PreviousSetSource = Pick<
  WorkoutSet,
  'actual_reps' | 'actual_weight' | 'duration_minutes' | 'distance_km'
>;
type SetHistoryState = 'ready' | 'loading' | 'offline' | 'unavailable';

export function resolvePreviousSetValues(
  set: PreviousSetSource,
  pending?: Pick<ActiveWorkoutMutation, 'values'>,
): PreviousSetValues {
  if (pending) {
    return {
      actual_reps: pending.values.actual_reps,
      actual_weight: pending.values.actual_weight,
      duration_minutes: pending.values.duration_minutes,
      distance_km: pending.values.distance_km,
    };
  }
  return {
    actual_reps: set.actual_reps,
    actual_weight: set.actual_weight,
    duration_minutes: set.duration_minutes,
    distance_km: set.distance_km,
  };
}

const rirOptions: readonly { value: RirValue; label: string }[] = [
  { value: '0', label: '0 — больше не смог бы' },
  { value: '1', label: '1 — ещё примерно 1 повтор' },
  { value: '2', label: '2 — ещё примерно 2 повтора' },
  { value: '3', label: '3 — ещё примерно 3 повтора' },
  { value: '4+', label: '4+ — осталось много сил' },
];

export function formatWorkoutDuration(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function shouldCollapseCompletedExercise(
  sets: readonly { id: number; is_completed: boolean }[],
  hasPending: (setId: number) => boolean,
): boolean {
  return sets.length > 0 && sets.every((set) => set.is_completed && !hasPending(set.id));
}

export function formatSetResult(
  reps: number | null | undefined,
  weight: number | null | undefined,
): string | null {
  if (reps == null && weight == null) return null;
  if (weight == null) return `${reps} повт.`;
  if (reps == null) return `${weight} кг`;
  return `${weight} кг × ${reps}`;
}

function compactMeasurement(value: string) {
  const [load, reps] = value.split(' кг × ');
  return reps === undefined ? (
    value
  ) : (
    <>
      {load}
      <span className="sr-only"> кг</span> × {reps}
    </>
  );
}

export function formatCardioResult(
  durationMinutes: number | null | undefined,
  distanceKm: number | null | undefined,
): string | null {
  if (durationMinutes == null && distanceKm == null) return null;
  return [
    durationMinutes == null ? null : `${durationMinutes} мин`,
    distanceKm == null ? null : `${distanceKm} км`,
  ]
    .filter(Boolean)
    .join(' · ');
}

const plannedRoleLabels: Record<PlannedRole, string> = {
  warmup: 'Разминка',
  working: 'Рабочий подход',
  top: 'Тяжёлый подход',
  backoff: 'Облегчённый подход',
  drop: 'Подход со снижением веса',
  activation: 'Активация',
  mini_set: 'Мини-сет',
  cluster_member: 'Кластерный мини-сет',
};

const plannedGroupKindLabels: Record<PlannedGroupKind, string> = {
  sequence: 'Последовательность',
  superset: 'Суперсет',
  rest_pause: 'Rest-pause',
  myo_reps: 'Myo-reps',
  cluster: 'Кластер',
  drop_chain: 'Подход со снижением веса',
  circuit: 'Круг',
};

export function formatPlannedSetRole(role: WorkoutSet['planned_role']): string | null {
  return role ? plannedRoleLabels[role] : null;
}

export function formatPlannedGroupKind(kind: WorkoutSet['planned_group_kind']): string | null {
  return kind ? plannedGroupKindLabels[kind] : null;
}

function changedPlanText(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  const plan = value as {
    load_target?: { kind?: string; value?: number };
    rep_target?: { kind?: string; value?: number };
  };
  if (plan.load_target?.kind !== 'absolute' || plan.rep_target?.kind !== 'exact') return null;
  if (typeof plan.load_target.value !== 'number' || typeof plan.rep_target.value !== 'number')
    return null;
  return `${plan.load_target.value} кг · ${plan.rep_target.value} повторов`;
}

function focusWorkoutControl(
  row: HTMLDivElement | null,
  field: 'weight' | 'reps' | 'distance' | 'rir' | 'done',
) {
  if (field === 'rir') {
    row
      ?.querySelector<HTMLElement>('.active-workout-rir__options button')
      ?.focus({ preventScroll: true });
    return;
  }
  const control = row?.querySelector<HTMLElement>(`[data-workout-field="${field}"]`);
  control?.focus();
}

function editingWorkoutField(): boolean {
  return (
    document.activeElement?.matches(
      '.active-workout-set input, .active-workout-set select, .active-workout-set textarea',
    ) ?? false
  );
}

function formatWorkoutNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, '');
}

function RirContextualHelp({ inline = false } = {}) {
  const [open, setOpen] = useState(false);
  const description = (
    <p>
      Повторы в запасе — субъективная оценка того, сколько качественных повторов вы ещё могли бы
      выполнить после подхода. Поле необязательное: отсутствие оценки не равно нулю.
    </p>
  );
  if (inline)
    return (
      <>
        <button
          type="button"
          className="rir-info"
          aria-label="Справка о повторах в запасе"
          onClick={() => setOpen(true)}
        >
          Запас <Icon name="info" size={16} />
        </button>
        {open && (
          <WorkoutSheet title="Повторы в запасе" onClose={() => setOpen(false)}>
            {description}
            <PublicWebLink
              className="contextual-help__link"
              path="/knowledge/training/repetitions-in-reserve"
            >
              Подробнее на сайте <Icon name="external-link" size={16} />
            </PublicWebLink>
          </WorkoutSheet>
        )}
      </>
    );
  return (
    <ContextualHelp
      articlePath="/knowledge/training/repetitions-in-reserve"
      summary="Что такое RIR?"
    >
      {description}
    </ContextualHelp>
  );
}

function RirSelector({
  compact = false,
  disabled,
  value,
  onChange,
  sideLabel,
}: {
  compact?: boolean;
  disabled: boolean;
  value: RirValue | null;
  onChange: (value: RirValue | null) => void;
  sideLabel?: string;
}) {
  return (
    <fieldset className={`active-workout-rir${compact ? ' active-workout-rir--quick' : ''}`}>
      <legend>
        {compact ? (
          <>
            <span className="sr-only">Повторы в запасе</span>
            <RirContextualHelp inline />
          </>
        ) : (
          'Повторы в запасе'
        )}
      </legend>
      <div className="active-workout-rir__options">
        {rirOptions.map((option) => (
          <button
            type="button"
            disabled={disabled}
            aria-label={sideLabel ? `${sideLabel}: ${option.label}` : option.label}
            aria-pressed={value === option.value}
            data-yfc-choice="compact"
            className={value === option.value ? 'is-selected' : ''}
            key={option.value}
            onClick={() => onChange(value === option.value ? null : option.value)}
          >
            {option.value}
          </button>
        ))}
      </div>
      {!compact && <RirContextualHelp />}
    </fieldset>
  );
}

function WorkoutSetHelpers({
  disabled,
  weight,
  workoutId,
  workoutExerciseId,
  targetSetId,
  exerciseTitle,
  hasWarmupRows,
}: {
  disabled: boolean;
  weight: string;
  workoutId: number;
  workoutExerciseId: number;
  targetSetId: number;
  exerciseTitle: string;
  hasWarmupRows: boolean;
}) {
  const [open, setOpen] = useState(false);

  return (
    <details
      className="active-workout-set__helpers"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="yfc-disclosure-summary">
        Разминка и блины
        <DisclosureIcon />
      </summary>
      <div className="active-workout-set__helpers-body">
        <div className="active-workout-helper-block">
          <div>
            <strong>Разминочные подходы</strong>
            <p>Расчёт от рабочего веса. Вы сможете изменить предложение перед добавлением.</p>
          </div>
          <WarmupProposal
            disabled={disabled}
            exerciseTitle={exerciseTitle}
            hasWarmupRows={hasWarmupRows}
            targetSetId={targetSetId}
            workoutExerciseId={workoutExerciseId}
            workoutId={workoutId}
            workingWeight={weight}
          />
        </div>

        <div className="active-workout-helper-block">
          <div>
            <strong>Блины на сторону</strong>
            <p>Подберите доступные блины для целевого веса; журнал и прогресс не меняются.</p>
          </div>
          <PlateCalculator disabled={disabled} initialTargetWeight={weight} />
        </div>
      </div>
    </details>
  );
}

function ExerciseHistoryContext({ exerciseId, enabled }: { exerciseId: number; enabled: boolean }) {
  const history = useQuery({
    queryKey: ['workout', 'exercise-history', exerciseId],
    queryFn: () => api<ExerciseHistory>(`/api/v1/programs/exercises/${exerciseId}/history`),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
  if (!enabled || history.isError) return null;
  if (history.isPending) {
    return (
      <p className="active-workout-history active-workout-history--loading" role="status">
        Загружаем последний результат…
      </p>
    );
  }
  const session = history.data?.recent_sessions?.[0];
  const result = session?.sets.find(
    (set) => set.pr_eligible && (set.load_kg != null || set.reps != null),
  );
  const estimated = history.data?.estimated_1rm;
  if (!result && !estimated) return null;
  return (
    <aside className="active-workout-history" aria-label="Контекст упражнения">
      <div>
        <span>Последний рабочий результат</span>
        <strong>
          {result ? formatSetResult(result.reps, result.load_kg) : 'Нет рабочего подхода'}
        </strong>
      </div>
      {estimated && (
        <div>
          <span>Расчётный максимум на 1 повтор</span>
          <strong>{formatWorkoutNumber(estimated.value_kg)} кг</strong>
        </div>
      )}
    </aside>
  );
}

function WorkoutDuration({ startedAt, completedAt }: { startedAt: string; completedAt?: string }) {
  const [now, setNow] = useState(() => Date.now());
  const startTime = new Date(startedAt).getTime();
  const endTime = completedAt ? new Date(completedAt).getTime() : now;
  const elapsedSeconds = Number.isFinite(startTime)
    ? Math.max(0, Math.floor((endTime - startTime) / 1000))
    : 0;

  useEffect(() => {
    if (completedAt) return;
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [completedAt]);

  return (
    <span className="active-workout-duration" role="timer" aria-label="Длительность тренировки">
      {formatWorkoutDuration(elapsedSeconds)}
    </span>
  );
}

function parseSetWeight(draft: string) {
  if (!draft.trim()) return { value: null, error: null };
  const value = parseDecimalDraft(draft);
  if (value == null) return { value: null, error: 'Введите вес числом' };
  if (!hasDecimalScale(draft, 2)) return { value: null, error: 'До двух знаков после запятой' };
  if (value < 0 || value > 99999999.99)
    return { value: null, error: 'Укажите вес от 0 до 99 999 999,99 кг' };
  return { value, error: null };
}

function WorkoutSetRow({
  extrasHost,
  selectRow,
  exerciseMenu,
  exerciseHistory,
  syncConflict,
  exerciseId,
  set,
  setPosition,
  setTotal,
  target,
  firstRecorded,
  guide,
  more,
  disabled,
  isCurrent,
  previousResult,
  previousValues,
  previousSetNumber,
  previousPending,
  pastHistory,
  historyState,
  restSeconds,
  userId,
  workoutId,
  workoutExerciseId,
  exerciseTitle,
  hasWarmupRows,
  pending,
  durable,
  syncing,
  syncFailed,
  exerciseNote,
  onEditPlan,
  onConfirmed,
  enqueue,
}: {
  extrasHost?: HTMLDivElement | null;
  selectRow?: () => void;
  exerciseMenu?: { open: boolean; close: () => void; count: number };
  exerciseHistory?: { open: boolean; close: () => void; results: ReactNode };
  syncConflict: boolean;
  exerciseId: number;
  set: WorkoutSet;
  setPosition: number;
  setTotal: number;
  target: string;
  firstRecorded: boolean;
  guide: ReactNode;
  more: ReactNode;
  disabled: boolean;
  isCurrent: boolean;
  previousResult: string | null;
  previousValues?: PreviousSetValues;
  previousSetNumber?: number;
  previousPending: boolean;
  pastHistory?: WorkoutSetHistory['sets'][number];
  historyState: SetHistoryState;
  restSeconds: number;
  userId?: number;
  workoutId: number;
  workoutExerciseId: number;
  exerciseTitle: string;
  hasWarmupRows: boolean;
  pending?: ActiveWorkoutMutation;
  durable: boolean;
  syncing: boolean;
  syncFailed: boolean;
  exerciseNote?: ReactNode;
  onEditPlan?: () => void;
  onConfirmed: () => void;
  enqueue: (
    setId: number,
    serverVersion: number,
    values: ActiveWorkoutSetValues,
    immediate?: boolean,
    completing?: boolean,
  ) => Promise<boolean>;
}) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const timed = (pending?.values.hold_seconds ?? set.hold_seconds) != null;
  const completed = pending?.values.is_completed ?? set.is_completed;
  const { restored, remember } = useWorkoutFormDraft(set, completed);
  const saved = restored?.kind === 'strength' ? restored : null;
  const [localOnly, setLocalOnly] = useState(!completed && !!saved);
  const [reps, setReps] = useState<string>(
    saved?.values.reps ??
      String(
        pending?.values.hold_seconds ??
          set.hold_seconds ??
          pending?.values.actual_reps ??
          set.actual_reps ??
          '',
      ),
  );
  const [weight, setWeight] = useState<string>(
    saved?.values.weight ?? String(pending?.values.actual_weight ?? set.actual_weight ?? ''),
  );
  const [showWeightError, setShowWeightError] = useState(saved?.showError ?? false);
  const weightError = showWeightError ? parseSetWeight(weight).error : null;
  const weightErrorId = useId();
  const [rir, setRir] = useState<RirValue | null>(
    saved ? saved.values.rir : (pending?.values.rir ?? set.rir ?? null),
  );
  const [setKind, setSetKind] = useState<SetKind>(
    saved?.values.setKind ?? pending?.values.set_kind ?? set.set_kind ?? 'working',
  );
  const [reachedFailure, setReachedFailure] = useState(
    saved?.values.reachedFailure ?? pending?.values.reached_failure ?? set.reached_failure ?? false,
  );
  const { confirm } = useFeedback();
  const [editingCompleted, setEditingCompleted] = useState(!!saved?.original);
  const editingCompletedSnapshot = useRef<CompletedStrengthDraft | null>(saved?.original ?? null);
  const [completing, setCompleting] = useState(false);
  const completionInFlight = useRef(false);
  const completionFeedbackPlayed = useRef(completed);
  const reopenInFlight = useRef(false);
  const retryCompletion = syncFailed && pending?.values.is_completed;
  const [justConfirmed, setJustConfirmed] = useState(false);
  const editing = useRef(false);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const serverVersion = set.version ?? 1;
  const [includeReps, setIncludeReps] = useState(false);
  const [undo, setUndo] = useState<{
    weight: string;
    reps: string;
    localOnly: boolean;
    error: boolean;
  }>();
  const canPrefillReps = !timed && reps === '' && previousValues?.actual_reps != null;
  const canPrefillWeight = weight === '' && previousValues?.actual_weight != null;
  const canPrefill =
    isCurrent &&
    !disabled &&
    !completed &&
    previousResult !== null &&
    (canPrefillReps || canPrefillWeight);
  const canRepeatAndComplete = canPrefill && canPrefillReps && canPrefillWeight;
  const hasCompletePrevious =
    previousResult !== null &&
    previousValues?.actual_reps != null &&
    previousValues.actual_weight != null;
  const repeatPrevious = () => {
    if (!canRepeatAndComplete || completing) return;
    const nextReps = String(previousValues!.actual_reps);
    const nextWeight = String(previousValues!.actual_weight);
    editing.current = true;
    setReps(nextReps);
    setWeight(nextWeight);
    void enqueueSave({ reps: nextReps, weight: nextWeight, completed: true }, true);
    trackProductEvent({
      name: 'previous_set_reuse_used',
      surface: productEventSurface(),
    });
  };
  const past =
    historyState === 'ready' && pastHistory?.history_status === 'matched'
      ? pastHistory.previous_workout
      : null;
  const pastResult = past?.sides
    ? sideHistoryText(past.sides)
    : past
      ? past.hold_seconds != null
        ? `${past.hold_seconds} с`
        : formatSetResult(past.actual_reps, past.actual_weight)
      : null;
  const canPrefillPast =
    isCurrent &&
    !disabled &&
    !completed &&
    past != null &&
    !past.sides &&
    ((!timed && reps === '' && past.actual_reps != null) ||
      (weight === '' && past.actual_weight != null));
  const pastMessage = {
    offline: 'История недоступна без сети',
    loading: 'Обновляем историю…',
    unavailable: 'История временно недоступна',
    ready: pastResult ?? 'Нет прошлого результата',
  }[historyState];
  const completedFieldsDisabled = disabled || completing || (completed && !editingCompleted);

  const canStartRest = (nextSetKind: SetKind, nextCompleted: boolean) =>
    nextCompleted &&
    nextSetKind === 'working' &&
    set.planned_role !== 'warmup' &&
    set.planned_role !== 'activation';

  const enqueueSave = async (
    next: Partial<{
      reps: string;
      weight: string;
      rir: RirValue | null;
      setKind: SetKind;
      reachedFailure: boolean;
      completed: boolean;
    }>,
    immediate = false,
    startRest = immediate,
  ) => {
    if (completionInFlight.current) return false;
    const parsedWeight = parseSetWeight(next.weight ?? weight);
    if (parsedWeight.error) {
      if (immediate) {
        setShowWeightError(true);
        focusWorkoutControl(rowRef.current, 'weight');
      }
      return false;
    }
    const nextReps = next.reps ?? reps;
    if (timed && (!/^\d{1,4}$/.test(nextReps) || Number(nextReps) < 1 || Number(nextReps) > 3600))
      return false;
    const nextRir = next.rir === undefined ? rir : next.rir;
    const nextSetKind = next.setKind ?? setKind;
    const nextReachedFailure = next.reachedFailure ?? reachedFailure;
    const nextCompleted = next.completed ?? completed;
    setUndo(undefined);
    setLocalOnly(false);
    if (immediate) {
      completionInFlight.current = true;
      setCompleting(true);
    }
    try {
      const accepted = await enqueue(
        set.id,
        serverVersion,
        {
          ...(timed ? { hold_seconds: Number(nextReps) } : {}),
          actual_reps: timed || nextReps === '' ? null : Number(nextReps),
          actual_weight: parsedWeight.value,
          rir: nextRir,
          set_kind: nextSetKind,
          reached_failure: nextReachedFailure,
          is_completed: nextCompleted,
        },
        immediate,
        immediate && startRest && nextCompleted,
      );
      if (accepted && immediate && !nextCompleted) completionFeedbackPlayed.current = false;
      if (accepted && immediate && startRest && nextCompleted) {
        haptic('success');
        if (!completionFeedbackPlayed.current) {
          completionFeedbackPlayed.current = true;
          setJustConfirmed(true);
          onConfirmed();
        }
      }
      if (accepted && immediate && startRest && canStartRest(nextSetKind, nextCompleted)) {
        // Persist measured rest before the UI event so freeze/resume cannot leave a bare deadline.
        const started = userId
          ? beginMeasuredRest(userId, workoutId, set.id, restSeconds, Date.now())
          : null;
        if (started) {
          window.dispatchEvent(
            new CustomEvent('fit:rest', {
              detail: {
                workoutId,
                setId: set.id,
                seconds: restSeconds,
                deadline: started.deadline,
              },
            }),
          );
        }
      }
      return accepted;
    } finally {
      if (immediate) {
        completionInFlight.current = false;
        setCompleting(false);
      }
    }
  };

  const beginEditingCompleted = () => {
    if (disabled || completing || !completed) return;
    editingCompletedSnapshot.current = {
      reps,
      weight,
      rir,
      setKind,
      reachedFailure,
    };
    editing.current = true;
    setEditingCompleted(true);
  };

  const cancelEditingCompleted = () => {
    const snapshot = editingCompletedSnapshot.current;
    setShowWeightError(false);
    if (snapshot) {
      setReps(snapshot.reps);
      setWeight(snapshot.weight);
      setRir(snapshot.rir);
      setSetKind(snapshot.setKind);
      setReachedFailure(snapshot.reachedFailure);
    }
    editing.current = false;
    editingCompletedSnapshot.current = null;
    setEditingCompleted(false);
  };

  const saveCompletedEdits = async () => {
    if (disabled || completing || !editingCompleted || !completed) return;
    editing.current = true;
    const accepted = await enqueueSave(
      {
        reps,
        weight,
        rir,
        setKind,
        reachedFailure,
        completed: true,
      },
      true,
      false,
    );
    if (accepted) {
      editingCompletedSnapshot.current = null;
      setEditingCompleted(false);
    }
  };

  const requestReopen = async () => {
    if (disabled || completing || reopenInFlight.current || !completed) return;
    reopenInFlight.current = true;
    try {
      const approved = await confirm({
        title: 'Вернуть подход в работу?',
        message: `Вернуть подход ${set.set_number} в работу? Статус изменится на „Не завершён“. Сохранённые результаты останутся.`,
        confirmText: 'Вернуть в работу',
        danger: false,
      });
      if (!approved) return;
      editing.current = true;
      const accepted = await enqueueSave({ completed: false }, true, false);
      if (accepted) {
        editingCompletedSnapshot.current = null;
        setEditingCompleted(false);
      }
    } finally {
      reopenInFlight.current = false;
    }
  };

  // An earlier autosave can be acknowledged before the first attempt to complete the set.
  // Read the latest draft on incoming updates without reapplying server data on each keystroke.
  const keepDraft = useEffectEvent(
    () => editingCompleted || (!completed && (localOnly || !!parseSetWeight(weight).error)),
  );
  useEffect(() => {
    remember(
      keepDraft() && !completing
        ? {
            kind: 'strength',
            values: { reps, weight, rir, setKind, reachedFailure },
            original: editingCompletedSnapshot.current,
            showError: showWeightError,
          }
        : null,
    );
  });
  useEffect(() => {
    if (keepDraft()) return;
    if (pending) {
      if (editing.current) return;
      setReps(
        String(pending.values.hold_seconds ?? set.hold_seconds ?? pending.values.actual_reps ?? ''),
      );
      setWeight(String(pending.values.actual_weight ?? ''));
      setRir(pending.values.rir ?? set.rir ?? null);
      setSetKind(pending.values.set_kind ?? set.set_kind ?? 'working');
      setReachedFailure(pending.values.reached_failure ?? set.reached_failure ?? false);
    } else {
      if (editing.current) {
        editing.current = false;
        return;
      }
      setReps(String(set.hold_seconds ?? set.actual_reps ?? ''));
      setWeight(String(set.actual_weight ?? ''));
      setRir(set.rir ?? null);
      setSetKind(set.set_kind ?? 'working');
      setReachedFailure(set.reached_failure ?? false);
    }
  }, [
    pending,
    set.hold_seconds,
    set.actual_reps,
    set.actual_weight,
    set.is_completed,
    set.reached_failure,
    set.rir,
    set.set_kind,
  ]);

  const compactResult = completed && !editingCompleted && !retryCompletion;
  const history = (
    <>
      <div
        className="active-workout-set__history"
        role="group"
        aria-label={`История подхода ${set.set_number}`}
      >
        <div className="active-workout-set__history-row">
          <span>
            <b>Предыдущий сегодня</b>
            <small>
              {previousSetNumber == null
                ? 'В этом упражнении'
                : `Подход ${previousSetNumber} · ${previousPending ? (durable ? 'сохранён на устройстве' : 'не синхронизирован') : 'завершён'}`}
            </small>
          </span>
          {canRepeatAndComplete && previousResult ? (
            <PreviousSetDetails
              edit={() => {
                setHistoryOpen(false);
                exerciseHistory?.close();
                requestAnimationFrame(() => focusWorkoutControl(rowRef.current, 'weight'));
              }}
              format={formatSetResult}
              exerciseId={exerciseId}
              title={exerciseTitle}
              position={setPosition}
              total={setTotal}
              result={previousResult}
              repeat={repeatPrevious}
              disabled={completing}
            />
          ) : (
            <strong className="active-workout-sides__history-value">
              {previousResult ?? 'Нет завершённого подхода'}
            </strong>
          )}
        </div>
        <div className="active-workout-set__history-row">
          <span>
            <b>Прошлая тренировка</b>
            <small>
              {past
                ? `Этот подход · №${past.set_number} · ${formatCalendarDate(past.performed_on, { day: '2-digit', month: '2-digit', year: 'numeric' })}`
                : 'Этот подход'}
            </small>
            {past && <small>Справочно: тип недели может отличаться</small>}
          </span>
          <strong className="active-workout-sides__history-value">{pastMessage}</strong>
        </div>
      </div>
      {isCurrent && !completed && (
        <div className="active-workout-set__prefill-actions active-workout-set__prefill-actions--history">
          <button
            className="active-workout-set__prefill"
            disabled={!canPrefill || completing}
            type="button"
            onClick={() => {
              const nextReps = canPrefillReps ? String(previousValues?.actual_reps) : reps;
              const nextWeight = canPrefillWeight ? String(previousValues?.actual_weight) : weight;
              editing.current = true;
              setHistoryOpen(false);
              exerciseHistory?.close();
              if (selectRow) setUndo({ weight, reps, localOnly, error: showWeightError });
              setLocalOnly(true);
              setReps(nextReps);
              setWeight(nextWeight);
              trackProductEvent({
                name: 'previous_set_reuse_used',
                surface: productEventSurface(),
              });
            }}
          >
            Подставить предыдущий подход сегодня
          </button>
          <button
            className="active-workout-set__prefill"
            disabled={!canPrefillPast || completing}
            type="button"
            onClick={() => {
              if (!past) return;
              setHistoryOpen(false);
              exerciseHistory?.close();
              const nextReps =
                !timed && reps === '' && past.actual_reps != null ? String(past.actual_reps) : reps;
              const nextWeight =
                weight === '' && past.actual_weight != null ? String(past.actual_weight) : weight;
              editing.current = true;
              setReps(nextReps);
              setWeight(nextWeight);
              if (selectRow) {
                setUndo({ weight, reps, localOnly, error: showWeightError });
                setLocalOnly(true);
              } else void enqueueSave({ reps: nextReps, weight: nextWeight });
            }}
          >
            Подставить из прошлой тренировки
          </button>
        </div>
      )}
    </>
  );
  const sourceButton = (
    label: string,
    source: { actual_weight?: number | null; actual_reps?: number | null } | null | undefined,
  ) => {
    const load = source?.actual_weight;
    if (load == null) return null;
    const count = source?.actual_reps;
    return (
      <button
        type="button"
        aria-label={`${label} ${String(load).replace('.', ',')} кг${includeReps && count != null ? ' × ' + count : ''}`}
        disabled={disabled || completing || (includeReps && count == null)}
        onClick={() => {
          setUndo({ weight, reps, localOnly, error: showWeightError });
          editing.current = true;
          setLocalOnly(true);
          setWeight(String(load).replace('.', ','));
          setShowWeightError(false);
          if (includeReps && count != null) setReps(String(count));
          if (source === previousValues)
            trackProductEvent({ name: 'previous_set_reuse_used', surface: productEventSurface() });
        }}
      >
        <span>{source === previousValues ? `Подход ${previousSetNumber} сегодня` : label}</span>
        <strong>
          <Icon name="move-down" size={16} />
          {String(load).replace('.', ',')} кг{includeReps && count != null ? ` × ${count}` : ''}
        </strong>
      </button>
    );
  };
  const todaySource = sourceButton(`Сегодня · подход ${previousSetNumber}`, previousValues);
  const pastSource = sourceButton('Прошлая тренировка', past?.sides ? null : past);
  const step = (field: 'weight' | 'reps', direction: 1 | -1) => {
    if (!selectRow || editingCompleted) return null;
    const load = field === 'weight';
    const value = load ? parseSetWeight(weight).value : Number(reps);
    return (
      <button
        type="button"
        className="set-adjust"
        disabled={completedFieldsDisabled || (load && !!parseSetWeight(weight).error)}
        aria-label={`${direction === 1 ? 'Увеличить' : 'Уменьшить'} ${load ? 'вес' : 'повторы'}`}
        onClick={() => {
          const next = String(
            Math.max(
              load ? 0 : 1,
              Math.round(((value ?? 0) + direction * (load ? 2.5 : 1)) * 100) / 100,
            ),
          ).replace('.', ',');
          editing.current = true;
          if (load) setWeight(next);
          else setReps(next);
          if (!editingCompleted) void enqueueSave({ [field]: next });
        }}
      >
        <Icon name={direction === 1 ? 'plus' : 'minus'} size={16} />
      </button>
    );
  };
  const result = formatSetResult(
    reps === '' ? null : Number(reps),
    weight === '' ? null : parseSetWeight(weight).value,
  )?.replace('.', ',');
  const controls = (
    <>
      <div className={`active-workout-set__controls${isCurrent ? ' has-rir' : ''}`}>
        <div className="active-workout-input">
          <span>Вес, кг</span>
          {weightError && (
            <small id={weightErrorId} className="ui-field__error" role="alert">
              {weightError}
            </small>
          )}
          <div className="set-stepper">
            {step('weight', -1)}
            <input
              placeholder="—"
              data-workout-field="weight"
              disabled={completedFieldsDisabled}
              aria-label={`Вес, ${exerciseTitle}, подход ${set.set_number}`}
              aria-invalid={weightError ? true : undefined}
              aria-describedby={weightError ? weightErrorId : undefined}
              enterKeyHint="next"
              inputMode="decimal"
              type="text"
              min="0"
              step="0.01"
              value={weight}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  focusWorkoutControl(rowRef.current, 'reps');
                }
              }}
              onChange={(event) => {
                const nextWeight = event.target.value;
                editing.current = true;
                setWeight(nextWeight);
                if (showWeightError && !parseSetWeight(nextWeight).error) setShowWeightError(false);
                if (!editingCompleted) enqueueSave({ weight: nextWeight });
              }}
            />
            {step('weight', 1)}
          </div>
        </div>
        <div className="active-workout-input">
          <span>{timed ? 'Время, с' : 'Повторы'}</span>
          <div className="set-stepper">
            {step('reps', -1)}
            <input
              placeholder="—"
              data-workout-field="reps"
              disabled={completedFieldsDisabled}
              aria-label={`${timed ? 'Длительность в секундах' : 'Повторы'}, ${exerciseTitle}, подход ${set.set_number}`}
              enterKeyHint="done"
              inputMode="numeric"
              type="number"
              min={timed ? 1 : 0}
              max={timed ? 3600 : undefined}
              step="1"
              value={reps}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  focusWorkoutControl(rowRef.current, 'rir');
                }
              }}
              onChange={(event) => {
                const nextReps = event.target.value;
                editing.current = true;
                setReps(nextReps);
                if (!editingCompleted) enqueueSave({ reps: nextReps });
              }}
            />
            {step('reps', 1)}
          </div>
        </div>
        {isCurrent && (
          <div className="active-workout-set__rir-row">
            <RirSelector
              compact
              disabled={completedFieldsDisabled}
              value={rir}
              onChange={(nextRir) => {
                editing.current = true;
                setRir(nextRir);
                if (!editingCompleted) enqueueSave({ rir: nextRir });
              }}
            />
          </div>
        )}
        {!editingCompleted && !compactResult && (
          <>
            <Button
              type="button"
              disabled={disabled || completing || (completed && !retryCompletion)}
              aria-busy={completing || undefined}
              aria-label={`${completing ? 'Сохраняем…' : retryCompletion ? 'Повторить сохранение' : completed ? 'Выполнен' : 'Завершить'}: ${exerciseTitle}, подход ${set.set_number}`}
              aria-pressed={completed}
              className="active-workout-set__done"
              data-workout-field="done"
              variant={completed ? 'secondary' : 'primary'}
              onClick={(event) => {
                if (event.detail > 1) return;
                const nextCompleted = retryCompletion || !completed;
                editing.current = true;
                enqueueSave({ completed: nextCompleted }, true);
              }}
            >
              {completing ? (
                'Сохраняем…'
              ) : retryCompletion ? (
                'Повторить сохранение'
              ) : completed ? (
                <>
                  <CheckIcon /> Готово
                </>
              ) : (
                <>
                  <CheckIcon /> {selectRow && result ? `Завершить · ${result}` : 'Завершить подход'}
                </>
              )}
            </Button>
            {isCurrent && !completed && hasCompletePrevious && (
              <button
                className="active-workout-set__repeat"
                type="button"
                disabled={!canRepeatAndComplete || completing}
                aria-label={`Повторить и записать Сегодня · подход ${previousSetNumber} · ${previousResult?.replace('.', ',')}. Завершить подход ${set.set_number}, ${exerciseTitle}`}
                onClick={() => {
                  repeatPrevious();
                }}
              >
                <Icon name="sync" size={16} />
                <span>
                  Повторить и записать
                  <br />
                  <small>
                    Сегодня · подход {previousSetNumber} · {previousResult?.replace('.', ',')}
                  </small>
                </span>
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
  const advanced = (
    <details className="active-workout-set__advanced" open={editingCompleted || undefined}>
      <summary className="yfc-disclosure-summary">
        Дополнительно
        <DisclosureIcon />
      </summary>
      <div className="active-workout-set__advanced-body">
        <label className="active-workout-advanced-field">
          <span>Вид подхода</span>
          <select
            disabled={completedFieldsDisabled}
            value={setKind}
            onChange={(event) => {
              const nextSetKind = event.target.value as SetKind;
              editing.current = true;
              setSetKind(nextSetKind);
              if (!editingCompleted) enqueueSave({ setKind: nextSetKind });
            }}
          >
            <option value="working">Рабочий подход</option>
            <option value="warmup">Разминочный подход</option>
            <option value="drop">Подход со снижением веса</option>
          </select>
        </label>

        {!isCurrent && (
          <RirSelector
            disabled={disabled || completing}
            value={rir}
            onChange={(nextRir) => {
              editing.current = true;
              setRir(nextRir);
              // Completed sets allow quick metadata edits without reopening the set.
              // Keep the explicit completed state and do not start a second rest period.
              if (!editingCompleted) void enqueueSave({ rir: nextRir }, false, false);
            }}
          />
        )}

        <label className="active-workout-failure">
          <input
            type="checkbox"
            disabled={disabled || completing}
            checked={reachedFailure}
            onChange={(event) => {
              const nextReachedFailure = event.target.checked;
              editing.current = true;
              setReachedFailure(nextReachedFailure);
              if (!editingCompleted) {
                void enqueueSave({ reachedFailure: nextReachedFailure }, false, false);
              }
            }}
          />
          <span>Подход до отказа</span>
        </label>
        {setKind === 'drop' && (
          <p className="active-workout-advanced-note">
            Подход со снижением веса — дополнительный подход с уменьшенной нагрузкой без
            полноценного отдыха.
          </p>
        )}
      </div>
    </details>
  );
  const completedActions = (
    <>
      {completed && (
        <div
          className="active-workout-set__completed-actions app-action-group"
          aria-label="Управление выполненным подходом"
        >
          {editingCompleted ? (
            <>
              <Button
                type="button"
                disabled={disabled || completing}
                data-workout-action="cancel-edit-completed"
                variant="ghost"
                onClick={cancelEditingCompleted}
              >
                Отмена
              </Button>
              <Button
                type="button"
                disabled={disabled || completing}
                data-workout-action="save-edit-completed"
                variant="secondary"
                onClick={() => void saveCompletedEdits()}
              >
                Сохранить
              </Button>
            </>
          ) : (
            <Button
              type="button"
              disabled={disabled || completing}
              aria-label="Редактировать"
              data-workout-action="edit-completed"
              variant="ghost"
              onClick={beginEditingCompleted}
            >
              <Icon name="edit" size={16} /> Изменить
            </Button>
          )}
          {!editingCompleted && (
            <Button
              type="button"
              disabled={disabled || completing}
              aria-label="Вернуть в работу"
              title="Вернуть в работу"
              data-workout-action="reopen-completed"
              variant="secondary"
              onClick={() => void requestReopen()}
            >
              <Icon name="confidence-stale" size={20} />
            </Button>
          )}
        </div>
      )}
    </>
  );

  const extras = (
    <div className="strength-set__extras">
      {isCurrent && (
        <div className="active-workout-set__contextual-help">
          <RirContextualHelp />
        </div>
      )}

      {isCurrent && exerciseNote}

      {!selectRow && onEditPlan && !completed && (
        <Button type="button" variant="secondary" disabled={disabled} onClick={onEditPlan}>
          Изменить план подхода
        </Button>
      )}

      {isCurrent && set.set_kind !== 'warmup' && set.planned_role !== 'warmup' && (
        <WorkoutSetHelpers
          disabled={disabled || completing}
          exerciseTitle={exerciseTitle}
          hasWarmupRows={hasWarmupRows}
          targetSetId={set.id}
          weight={weight}
          workoutExerciseId={workoutExerciseId}
          workoutId={workoutId}
        />
      )}
      {advanced}
    </div>
  );
  const classes = [
    'active-workout-set',
    isCurrent ? 'is-current' : '',
    completed ? 'is-completed' : '',
    'strength-set',
    selectRow ? 'compact-set' : '',
    compactResult ? 'is-compact-result' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const plannedRoleLabel = formatPlannedSetRole(set.planned_role);
  const plannedGroupLabel = formatPlannedGroupKind(set.planned_group_kind);

  return (
    <div
      ref={editingCompleted && completed ? undefined : rowRef}
      className={classes}
      data-workout-set-id={editingCompleted && completed ? undefined : set.id}
      data-motion-confirm={justConfirmed || undefined}
      aria-busy={syncing || undefined}
      aria-current={isCurrent ? 'step' : undefined}
      onAnimationEnd={(event) => {
        if (event.animationName === 'active-workout-set-confirm') setJustConfirmed(false);
      }}
    >
      {editingCompleted && completed ? (
        <WorkoutSheet title={`Изменить подход ${set.set_number}`} onClose={cancelEditingCompleted}>
          <div className="workout-edit" data-workout-set-id={set.id} ref={rowRef}>
            <strong>{exerciseTitle} · Выполнен</strong>
            {controls}
            {advanced}
            <p>Правка не отменит подход и не перезапустит отдых.</p>
            {completedActions}
          </div>
        </WorkoutSheet>
      ) : (
        <>
          {selectRow && (
            <button
              className="set-grid set-summary"
              data-workout-action="select-row"
              type="button"
              aria-label={`Подход ${set.set_number}, прошлая тренировка: ${pastMessage}, сегодня: ${result ?? target}`}
              aria-expanded={isCurrent || (compactResult && historyOpen)}
              onClick={() => (compactResult ? setHistoryOpen(!historyOpen) : selectRow())}
            >
              <span>{set.set_number}</span>
              <span>{compactMeasurement(pastResult?.replace('.', ',') ?? '—')}</span>
              <strong>{compactMeasurement(result ?? target)}</strong>
              {compactResult && (!pending || durable) ? (
                <CheckIcon />
              ) : (
                <Icon name={isCurrent ? 'chevron-up' : 'chevron-down'} size={16} />
              )}
            </button>
          )}
          {selectRow &&
            pending &&
            (completed || syncConflict || syncFailed || !durable || !navigator.onLine) && (
              <small role="status" className="active-workout-set__complete-label">
                {syncConflict
                  ? 'Конфликт данных'
                  : !durable
                    ? 'Не сохранено'
                    : syncFailed
                      ? 'Ошибка отправки'
                      : 'Сохранено на устройстве'}
              </small>
            )}
          {selectRow && isCurrent && (plannedRoleLabel || plannedGroupLabel) && (
            <div className="active-workout-set__roles sr-only">
              {plannedRoleLabel && <span>{plannedRoleLabel}</span>}
              {plannedGroupLabel && <span>{plannedGroupLabel}</span>}
            </div>
          )}
          {(!selectRow || isCurrent || retryCompletion || (compactResult && historyOpen)) && (
            <>
              {firstRecorded && compactResult && (
                <h4 className="workout-records-title">Записано сегодня</h4>
              )}
              <div className="strength-set__body">
                {selectRow && !completed && (todaySource || pastSource) && (
                  <div className="set-copy">
                    <div>
                      <strong>Подставить вес</strong>
                      <label>
                        <input
                          type="checkbox"
                          checked={includeReps}
                          onChange={(event) => setIncludeReps(event.target.checked)}
                        />{' '}
                        И повторы
                      </label>
                    </div>
                    <div>
                      {todaySource}
                      {pastSource}
                    </div>
                    {undo && (
                      <button
                        type="button"
                        disabled={completing}
                        onClick={() => {
                          setWeight(undo.weight);
                          setReps(undo.reps);
                          setShowWeightError(undo.error);
                          setLocalOnly(undo.localOnly);
                          setUndo(undefined);
                        }}
                      >
                        Отменить подстановку
                      </button>
                    )}
                  </div>
                )}
                {(!selectRow || compactResult) && (
                  <>
                    {(pending?.values.hold_seconds ?? set.hold_seconds) != null && (
                      <span>Удержание · {pending?.values.hold_seconds ?? set.hold_seconds} с</span>
                    )}
                    <div className="active-workout-set__head">
                      <div className="active-workout-set__identity">
                        {!isCurrent && (
                          <span className="active-workout-set__number">{set.set_number}</span>
                        )}
                        <div>
                          {compactResult ? (
                            <>
                              <strong>
                                {timed
                                  ? `${reps} с`
                                  : (formatSetResult(
                                      reps === '' ? null : Number(reps),
                                      weight === '' ? null : parseSetWeight(weight).value,
                                    )?.replace('.', ',') ?? 'Без значений')}
                              </strong>
                              <small>
                                {[
                                  rir != null && `RIR ${rir}`,
                                  reachedFailure && 'До отказа',
                                  setKind === 'warmup' && 'Разминка',
                                  setKind === 'drop' && 'Дроп-сет',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </small>
                            </>
                          ) : (
                            <>
                              <strong>
                                {isCurrent
                                  ? `Подход ${setPosition} из ${setTotal}`
                                  : `Подход ${set.set_number}`}
                              </strong>
                            </>
                          )}
                        </div>
                      </div>
                      {isCurrent && (
                        <span className="strength-set__rest">
                          <Icon name="timer" size={16} /> Отдых {restSeconds} с
                        </span>
                      )}
                      {(plannedRoleLabel || plannedGroupLabel) && (
                        <div className="active-workout-set__roles" aria-label="Структура подхода">
                          {plannedRoleLabel && (
                            <span className="active-workout-set__role">{plannedRoleLabel}</span>
                          )}
                          {plannedGroupLabel && (
                            <span className="active-workout-set__role active-workout-set__role--group">
                              {plannedGroupLabel}
                            </span>
                          )}
                        </div>
                      )}
                      {completed && (
                        <span className="active-workout-set__complete-label">
                          {compactResult ? (
                            <button
                              className="workout-recorded"
                              data-workout-field="done"
                              type="button"
                              disabled
                              aria-pressed="true"
                              aria-label={`Выполнен: ${exerciseTitle}, подход ${set.set_number}`}
                            >
                              {(!pending || durable) && <CheckIcon />}
                            </button>
                          ) : (
                            (!pending || durable) && <CheckIcon />
                          )}
                          {pending ? (
                            durable ? (
                              'Сохранено на устройстве'
                            ) : (
                              'Не сохранено'
                            )
                          ) : (
                            <span className="sr-only">Выполнен</span>
                          )}
                        </span>
                      )}
                    </div>
                    {completedActions}
                    {isCurrent && (
                      <div className="strength-set__compare">
                        <div>
                          План<strong>{timed ? `${set.hold_seconds} с` : target}</strong>
                        </div>
                        <div>
                          Прошлая тренировка
                          <strong className={!pastResult ? 'is-empty' : ''}>
                            {pastResult?.replace('.', ',').replace(' кг ×', ' ×') ??
                              (historyState === 'ready'
                                ? 'Нет результата'
                                : historyState === 'loading'
                                  ? 'Обновляем…'
                                  : historyState === 'offline'
                                    ? 'Без сети'
                                    : 'Недоступно')}
                          </strong>
                        </div>
                      </div>
                    )}
                    {!isCurrent && !compactResult && history}
                    {compactResult && (
                      <details className="workout-result-history">
                        <summary className="yfc-disclosure-summary">
                          История
                          <DisclosureIcon />
                        </summary>
                        {history}
                      </details>
                    )}
                  </>
                )}
                <div hidden={compactResult}>{controls}</div>
              </div>
              {isCurrent && !completed && (
                <>
                  {!selectRow && (
                    <div className="workout-tools">
                      {guide}
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        onClick={() => setHistoryOpen(true)}
                      >
                        История
                      </button>
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        onClick={() => setMoreOpen(true)}
                      >
                        Ещё <Icon name="chevron-down" size={16} />
                      </button>
                    </div>
                  )}
                  <WorkoutSheet
                    inline
                    open={historyOpen || !!exerciseHistory?.open}
                    title="История"
                    onClose={() => {
                      setHistoryOpen(false);
                      exerciseHistory?.close();
                    }}
                  >
                    {exerciseHistory?.results}
                    {history}
                    <ExerciseHistoryContext
                      enabled={!disabled && (historyOpen || !!exerciseHistory?.open)}
                      exerciseId={exerciseId}
                    />
                  </WorkoutSheet>
                  {(moreOpen || exerciseMenu?.open) && (
                    <WorkoutSheet
                      title={selectRow ? exerciseTitle : 'Ещё'}
                      onClose={() => {
                        setMoreOpen(false);
                        exerciseMenu?.close();
                      }}
                    >
                      <div
                        className={selectRow ? 'workout-more exercise-menu' : 'workout-more'}
                        onClick={() => {
                          setMoreOpen(false);
                          exerciseMenu?.close();
                        }}
                      >
                        {selectRow && (
                          <>
                            <p>
                              Подход {set.set_number} из {exerciseMenu?.count} · План {target}{' '}
                              {[plannedRoleLabel, plannedGroupLabel].filter(Boolean).join(' · ')}
                            </p>
                            <h3>Подход</h3>
                          </>
                        )}
                        {onEditPlan && (
                          <button type="button" disabled={disabled} onClick={onEditPlan}>
                            {selectRow ? (
                              <>
                                <Icon name="edit" size={20} />
                                Изменить план
                                <Icon name="chevron-right" size={16} />
                              </>
                            ) : (
                              'Изменить план подхода'
                            )}
                          </button>
                        )}
                        {more}
                      </div>
                    </WorkoutSheet>
                  )}
                </>
              )}
              {selectRow && isCurrent ? extrasHost && createPortal(extras, extrasHost) : extras}
            </>
          )}
        </>
      )}
    </div>
  );
}

type SideMode = 'per_side' | 'alternating';
type SideName = 'left' | 'right';
type SideFact = NonNullable<NonNullable<WorkoutSet['sides']>['left']>;

function sideDraft(value: SideFact | null | undefined): SideDraft {
  return {
    reps: value?.actual_reps == null ? '' : String(value.actual_reps),
    weight: value?.actual_weight == null ? '' : String(value.actual_weight),
    rir: value?.rir ?? null,
    failure: value?.reached_failure ?? null,
    completed: value?.is_completed ?? false,
    present: value != null,
  };
}

function sideDrafts(values: WorkoutSet['sides']): SidesDraft {
  return { left: sideDraft(values?.left), right: sideDraft(values?.right) };
}

function encodeSide(value: SideDraft, weight: number | null): SideFact | null | undefined {
  if (!value.present) return null;
  const reps = value.reps.trim() === '' ? null : Number(value.reps);
  if (reps !== null && (!Number.isInteger(reps) || reps < 0 || reps > 2147483647)) return undefined;
  return {
    actual_reps: reps,
    actual_weight: weight,
    rir: value.rir,
    reached_failure: value.failure,
    is_completed: value.completed,
  };
}

function sideHistoryText(sides: WorkoutSet['sides']): string {
  if (!sides) return 'Нет данных по сторонам';
  return (['left', 'right'] as const)
    .map((key) => {
      const side = sides[key];
      const label = key === 'left' ? 'Левая' : 'Правая';
      if (!side) return `${label}: нет данных`;
      const value = formatSetResult(side.actual_reps, side.actual_weight) ?? 'значения не указаны';
      return `${label}: ${value}${side.rir == null ? '' : ` · RIR ${side.rir}`}${side.reached_failure ? ' · до отказа' : ''}${side.is_completed ? '' : ' · не завершена'}`;
    })
    .join('\n');
}

function sideVersionText(
  value: {
    execution_mode?: WorkoutSet['execution_mode'];
    first_side?: WorkoutSet['first_side'];
    sides?: WorkoutSet['sides'];
    actual_reps?: number | null;
    actual_weight?: number | null;
    duration_minutes?: number | null;
    distance_km?: number | null;
    average_heart_rate_bpm?: number | null;
    heart_rate_zone?: number | null;
    set_kind?: WorkoutSet['set_kind'];
    rir?: RirValue | null;
    reached_failure?: boolean | null;
    is_completed: boolean;
  },
  metricType: 'strength' | 'cardio' = 'strength',
): string {
  const mode =
    value.execution_mode === 'per_side'
      ? 'По сторонам'
      : value.execution_mode === 'alternating'
        ? 'Поочерёдно'
        : 'Обычное';
  const first = value.first_side
    ? ` · первая: ${value.first_side === 'left' ? 'левая' : 'правая'}`
    : '';
  const state = value.is_completed ? 'подход завершён' : 'подход не завершён';
  const effort = (rir: RirValue | null | undefined, failure: boolean | null | undefined) =>
    `RIR ${rir ?? 'не указан'} · отказ ${failure == null ? 'не указан' : failure ? 'да' : 'нет'}`;
  if (metricType === 'cardio') {
    const result =
      formatCardioResult(value.duration_minutes, value.distance_km) ?? 'значения не указаны';
    return `${state}\n${result} · пульс ${value.average_heart_rate_bpm ?? 'не указан'} · зона ${value.heart_rate_zone ?? 'не указана'}`;
  }
  const kind = value.set_kind
    ? { working: 'рабочий', warmup: 'разминочный', drop: 'со снижением веса' }[value.set_kind]
    : 'не указан';
  if (!value.sides)
    return `${mode}${first} · ${state}\n${formatSetResult(value.actual_reps, value.actual_weight) ?? 'значения не указаны'} · ${effort(value.rir, value.reached_failure)} · вид ${kind}`;
  return `${mode}${first} · ${state}\n${(['left', 'right'] as const)
    .map((key) => {
      const side = value.sides?.[key];
      const label = key === 'left' ? 'Левая' : 'Правая';
      return side
        ? `${label}: ${formatSetResult(side.actual_reps, side.actual_weight) ?? 'значения не указаны'} · ${effort(side.rir, side.reached_failure)} · ${side.is_completed ? 'выполнена' : 'не завершена'}`
        : `${label}: нет данных`;
    })
    .join('\n')}`;
}

function SideWorkoutSetRow({
  set,
  mode,
  setPosition,
  setTotal,
  prescribedReps,
  disabled,
  isCurrent,
  previousSet,
  previousPending,
  pastHistory,
  historyState,
  restSeconds,
  userId,
  workoutId,
  exerciseTitle,
  pending,
  durable,
  syncing,
  exerciseNote,
  onConfirmed,
  enqueue,
}: {
  set: WorkoutSet;
  mode: SideMode;
  setPosition: number;
  setTotal: number;
  prescribedReps: string | null;
  disabled: boolean;
  isCurrent: boolean;
  previousSet?: WorkoutSet;
  previousPending?: ActiveWorkoutMutation;
  pastHistory?: WorkoutSetHistory['sets'][number];
  historyState: SetHistoryState;
  restSeconds: number;
  userId?: number;
  workoutId: number;
  exerciseTitle: string;
  pending?: ActiveWorkoutMutation;
  durable: boolean;
  syncing: boolean;
  exerciseNote?: ReactNode;
  onConfirmed: () => void;
  enqueue: (
    setId: number,
    serverVersion: number,
    values: ActiveWorkoutSetValues,
    immediate?: boolean,
    completing?: boolean,
  ) => Promise<boolean>;
}) {
  const { confirm } = useFeedback();
  const sourceSides = pending?.values.sides ?? set.sides;
  const completed = pending?.values.is_completed ?? set.is_completed;
  const { restored, remember } = useWorkoutFormDraft(set, completed);
  const saved = restored?.kind === 'sides' ? restored : null;
  const [draft, setDraft] = useState<SidesDraft>(() => saved?.values ?? sideDrafts(sourceSides));
  const [showWeightErrors, setShowWeightErrors] = useState(saved?.showError ?? false);
  const leftWeightInput = useRef<HTMLInputElement>(null);
  const rightWeightInput = useRef<HTMLInputElement>(null);
  const [splitRequested, setSplitRequested] = useState(
    () =>
      saved?.split ??
      JSON.stringify(sourceSides?.left ?? null) !== JSON.stringify(sourceSides?.right ?? null),
  );
  const [firstSide, setFirstSide] = useState<SideName | ''>(
    saved?.firstSide ?? pending?.values.first_side ?? set.first_side ?? '',
  );
  const [editingCompleted, setEditingCompleted] = useState(completed && !!saved);
  const [saving, setSaving] = useState(false);
  const [justConfirmed, setJustConfirmed] = useState(false);
  const activeInput = useRef(false);
  const inFlight = useRef(false);
  const completionFeedbackPlayed = useRef(completed);
  const split = splitRequested || JSON.stringify(draft.left) !== JSON.stringify(draft.right);
  const setKind = pending?.values.set_kind ?? set.set_kind ?? 'working';
  const past =
    historyState === 'ready' && pastHistory?.history_status === 'matched'
      ? pastHistory.previous_workout
      : null;
  const previousMode = previousPending?.values.execution_mode ?? previousSet?.execution_mode;
  const previousSides = previousPending?.values.sides ?? previousSet?.sides;
  const pastSides = past?.execution_mode === mode ? past.sides : null;
  const canUsePrevious = previousMode === mode && !!previousSides;
  const canUsePast = past?.execution_mode === mode && !!pastSides;

  const keepDraft = useEffectEvent(
    () =>
      !completed &&
      !!(parseSetWeight(draft.left.weight).error || parseSetWeight(draft.right.weight).error),
  );
  useEffect(() => {
    remember(
      !saving && (editingCompleted || keepDraft())
        ? {
            kind: 'sides',
            values: draft,
            firstSide,
            split: splitRequested,
            showError: showWeightErrors,
          }
        : null,
    );
  });
  useEffect(() => {
    if (activeInput.current || editingCompleted || keepDraft()) return;
    const incoming = pending?.values.sides ?? set.sides;
    setDraft(sideDrafts(incoming));
    setFirstSide(pending?.values.first_side ?? set.first_side ?? '');
  }, [pending, set.sides, set.first_side, set.version, editingCompleted]);

  const persist = async (
    next: SidesDraft,
    parentCompleted: boolean,
    immediate = false,
    startRest = false,
    nextFirstSide = firstSide,
  ) => {
    const leftWeight = parseSetWeight(next.left.weight);
    const rightWeight = parseSetWeight(next.right.weight);
    if (leftWeight.error || rightWeight.error) {
      if (immediate) {
        setShowWeightErrors(true);
        const invalidInput = leftWeight.error ? leftWeightInput : rightWeightInput;
        invalidInput.current?.focus();
      }
      return false;
    }
    const left = encodeSide(next.left, leftWeight.value);
    const right = encodeSide(next.right, rightWeight.value);
    if (left === undefined || right === undefined || inFlight.current) return false;
    if (immediate) {
      // Only a valid confirmation may lock a side for editing.
      setDraft(next);
      inFlight.current = true;
      setSaving(true);
    }
    try {
      const accepted = await enqueue(
        set.id,
        set.version ?? 1,
        {
          actual_reps: null,
          actual_weight: null,
          rir: null,
          reached_failure: null,
          execution_mode: mode,
          first_side: mode === 'alternating' ? nextFirstSide || null : null,
          sides: { left, right },
          set_kind: setKind,
          is_completed: parentCompleted,
          confirm_mode_change: pending?.values.confirm_mode_change ?? false,
        },
        immediate,
        startRest && parentCompleted,
      );
      if (accepted && immediate && !parentCompleted) completionFeedbackPlayed.current = false;
      if (accepted && startRest && parentCompleted) {
        haptic('success');
        if (!completionFeedbackPlayed.current) {
          completionFeedbackPlayed.current = true;
          setJustConfirmed(true);
          onConfirmed();
        }
        if (
          userId &&
          setKind === 'working' &&
          !['warmup', 'activation'].includes(set.planned_role ?? '')
        ) {
          const rest = beginMeasuredRest(userId, workoutId, set.id, restSeconds, Date.now());
          if (rest)
            window.dispatchEvent(
              new CustomEvent('fit:rest', {
                detail: {
                  workoutId,
                  setId: set.id,
                  seconds: restSeconds,
                  deadline: rest.deadline,
                },
              }),
            );
        }
      }
      return accepted;
    } finally {
      if (immediate) {
        inFlight.current = false;
        setSaving(false);
      }
    }
  };

  const update = (next: SidesDraft) => {
    setDraft(next);
    if (
      showWeightErrors &&
      !parseSetWeight(next.left.weight).error &&
      !parseSetWeight(next.right.weight).error
    )
      setShowWeightErrors(false);
    if (!editingCompleted) void persist(next, false);
  };
  const updateOne = (key: SideName, changes: Partial<SideDraft>) => {
    const next = { ...draft, [key]: { ...draft[key], ...changes, present: true } };
    update(next);
  };
  const updateBoth = (changes: Partial<SideDraft>) => {
    const shared = { ...draft.left, ...changes, present: true };
    update({ left: shared, right: { ...shared } });
  };
  const toggleSide = (key: SideName) => () => {
    const next = {
      ...draft,
      [key]: { ...draft[key], present: true, completed: !draft[key].completed },
    };
    void persist(next, false, true);
  };
  const applyHistory = (sides: WorkoutSet['sides']) => {
    if (!sides) return;
    const copy = (value: SideFact | null, current: SideDraft): SideDraft => {
      if (!value?.is_completed || current.completed) return current;
      return {
        ...current,
        reps: current.reps || (value.actual_reps == null ? '' : String(value.actual_reps)),
        weight: current.weight || (value.actual_weight == null ? '' : String(value.actual_weight)),
        present: true,
      };
    };
    const next = { left: copy(sides.left, draft.left), right: copy(sides.right, draft.right) };
    setSplitRequested(JSON.stringify(next.left) !== JSON.stringify(next.right));
    update(next);
  };
  const switchToSame = async () => {
    if (JSON.stringify(draft.left) !== JSON.stringify(draft.right)) {
      const accepted = await confirm({
        title: 'Сделать значения одинаковыми?',
        message: 'Данные левой стороны заменят данные правой. Подтвердите изменение.',
        confirmText: 'Использовать левую',
        danger: false,
      });
      if (!accepted) return;
    }
    const shared = { ...draft.left, completed: completed && editingCompleted };
    setSplitRequested(false);
    update({ left: shared, right: { ...shared } });
  };
  const finish = async () => {
    const next = split
      ? draft
      : {
          left: { ...draft.left, present: true, completed: true },
          right: { ...draft.left, present: true, completed: true },
        };
    await persist(next, true, true, true);
  };
  const reopen = async () => {
    if (
      !(await confirm({
        title: 'Вернуть подход в работу?',
        message: 'Сохранённые результаты сторон останутся.',
        confirmText: 'Вернуть в работу',
        danger: false,
      }))
    )
      return;
    await persist(draft, false, true);
  };
  const locked = disabled || saving || (completed && !editingCompleted);
  const leftWeightErrorId = useId();
  const rightWeightErrorId = useId();
  const inputs = (key: SideName, label: string, shared: boolean) => {
    const value = draft[key];
    const weightError = showWeightErrors ? parseSetWeight(value.weight).error : null;
    const weightErrorId = key === 'left' ? leftWeightErrorId : rightWeightErrorId;
    const blocked = locked || (!shared && value.completed && !editingCompleted);
    const change = (changes: Partial<SideDraft>) =>
      shared ? updateBoth(changes) : updateOne(key, changes);
    return (
      <>
        <div className="active-workout-set__controls has-rir active-workout-sides__inputs">
          <label className="active-workout-input">
            <span>Вес · {shared ? 'на сторону' : label}, кг</span>
            {weightError && (
              <small id={weightErrorId} className="ui-field__error" role="alert">
                {weightError}
              </small>
            )}
            <input
              ref={key === 'left' ? leftWeightInput : rightWeightInput}
              data-workout-field="weight"
              aria-label={`Вес, ${shared ? 'на сторону' : label}, ${exerciseTitle}, подход ${set.set_number}`}
              aria-invalid={weightError ? true : undefined}
              aria-describedby={weightError ? weightErrorId : undefined}
              type="text"
              inputMode="decimal"
              value={value.weight}
              disabled={blocked}
              onFocus={() => {
                activeInput.current = true;
              }}
              onBlur={() => {
                activeInput.current = false;
              }}
              onChange={(event) => change({ weight: event.target.value })}
            />
          </label>
          <label className="active-workout-input">
            <span>Повторы · {shared ? 'на сторону' : label}</span>
            <input
              data-workout-field="reps"
              aria-label={`Повторы, ${shared ? 'на сторону' : label}, ${exerciseTitle}, подход ${set.set_number}`}
              type="number"
              min="0"
              step="1"
              inputMode="numeric"
              value={value.reps}
              disabled={blocked}
              onFocus={() => {
                activeInput.current = true;
              }}
              onBlur={() => {
                activeInput.current = false;
              }}
              onChange={(event) => change({ reps: event.target.value })}
            />
          </label>
        </div>
        <RirSelector
          compact
          sideLabel={shared ? undefined : label}
          disabled={blocked}
          value={value.rir}
          onChange={(rir) => change({ rir })}
        />
        <label className="active-workout-failure">
          <input
            type="checkbox"
            aria-label={shared ? 'До отказа на обе стороны' : `До отказа · ${label}`}
            disabled={blocked}
            checked={value.failure === true}
            onChange={(event) => change({ failure: event.target.checked })}
          />
          <span>До отказа{shared ? ' на обе стороны' : ''}</span>
        </label>
      </>
    );
  };

  return (
    <div
      className={`active-workout-set ${isCurrent ? 'is-current' : ''} ${completed ? 'is-completed' : ''}`}
      data-workout-set-id={set.id}
      data-motion-confirm={justConfirmed || undefined}
      aria-current={isCurrent ? 'step' : undefined}
      aria-busy={syncing || undefined}
      onAnimationEnd={(event) => {
        if (event.animationName === 'active-workout-set-confirm') setJustConfirmed(false);
      }}
    >
      <div className="active-workout-set__head">
        <div className="active-workout-set__identity">
          <span className="active-workout-set__number">{set.set_number}</span>
          <div>
            <strong>
              {isCurrent ? `Подход ${setPosition} из ${setTotal}` : `Подход ${set.set_number}`}
            </strong>
            {isCurrent && <span>Сначала вес, затем повторы</span>}
          </div>
        </div>
        {(formatPlannedSetRole(set.planned_role) ||
          formatPlannedGroupKind(set.planned_group_kind)) && (
          <div className="active-workout-set__roles" aria-label="Структура подхода">
            {formatPlannedSetRole(set.planned_role) && (
              <span className="active-workout-set__role">
                {formatPlannedSetRole(set.planned_role)}
              </span>
            )}
            {formatPlannedGroupKind(set.planned_group_kind) && (
              <span className="active-workout-set__role active-workout-set__role--group">
                {formatPlannedGroupKind(set.planned_group_kind)}
              </span>
            )}
          </div>
        )}
        {completed && (
          <span className="active-workout-set__complete-label">
            <CheckIcon />
            {pending ? (durable ? 'Сохранено на устройстве' : 'Не сохранено') : 'Выполнен'}
          </span>
        )}
      </div>
      <div
        className="active-workout-set__history"
        role="group"
        aria-label={`История подхода ${set.set_number}`}
      >
        <div className="active-workout-set__history-row">
          <span>
            <b>Предыдущий сегодня</b>
            <small>{previousSet ? `Подход ${previousSet.set_number}` : 'В этом упражнении'}</small>
          </span>
          <strong className="active-workout-sides__history-value">
            {canUsePrevious
              ? sideHistoryText(previousSides)
              : previousSet
                ? 'Другой способ выполнения'
                : 'Нет завершённого подхода'}
          </strong>
        </div>
        <div className="active-workout-set__history-row">
          <span>
            <b>Прошлая тренировка</b>
            <small>
              {past
                ? `Этот подход · №${past.set_number} · ${formatCalendarDate(past.performed_on, { day: '2-digit', month: '2-digit', year: 'numeric' })}`
                : 'Этот подход'}
            </small>
          </span>
          <strong className="active-workout-sides__history-value">
            {canUsePast
              ? sideHistoryText(pastSides)
              : historyState !== 'ready'
                ? 'История временно недоступна'
                : past
                  ? 'Результат без сопоставимых сторон'
                  : 'Нет прошлого результата'}
          </strong>
        </div>
      </div>
      {isCurrent && (
        <p className="active-workout-set__context">
          <span>{prescribedReps ? `${prescribedReps} повторений` : 'Повторы по плану'}</span>
          <span aria-hidden="true">·</span>
          <span>Отдых {restSeconds} с</span>
        </p>
      )}
      {completed && (
        <div className="active-workout-set__completed-actions app-action-group">
          {editingCompleted ? (
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setDraft(sideDrafts(sourceSides));
                  setShowWeightErrors(false);
                  setEditingCompleted(false);
                }}
              >
                Отмена
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  void persist(draft, true, true).then((ok) => {
                    if (ok) setEditingCompleted(false);
                  })
                }
              >
                Сохранить
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="ghost"
                disabled={disabled || saving}
                onClick={() => setEditingCompleted(true)}
              >
                Редактировать
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={disabled || saving}
                onClick={() => void reopen()}
              >
                Вернуть в работу
              </Button>
            </>
          )}
        </div>
      )}
      {mode === 'alternating' && (
        <label className="active-workout-advanced-field">
          <span>Первая сторона</span>
          <select
            value={firstSide}
            disabled={locked}
            onChange={(event) => {
              const next = event.target.value as SideName | '';
              setFirstSide(next);
              if (!editingCompleted) void persist(draft, false, false, false, next);
            }}
          >
            <option value="">Не указана</option>
            <option value="left">Левая</option>
            <option value="right">Правая</option>
          </select>
        </label>
      )}
      <div className="active-workout-sides__heading">
        <span>
          <b>{split ? 'Раздельно по сторонам' : 'Одинаково на обе стороны'}</b>
          <small>
            {split ? 'Вес и повторы для каждой стороны' : 'Значения относятся к каждой стороне'}
          </small>
        </span>
        <button
          type="button"
          disabled={locked}
          onClick={() => (split ? void switchToSame() : setSplitRequested(true))}
        >
          {split ? 'Одинаково' : 'Указать раздельно'}
        </button>
      </div>
      {split ? (
        (['left', 'right'] as const).map((key) => {
          const label = key === 'left' ? 'Левая' : 'Правая';
          return (
            <section
              className="active-workout-sides__side"
              key={key}
              aria-label={`${label} сторона`}
            >
              <div className="active-workout-sides__side-heading">
                <strong>{label} сторона</strong>
                <span className={draft[key].completed ? 'is-completed' : undefined}>
                  {draft[key].completed ? 'Выполнена' : 'Не завершена'}
                </span>
              </div>
              {inputs(key, label, false)}
              {!completed && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={disabled || saving}
                  onClick={toggleSide(key)}
                >
                  {draft[key].completed ? 'Изменить' : 'Отметить выполненной'}
                </Button>
              )}
            </section>
          );
        })
      ) : (
        <div className="active-workout-sides__side">
          {inputs('left', 'Левая', true)}
          <small>Завершая подход, подтверждаете обе стороны.</small>
        </div>
      )}
      {!completed && (
        <Button
          type="button"
          variant="primary"
          data-workout-field="done"
          disabled={
            disabled || saving || (split && (!draft.left.completed || !draft.right.completed))
          }
          onClick={() => void finish()}
        >
          {saving ? 'Сохраняем…' : 'Завершить подход'}
        </Button>
      )}
      {!completed && split && (!draft.left.completed || !draft.right.completed) && (
        <small>Подход будет завершён после подтверждения обеих сторон.</small>
      )}
      {isCurrent && !completed && (
        <div className="active-workout-set__prefill-actions active-workout-set__prefill-actions--history">
          <button
            className="active-workout-set__prefill"
            type="button"
            disabled={!canUsePrevious || disabled || saving}
            onClick={() => applyHistory(previousSides)}
          >
            Подставить предыдущий подход сегодня
          </button>
          <button
            className="active-workout-set__prefill"
            type="button"
            disabled={!canUsePast || disabled || saving}
            onClick={() => applyHistory(pastSides)}
          >
            Подставить из прошлой тренировки
          </button>
        </div>
      )}
      {isCurrent && <RirContextualHelp />}
      {isCurrent && exerciseNote}
    </div>
  );
}

function CardioWorkoutRow({
  set,
  disabled,
  isCurrent,
  previousResult,
  previousValues,
  exerciseTitle,
  pending,
  durable,
  syncing,
  syncFailed,
  exerciseNote,
  onConfirmed,
  enqueue,
}: {
  set: WorkoutSet;
  disabled: boolean;
  isCurrent: boolean;
  previousResult: string | null;
  previousValues?: PreviousSetValues;
  exerciseTitle: string;
  pending?: ActiveWorkoutMutation;
  durable: boolean;
  syncing: boolean;
  syncFailed: boolean;
  exerciseNote?: ReactNode;
  onConfirmed: () => void;
  enqueue: (
    setId: number,
    serverVersion: number,
    values: ActiveWorkoutSetValues,
    immediate?: boolean,
    completing?: boolean,
  ) => Promise<boolean>;
}) {
  const completed = pending?.values.is_completed ?? set.is_completed;
  const { restored, remember } = useWorkoutFormDraft(set, completed);
  const saved = restored?.kind === 'cardio' ? restored : null;
  const [localOnly, setLocalOnly] = useState(!completed && !!saved);
  const [duration, setDuration] = useState(
    saved?.values.duration ??
      String(pending ? (pending.values.duration_minutes ?? '') : (set.duration_minutes ?? '')),
  );
  const [distance, setDistance] = useState(
    saved?.values.distance ??
      String(pending ? (pending.values.distance_km ?? '') : (set.distance_km ?? '')),
  );
  const [averageHeartRate, setAverageHeartRate] = useState(
    saved?.values.averageHeartRate ??
      String(
        pending
          ? (pending.values.average_heart_rate_bpm ?? '')
          : (set.average_heart_rate_bpm ?? ''),
      ),
  );
  const [heartRateZone, setHeartRateZone] = useState(
    saved?.values.heartRateZone ??
      String(pending ? (pending.values.heart_rate_zone ?? '') : (set.heart_rate_zone ?? '')),
  );
  const { confirm } = useFeedback();
  const [editingCompleted, setEditingCompleted] = useState(!!saved?.original);
  const editingCompletedSnapshot = useRef<CompletedCardioDraft | null>(saved?.original ?? null);
  const [completing, setCompleting] = useState(false);
  const completionInFlight = useRef(false);
  const completionFeedbackPlayed = useRef(completed);
  const reopenInFlight = useRef(false);
  const retryCompletion = syncFailed && pending?.values.is_completed;
  const [justConfirmed, setJustConfirmed] = useState(false);
  const [validation, setValidation] = useState<string | null>(saved?.validation ?? null);
  const editing = useRef(false);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const serverVersion = set.version ?? 1;
  const canPrefillDuration = duration === '' && previousValues?.duration_minutes != null;
  const canPrefillDistance = distance === '' && previousValues?.distance_km != null;
  const canPrefill =
    isCurrent &&
    !disabled &&
    !completed &&
    previousResult !== null &&
    (canPrefillDuration || canPrefillDistance);
  const completedFieldsDisabled = disabled || completing || (completed && !editingCompleted);

  const enqueueSave = async (
    next: Partial<{
      duration: string;
      distance: string;
      averageHeartRate: string;
      heartRateZone: string;
      completed: boolean;
    }>,
    immediate = false,
    startRest = immediate,
  ) => {
    if (completionInFlight.current) return false;
    if (immediate) {
      completionInFlight.current = true;
      setCompleting(true);
    }
    const nextDuration = next.duration ?? duration;
    const nextDistance = next.distance ?? distance;
    const nextAverageHeartRate = next.averageHeartRate ?? averageHeartRate;
    const nextHeartRateZone = next.heartRateZone ?? heartRateZone;
    const nextCompleted = next.completed ?? completed;
    const parsedDistance = nextDistance.trim() ? parseDecimalDraft(nextDistance) : null;
    if (
      nextDistance.trim() &&
      (!isCompleteDecimalDraft(nextDistance) ||
        !hasDecimalScale(nextDistance, 2) ||
        parsedDistance == null ||
        parsedDistance <= 0 ||
        parsedDistance > 1000)
    ) {
      if (!completed) setLocalOnly(true);
      if (immediate) {
        setValidation('Укажите дистанцию больше 0 и не больше 1000 км, до двух знаков.');
        completionInFlight.current = false;
        setCompleting(false);
      }
      return false;
    }
    setLocalOnly(false);
    try {
      const accepted = await enqueue(
        set.id,
        serverVersion,
        {
          actual_reps: null,
          actual_weight: null,
          duration_minutes: nextDuration === '' ? null : Number(nextDuration),
          distance_km: parsedDistance,
          average_heart_rate_bpm: nextAverageHeartRate === '' ? null : Number(nextAverageHeartRate),
          heart_rate_zone: nextHeartRateZone === '' ? null : Number(nextHeartRateZone),
          rir: null,
          set_kind: null,
          reached_failure: null,
          is_completed: nextCompleted,
        },
        immediate,
        immediate && startRest && nextCompleted,
      );
      if (accepted && immediate && !nextCompleted) completionFeedbackPlayed.current = false;
      if (accepted && immediate && startRest && nextCompleted) {
        haptic('success');
        if (!completionFeedbackPlayed.current) {
          completionFeedbackPlayed.current = true;
          setJustConfirmed(true);
          onConfirmed();
        }
      }
      return accepted;
    } finally {
      if (immediate) {
        completionInFlight.current = false;
        setCompleting(false);
      }
    }
  };

  const beginEditingCompleted = () => {
    if (disabled || completing || !completed) return;
    editingCompletedSnapshot.current = {
      duration,
      distance,
      averageHeartRate,
      heartRateZone,
    };
    editing.current = true;
    setEditingCompleted(true);
  };

  const cancelEditingCompleted = () => {
    const snapshot = editingCompletedSnapshot.current;
    if (snapshot) {
      setDuration(snapshot.duration);
      setDistance(snapshot.distance);
      setAverageHeartRate(snapshot.averageHeartRate);
      setHeartRateZone(snapshot.heartRateZone);
    }
    editing.current = false;
    editingCompletedSnapshot.current = null;
    setEditingCompleted(false);
  };

  const saveCompletedEdits = async () => {
    if (disabled || completing || !editingCompleted || !completed) return;
    editing.current = true;
    const accepted = await enqueueSave(
      {
        duration,
        distance,
        averageHeartRate,
        heartRateZone,
        completed: true,
      },
      true,
      false,
    );
    if (accepted) {
      editingCompletedSnapshot.current = null;
      setEditingCompleted(false);
    }
  };

  const requestReopen = async () => {
    if (disabled || completing || reopenInFlight.current || !completed) return;
    reopenInFlight.current = true;
    try {
      const approved = await confirm({
        title: 'Вернуть кардио в работу?',
        message: `Вернуть интервал ${set.set_number} в работу? Статус изменится на „Не завершён“. Сохранённые результаты останутся.`,
        confirmText: 'Вернуть в работу',
        danger: false,
      });
      if (!approved) return;
      editing.current = true;
      const accepted = await enqueueSave({ completed: false }, true, false);
      if (accepted) {
        editingCompletedSnapshot.current = null;
        setEditingCompleted(false);
      }
    } finally {
      reopenInFlight.current = false;
    }
  };

  const keepDraft = useEffectEvent(() => editingCompleted || (!completed && localOnly));
  useEffect(() => {
    remember(
      !completing && keepDraft()
        ? {
            kind: 'cardio',
            original: editingCompletedSnapshot.current,
            validation,
            values: { duration, distance, averageHeartRate, heartRateZone },
          }
        : null,
    );
  });
  useEffect(() => {
    if (keepDraft()) return;
    if (editing.current) {
      if (!pending) editing.current = false;
      return;
    }
    setDuration(
      String(pending ? (pending.values.duration_minutes ?? '') : (set.duration_minutes ?? '')),
    );
    setDistance(String(pending ? (pending.values.distance_km ?? '') : (set.distance_km ?? '')));
    setAverageHeartRate(
      String(
        pending
          ? (pending.values.average_heart_rate_bpm ?? '')
          : (set.average_heart_rate_bpm ?? ''),
      ),
    );
    setHeartRateZone(
      String(pending ? (pending.values.heart_rate_zone ?? '') : (set.heart_rate_zone ?? '')),
    );
  }, [
    pending,
    set.average_heart_rate_bpm,
    set.distance_km,
    set.duration_minutes,
    set.heart_rate_zone,
    set.is_completed,
  ]);

  const intervalLabel = set.set_number > 1 ? `Интервал ${set.set_number}` : 'Результат кардио';
  const plannedRoleLabel = formatPlannedSetRole(set.planned_role);
  const plannedGroupLabel = formatPlannedGroupKind(set.planned_group_kind);
  return (
    <div
      ref={rowRef}
      className={`active-workout-set active-workout-set--cardio ${isCurrent ? 'is-current' : ''} ${completed ? 'is-completed' : ''}`}
      data-workout-set-id={set.id}
      data-motion-confirm={justConfirmed || undefined}
      aria-busy={syncing || undefined}
      aria-current={isCurrent ? 'step' : undefined}
      onAnimationEnd={(event) => {
        if (event.animationName === 'active-workout-set-confirm') setJustConfirmed(false);
      }}
    >
      <div className="active-workout-set__head">
        <div className="active-workout-set__identity">
          <div>
            <strong>{isCurrent ? 'Кардио сейчас' : intervalLabel}</strong>
            {isCurrent && <span>Запишите время, затем завершите</span>}
          </div>
        </div>
        {(plannedRoleLabel || plannedGroupLabel) && (
          <div className="active-workout-set__roles" aria-label="Структура подхода">
            {plannedRoleLabel && (
              <span className="active-workout-set__role">{plannedRoleLabel}</span>
            )}
            {plannedGroupLabel && (
              <span className="active-workout-set__role active-workout-set__role--group">
                {plannedGroupLabel}
              </span>
            )}
          </div>
        )}
        {completed && (
          <span className="active-workout-set__complete-label">
            {(!pending || durable) && <CheckIcon />}
            {pending ? (durable ? 'Сохранено на устройстве' : 'Не сохранено') : 'Выполнено'}
          </span>
        )}
      </div>

      {completed && (
        <div
          className="active-workout-set__completed-actions app-action-group"
          aria-label="Управление выполненным интервалом"
        >
          {editingCompleted ? (
            <>
              <Button
                type="button"
                disabled={disabled || completing}
                data-workout-action="cancel-edit-completed"
                variant="ghost"
                onClick={cancelEditingCompleted}
              >
                Отмена
              </Button>
              <Button
                type="button"
                disabled={disabled || completing}
                data-workout-action="save-edit-completed"
                variant="secondary"
                onClick={() => void saveCompletedEdits()}
              >
                Сохранить
              </Button>
            </>
          ) : (
            <Button
              type="button"
              disabled={disabled || completing}
              data-workout-action="edit-completed"
              variant="ghost"
              onClick={beginEditingCompleted}
            >
              Редактировать
            </Button>
          )}
          {!editingCompleted && (
            <Button
              type="button"
              disabled={disabled || completing}
              data-workout-action="reopen-completed"
              variant="secondary"
              onClick={() => void requestReopen()}
            >
              Вернуть в работу
            </Button>
          )}
        </div>
      )}

      {isCurrent && previousResult && (
        <p className="active-workout-set__previous">
          Сегодня · предыдущий интервал: {previousResult}
        </p>
      )}
      {canPrefill && (
        <div className="active-workout-set__prefill-actions">
          <button
            className="active-workout-set__prefill"
            type="button"
            disabled={disabled || completing}
            onClick={() => {
              const nextDuration = canPrefillDuration
                ? String(previousValues?.duration_minutes)
                : duration;
              const nextDistance = canPrefillDistance
                ? String(previousValues?.distance_km)
                : distance;
              editing.current = true;
              setLocalOnly(true);
              setDuration(nextDuration);
              setDistance(nextDistance);
              trackProductEvent({
                name: 'previous_set_reuse_used',
                surface: productEventSurface(),
              });
            }}
          >
            Подставить предыдущий результат
          </button>
          <button
            className="active-workout-set__prefill active-workout-set__prefill--commit"
            type="button"
            disabled={disabled || completing}
            onClick={() => {
              const nextDuration = canPrefillDuration
                ? String(previousValues?.duration_minutes)
                : duration;
              const nextDistance = canPrefillDistance
                ? String(previousValues?.distance_km)
                : distance;
              editing.current = true;
              setDuration(nextDuration);
              setDistance(nextDistance);
              enqueueSave(
                { duration: nextDuration, distance: nextDistance, completed: true },
                true,
              );
              trackProductEvent({
                name: 'previous_set_reuse_used',
                surface: productEventSurface(),
              });
            }}
          >
            Подставить и завершить
          </button>
        </div>
      )}

      <div className="active-workout-set__controls active-workout-set__controls--cardio">
        <label className="active-workout-input">
          <span>Длительность, мин</span>
          <input
            data-workout-field="duration"
            disabled={completedFieldsDisabled}
            aria-label={`Длительность, ${exerciseTitle}`}
            enterKeyHint="next"
            inputMode="numeric"
            type="number"
            min="1"
            max="600"
            step="1"
            value={duration}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                focusWorkoutControl(rowRef.current, 'distance');
              }
            }}
            onChange={(event) => {
              editing.current = true;
              setValidation(null);
              setDuration(event.target.value);
              if (!editingCompleted) enqueueSave({ duration: event.target.value });
            }}
          />
        </label>
        <label className="active-workout-input">
          <span>Дистанция, км</span>
          <input
            data-workout-field="distance"
            disabled={completedFieldsDisabled}
            aria-label={`Дистанция, ${exerciseTitle}`}
            enterKeyHint="done"
            inputMode="decimal"
            type="text"
            min="0.01"
            max="1000"
            step="0.01"
            value={distance}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                focusWorkoutControl(rowRef.current, 'done');
              }
            }}
            onChange={(event) => {
              editing.current = true;
              setDistance(event.target.value);
              if (!editingCompleted) enqueueSave({ distance: event.target.value });
            }}
          />
        </label>
        <Button
          type="button"
          disabled={disabled || completing || (completed && !retryCompletion)}
          aria-busy={completing || undefined}
          aria-label={`${completing ? 'Сохраняем…' : retryCompletion ? 'Повторить сохранение кардио' : completed ? 'Кардио выполнено' : 'Завершить кардио'}: ${exerciseTitle}`}
          aria-pressed={completed}
          className="active-workout-set__done"
          data-workout-field="done"
          variant={completed ? 'secondary' : 'primary'}
          onClick={(event) => {
            if (event.detail > 1) return;
            const nextCompleted = retryCompletion || !completed;
            if (nextCompleted && !duration) {
              setValidation('Укажите длительность кардио.');
              return;
            }
            editing.current = true;
            setValidation(null);
            enqueueSave({ completed: nextCompleted }, true);
          }}
        >
          {completing ? (
            'Сохраняем…'
          ) : retryCompletion ? (
            'Повторить сохранение'
          ) : completed ? (
            <>
              <CheckIcon /> Готово
            </>
          ) : (
            'Завершить кардио'
          )}
        </Button>
      </div>
      {validation && (
        <p className="active-workout-set__validation" role="alert">
          {validation}
        </p>
      )}

      {isCurrent && exerciseNote}

      <details className="active-workout-set__advanced">
        <summary className="yfc-disclosure-summary">
          Пульс (необязательно)
          <DisclosureIcon />
        </summary>
        <div className="active-workout-set__advanced-body active-workout-cardio-advanced">
          <label className="active-workout-advanced-field">
            <span>Средний пульс, уд/мин</span>
            <input
              disabled={completedFieldsDisabled}
              inputMode="numeric"
              type="number"
              min="30"
              max="250"
              value={averageHeartRate}
              onChange={(event) => {
                editing.current = true;
                setAverageHeartRate(event.target.value);
                if (!editingCompleted) enqueueSave({ averageHeartRate: event.target.value });
              }}
            />
          </label>
          <label className="active-workout-advanced-field">
            <span>Зона пульса</span>
            <select
              disabled={completedFieldsDisabled}
              value={heartRateZone}
              onChange={(event) => {
                editing.current = true;
                setHeartRateZone(event.target.value);
                if (!editingCompleted) enqueueSave({ heartRateZone: event.target.value });
              }}
            >
              <option value="">Не указана</option>
              {[1, 2, 3, 4, 5].map((zone) => (
                <option value={zone} key={zone}>
                  Зона {zone}
                </option>
              ))}
            </select>
          </label>
        </div>
      </details>
    </div>
  );
}

export function RestTimer({
  userId,
  workoutId,
  nextLabel,
  nextPosition,
  eligibleRestSourceSetIds = [],
}: {
  userId: number;
  workoutId: number;
  nextLabel: string;
  nextPosition: string;
  eligibleRestSourceSetIds?: readonly number[];
}) {
  const storageKey = activeWorkoutRestKey(userId, workoutId);
  const legacyStorageKey = legacyWorkoutRestStorageKey(workoutId);
  const [deadline, setDeadline] = useState(() => {
    const restored = activeRestJournalSession(userId, workoutId);
    removeStorage(legacyStorageKey);
    if (restored) return restored.deadline;
    removeStorage(storageKey);
    return 0;
  });
  const [now, setNow] = useState(() => Date.now());
  const [measuredRest, setMeasuredRest] = useState(() =>
    activeRestJournalSession(userId, workoutId),
  );
  const [recoveredMinutes, setRecoveredMinutes] = useState('');
  const [recoveryValidation, setRecoveryValidation] = useState('');
  const [completedNotice, setCompletedNotice] = useState<string | null>(null);
  const [terminalNoticeDismissed, setTerminalNoticeDismissed] = useState(false);
  const [collapsed, setCollapsed] = useState(() =>
    readStorage<boolean>(`${activeWorkoutRestKey(userId, workoutId)}:panel-collapsed`, false),
  );
  const [restRecords, setRestRecords] = useState(() => loadRestJournal(userId, workoutId));
  const [restSaveError, setRestSaveError] = useState<string | null>(null);
  const [restDialog, setRestDialog] = useState<'sync' | { recoveryId: string } | null>(null);
  const [compact, setCompact] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const panel = useRef<HTMLElement>(null);
  const restSpacer = useRef<HTMLDivElement>(null);
  const pressedPointers = useRef(new Set<number>());
  const compactWhenPointersRelease = useRef(false);
  const layoutAnchor = useRef<{ top: number; scrollY: number } | null>(null);
  const wasBackgrounded = useRef(
    typeof document !== 'undefined' && document.visibilityState === 'hidden',
  );
  const pausedAt = measuredRest?.countdown_paused_at;
  const seconds = Math.max(0, Math.ceil((deadline - (pausedAt ?? now)) / 1000));
  const hasDeadline = Boolean(deadline);
  const latestRest = restRecords.at(-1) ?? null;
  const restartCandidate =
    !measuredRest &&
    latestRest &&
    (latestRest.status === 'completed' || latestRest.status === 'skipped') &&
    eligibleRestSourceSetIds.includes(latestRest.source_set_id) &&
    !restRecords.some((row) => row.restart_of_start_mutation_id === latestRest.start_mutation_id)
      ? latestRest
      : null;
  const restIsUnconfirmed = Boolean(
    measuredRest && (!measuredRest.server_id || measuredRest.pending.length),
  );
  const isRunningRest = measuredRest?.status === 'running';
  const isCompletedLatestRest = latestRest?.status === 'completed';
  const isSkippedLatestRest = latestRest?.status === 'skipped';
  const isOfflineRest = typeof navigator !== 'undefined' && !navigator.onLine;
  const restPendingLabel = isOfflineRest
    ? 'Нет сети · отдых ожидает сохранения'
    : 'Отдых сохраняется…';
  const needsReview = Boolean(measuredRest?.needs_review);
  const recoveryDialogOpen =
    needsReview &&
    typeof restDialog === 'object' &&
    restDialog?.recoveryId === measuredRest?.start_mutation_id;
  const syncDialogOpen = restDialog === 'sync';
  const restDialogOpen = recoveryDialogOpen || syncDialogOpen;
  const restDialogTitle = recoveryDialogOpen ? 'Сколько отдыхали?' : 'Сохранение отдыха';
  const [timerMenu, setTimerMenu] = useState(false);
  const [desktopRest, setDesktopRest] = useState(
    () => window.matchMedia?.('(min-width: 900px)').matches ?? false,
  );
  useEffect(() => {
    const wide = window.matchMedia?.('(min-width: 900px)');
    if (!wide) return;
    const update = () => setDesktopRest(wide.matches);
    wide.addEventListener('change', update);
    return () => wide.removeEventListener('change', update);
  }, []);
  const [allTimes, setAllTimes] = useState(false);
  const restDialogRef = useModalA11y<HTMLDivElement>(
    restDialogOpen,
    () => setRestDialog(null),
    recoveryDialogOpen ? 'input' : '.active-workout-rest-dialog__close',
  );
  const terminalRestLabel =
    completedNotice === 'Отдых завершён по отметке' ||
    completedNotice === 'Отдых сохранён по вашей отметке'
      ? 'Отдых завершён'
      : (completedNotice?.split(' · ')[0] ??
        (isSkippedLatestRest ? 'Отдых пропущен' : 'Отдых завершён'));
  const hasPendingRest =
    restIsUnconfirmed ||
    Boolean(!measuredRest && latestRest && (!latestRest.server_id || latestRest.pending.length));
  let collapsedRestStatus = seconds === 0 ? 'План готов' : 'Отдых идёт';
  if (restSaveError) {
    collapsedRestStatus = restSaveError.startsWith('Конфликт')
      ? 'Конфликт сохранения'
      : 'Ошибка сохранения';
  } else if (isOfflineRest) {
    collapsedRestStatus = 'Нет сети';
  } else if (hasPendingRest) {
    collapsedRestStatus = 'Сохраняется…';
  }
  const restoredTerminal = !deadline && !completedNotice && Boolean(restartCandidate);
  const showCompact = compact || restoredTerminal;
  const quickRest = isRunningRest && !allTimes && !needsReview && !collapsed && !showCompact;
  const restPanelClassName = [
    'active-workout-rest',
    quickRest ? 'is-quick-rest' : null,
    completedNotice || restoredTerminal ? 'active-workout-rest--complete' : null,
    isRunningRest && seconds === 0 && !needsReview ? 'active-workout-rest--expired' : null,
    showCompact || collapsed || needsReview ? 'is-compact' : null,
    needsReview ? 'active-workout-rest--review' : null,
    terminalNoticeDismissed ? 'active-workout-rest--dismissed' : null,
    showCompact && !(collapsed && isRunningRest) ? 'active-workout-rest--terminal' : null,
    showCompact && !restartCandidate && !terminalNoticeDismissed
      ? 'active-workout-rest--terminal-single'
      : null,
  ]
    .filter(Boolean)
    .join(' ');
  const measuredElapsedSeconds =
    measuredRest && !measuredRest.needs_review
      ? Math.max(0, Math.floor((now - Date.parse(measuredRest.started_at)) / 1000))
      : 0;
  const captureLayoutAnchor = useCallback(() => {
    const element = panel.current?.parentElement?.querySelector('.active-workout-exercises');
    layoutAnchor.current = element
      ? { top: element.getBoundingClientRect().top, scrollY: window.scrollY }
      : null;
  }, []);
  const restoreLayoutAnchor = useCallback(() => {
    const before = layoutAnchor.current;
    const element = panel.current?.parentElement?.querySelector('.active-workout-exercises');
    if (before == null || !element || !panel.current) return;
    // The spacer must reflect the latest fixed panel size before measuring the content shift.
    const spacer = restSpacer.current;
    if (
      spacer?.getClientRects().length &&
      Math.abs(
        spacer.getBoundingClientRect().height - panel.current.getBoundingClientRect().height,
      ) > 0.5
    )
      return;
    layoutAnchor.current = null;
    // A later field focus or explicit scroll supersedes the timer's old position.
    if (Math.abs(window.scrollY - before.scrollY) > 1) return;
    const delta = element.getBoundingClientRect().top - before.top;
    if (delta) window.scrollBy({ top: delta, behavior: 'instant' });
  }, []);
  const compactNotice = useCallback(() => {
    if (pressedPointers.current.size) {
      // Keep the current hit surface until the active pointer sequence ends.
      compactWhenPointersRelease.current = true;
      return;
    }
    compactWhenPointersRelease.current = false;
    captureLayoutAnchor();
    setCompact(true);
  }, [captureLayoutAnchor]);
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          workoutId: number;
          setId?: number;
          seconds: number;
          deadline?: number;
        }>
      ).detail;
      if (!detail || detail.workoutId !== workoutId) return;
      const acceptedAt = Date.now();
      const started = detail.setId
        ? beginMeasuredRest(userId, workoutId, detail.setId, detail.seconds, acceptedAt)
        : null;
      if (detail.setId && !started) return;
      const nextDeadline =
        started?.deadline ?? detail.deadline ?? acceptedAt + detail.seconds * 1000;
      setMeasuredRest(started);
      setNow(acceptedAt);
      setDeadline(nextDeadline);
      setCompletedNotice(null);
      setTerminalNoticeDismissed(false);
      setCompact(false);
      setCollapsed(false);
      writeStorage(`${storageKey}:panel-collapsed`, false);
      setAnnouncement('');
      compactWhenPointersRelease.current = false;
      wasBackgrounded.current = document.visibilityState === 'hidden';
      writeStorage(storageKey, nextDeadline);
    };
    window.addEventListener('fit:rest', handler);
    return () => window.removeEventListener('fit:rest', handler);
  }, [storageKey, userId, workoutId]);
  useEffect(() => {
    let retryTimer: number | undefined;
    let syncInFlight = false;
    let disposed = false;
    const pendingIds = () =>
      pendingRestSessions(userId, workoutId).flatMap((item) => [
        ...(!item.server_id ? [`start:${item.start_mutation_id}`] : []),
        ...item.pending.map((operation) => `action:${operation.mutation_id}`),
      ]);
    const hasPending = () => pendingIds().length > 0;
    const sync = () => {
      if (!hasPending() || syncInFlight) return;
      const pendingAtStart = new Set(pendingIds());
      let syncSucceeded = true;
      syncInFlight = true;
      void syncRestJournal(userId, workoutId, (status) => {
        syncSucceeded = false;
        setRestSaveError(
          status === 409
            ? 'Конфликт сохранения отдыха. Данные сохранены на устройстве.'
            : 'Сервер временно недоступен. Данные отдыха сохранены на устройстве и ожидают синхронизации.',
        );
      })
        .then(() => {
          if (!hasPending()) setRestSaveError(null);
        })
        .catch((error: unknown) => {
          syncSucceeded = false;
          setRestSaveError(
            error instanceof ApiError && error.status === 409
              ? 'Конфликт сохранения отдыха. Данные сохранены на устройстве.'
              : 'Не удалось сохранить отдых. Запись остаётся на устройстве.',
          );
        })
        .finally(() => {
          syncInFlight = false;
          // Work added while the previous snapshot was syncing needs its own pass.
          // Do not immediately retry the same blocked or failed operations.
          if (syncSucceeded && !disposed && pendingIds().some((id) => !pendingAtStart.has(id))) {
            sync();
          }
        });
    };
    const scheduleRetry = () => {
      if (hasPending() && retryTimer === undefined) {
        retryTimer = window.setInterval(() => {
          if (!hasPending()) {
            if (retryTimer !== undefined) window.clearInterval(retryTimer);
            retryTimer = undefined;
          } else if (navigator.onLine) sync();
        }, 15000);
      }
    };
    const refresh = () => {
      setMeasuredRest(activeRestJournalSession(userId, workoutId));
      setRestRecords(loadRestJournal(userId, workoutId));
      scheduleRetry();
      sync();
    };
    const unsubscribe = listenToRestJournal(refresh);
    const onSetAcknowledged = () => {
      if (!loadRestJournal(userId, workoutId).some((row) => !row.server_id)) return;
      scheduleRetry();
      sync();
    };
    const onQueueChanged = (event: Event) => {
      if ((event as CustomEvent<number>).detail === userId) onSetAcknowledged();
    };
    const onQueueStorage = (event: StorageEvent) => {
      if (event.key === activeWorkoutQueueKey(userId, workoutId)) onSetAcknowledged();
    };
    const reconcile = () => {
      refresh();
    };
    scheduleRetry();
    sync();
    window.addEventListener('online', reconcile);
    window.addEventListener(ACTIVE_WORKOUT_QUEUE_CHANGED_EVENT, onQueueChanged);
    window.addEventListener('storage', onQueueStorage);
    window.addEventListener('offline', reconcile);
    window.addEventListener('pageshow', reconcile);
    return () => {
      disposed = true;
      unsubscribe();
      window.removeEventListener('online', reconcile);
      window.removeEventListener(ACTIVE_WORKOUT_QUEUE_CHANGED_EVENT, onQueueChanged);
      window.removeEventListener('storage', onQueueStorage);
      window.removeEventListener('offline', reconcile);
      window.removeEventListener('pageshow', reconcile);
      if (retryTimer !== undefined) window.clearInterval(retryTimer);
    };
  }, [userId, workoutId]);
  useEffect(() => {
    const markAway = () => {
      markRestBackground(userId, workoutId);
    };
    const restore = () => {
      if (document.visibilityState === 'hidden') return;
      const restored = recoverRestAfterAbsence(userId, workoutId);
      setMeasuredRest(restored);
      if (restored?.needs_review) {
        setRecoveryValidation('');
        setAnnouncement('Уточните длительность отдыха или не учитывайте замер');
      }
    };
    restore();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') markAway();
      else restore();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', markAway);
    window.addEventListener('pageshow', restore);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', markAway);
      window.removeEventListener('pageshow', restore);
    };
  }, [userId, workoutId]);
  useEffect(() => {
    const flushPendingCompact = () => {
      if (!compactWhenPointersRelease.current || pressedPointers.current.size) return;
      compactNotice();
    };
    const markBackgrounded = () => {
      if (document.visibilityState === 'hidden') {
        wasBackgrounded.current = true;
        pressedPointers.current.clear();
        flushPendingCompact();
      }
    };
    const markPageHidden = () => {
      wasBackgrounded.current = true;
      pressedPointers.current.clear();
      flushPendingCompact();
    };
    const startPointer = (event: PointerEvent) => pressedPointers.current.add(event.pointerId);
    const endPointer = (event: PointerEvent) => {
      pressedPointers.current.delete(event.pointerId);
      flushPendingCompact();
    };
    window.addEventListener('pageshow', markBackgrounded);
    window.addEventListener('pagehide', markPageHidden);
    document.addEventListener('visibilitychange', markBackgrounded);
    document.addEventListener('pointerdown', startPointer, true);
    document.addEventListener('pointerup', endPointer, true);
    document.addEventListener('pointercancel', endPointer, true);
    return () => {
      window.removeEventListener('pageshow', markBackgrounded);
      window.removeEventListener('pagehide', markPageHidden);
      document.removeEventListener('visibilitychange', markBackgrounded);
      document.removeEventListener('pointerdown', startPointer, true);
      document.removeEventListener('pointerup', endPointer, true);
      document.removeEventListener('pointercancel', endPointer, true);
    };
  }, [compactNotice]);
  useEffect(() => {
    if (!deadline) return;
    let timer: number | undefined;
    let expired = false;
    const update = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      const currentTime = Date.now();
      setNow(currentTime);
      if (measuredRest?.status === 'running') {
        if (measuredRest.needs_review || measuredRest.countdown_paused_at != null) return;
        if (deadline <= currentTime && !measuredRest.notified) {
          acknowledgeRestPlan(userId, workoutId, measuredRest.source_set_id);
          setAnnouncement('Плановый отдых завершён');
          const wasHidden = wasBackgrounded.current || document.visibilityState === 'hidden';
          if (
            wasHidden &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted'
          ) {
            new Notification('Плановый отдых завершён', {
              body: 'Далее: ' + nextLabel,
              tag: 'fit-rest-' + workoutId + '-' + measuredRest.source_set_id,
            });
          }
          wasBackgrounded.current = false;
          haptic('success');
        }
        // Keep counting until the user explicitly stops the interval.
        timer = window.setTimeout(update, 1000);
        return;
      }
      if (deadline <= currentTime) {
        if (expired) return;
        expired = true;
        const wasHidden = wasBackgrounded.current || document.visibilityState === 'hidden';
        removeStorage(storageKey);
        setDeadline(0);
        setCompletedNotice(`Отдых завершён · дальше: ${nextLabel}`);
        compactNotice();
        if (
          wasHidden &&
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted'
        ) {
          new Notification('Отдых завершён', {
            body: `Дальше: ${nextLabel}`,
            tag: `fit-rest-${workoutId}`,
          });
        }
        wasBackgrounded.current = false;
        haptic('success');
        return;
      }
      // Wake at the absolute deadline so timer drift cannot leave a stale 0:00 state.
      timer = window.setTimeout(update, Math.max(1, Math.min(1000, deadline - currentTime)));
    };
    update();
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pageshow', update);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
    };
  }, [compactNotice, deadline, measuredRest, nextLabel, storageKey, userId, workoutId]);
  useLayoutEffect(() => {
    const element = panel.current;
    const parent = element?.parentElement;
    if (!element || !parent) return;
    const updateClearance = () => {
      // Measure the workout column rather than the viewport: the panel must keep the
      // same horizontal alignment without tracking vertical scroll frame by frame.
      const bounds = parent.getBoundingClientRect();
      if (bounds.width > 0) {
        element.style.setProperty('--yfc-active-workout-rest-fixed-width', `${bounds.width}px`);
        const width = Math.min(bounds.width, element.getBoundingClientRect().width);
        element.style.setProperty(
          '--yfc-active-workout-rest-fixed-left',
          `${bounds.left + (bounds.width - width) / 2}px`,
        );
      }
      // Applying the column width can change the number of lines in the panel.
      const height = element.getBoundingClientRect().height;
      if (height > 0) {
        // A viewport-fixed mobile timer still reserves its full height in the workout grid.
        // The focus clearance remains larger than the visible panel for keyboard access.
        parent.style.setProperty('--yfc-active-workout-rest-clearance', `${height + 20}px`);
        parent.style.setProperty('--yfc-active-workout-rest-spacer-height', `${height}px`);
        parent
          .closest<HTMLElement>('.today-workout-focus')
          ?.style.setProperty('--workout-timer-space', `${height}px`);
      }
      restoreLayoutAnchor();
    };
    updateClearance();
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateClearance);
    observer?.observe(element);
    observer?.observe(parent);
    if (restSpacer.current) observer?.observe(restSpacer.current);
    window.addEventListener('resize', updateClearance);
    window.visualViewport?.addEventListener('resize', updateClearance);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateClearance);
      window.visualViewport?.removeEventListener('resize', updateClearance);
      parent.style.removeProperty('--yfc-active-workout-rest-clearance');
      parent
        .closest<HTMLElement>('.today-workout-focus')
        ?.style.removeProperty('--workout-timer-space');
      parent.style.removeProperty('--yfc-active-workout-rest-spacer-height');
      element.style.removeProperty('--yfc-active-workout-rest-fixed-left');
      element.style.removeProperty('--yfc-active-workout-rest-fixed-width');
    };
  }, [hasDeadline, allTimes, collapsed, showCompact, completedNotice, restoreLayoutAnchor]);

  useLayoutEffect(() => {
    restoreLayoutAnchor();
  }, [collapsed, showCompact, completedNotice, restoreLayoutAnchor]);

  useEffect(() => {
    const element = panel.current;
    const root = element?.parentElement;
    if (!element || !root) return;
    // Telegram owns keyboard resizing but not the sticky timer's occlusion area.
    // Recheck when an input takes focus and when the WebView keyboard changes size.
    const keepFocusedInputClear = () => {
      if (document.documentElement.dataset.yfcLayoutSurface !== 'telegram') return;
      const focused = document.activeElement;
      if (!(focused instanceof HTMLInputElement) || !root.contains(focused)) return;
      const top = focused.getBoundingClientRect().top;
      const clearance = element.getBoundingClientRect().bottom + 12;
      if (top < clearance) window.scrollBy({ top: top - clearance, behavior: 'instant' });
    };
    root.addEventListener('focusin', keepFocusedInputClear);
    window.visualViewport?.addEventListener('resize', keepFocusedInputClear);
    return () => {
      root.removeEventListener('focusin', keepFocusedInputClear);
      window.visualViewport?.removeEventListener('resize', keepFocusedInputClear);
    };
  }, [hasDeadline, collapsed, showCompact, completedNotice]);

  if (!deadline && !completedNotice && !restartCandidate) return null;
  const pauseCountdown = measuredRest && !measuredRest.needs_review && (
    <Button
      type="button"
      variant="secondary"
      className="countdown-pause"
      disabled={seconds === 0}
      aria-label={pausedAt == null ? 'Пауза обратного отсчёта' : 'Продолжить обратный отсчёт'}
      onClick={() => {
        const at = Date.now();
        const updated = toggleRestCountdown(userId, workoutId, measuredRest.start_mutation_id, at);
        if (!updated) return;
        setMeasuredRest(updated);
        setNow(at);
        setDeadline(updated.deadline);
        writeStorage(storageKey, updated.deadline);
        setAnnouncement(
          updated.countdown_paused_at == null
            ? 'Отсчёт продолжен'
            : 'Отсчёт приостановлен. Фактический отдых продолжает измеряться.',
        );
      }}
    >
      <span className="countdown-label">{pausedAt == null ? 'Пауза' : 'Продолжить'}</span>
      <Icon name={pausedAt == null ? 'week-nutrition-fasted' : 'week-in-progress'} size={20} />
    </Button>
  );
  const restActions = (quick = false) => (
    <>
      {[30, 60].map((extraSeconds) => (
        <Button
          key={extraSeconds}
          aria-label={`+${extraSeconds} сек`}
          type="button"
          variant="secondary"
          aria-disabled={Boolean(completedNotice)}
          tabIndex={completedNotice ? -1 : undefined}
          onClick={() => {
            if (!deadline || completedNotice) return;
            const currentTime = Date.now();
            const nextSession = measuredRest
              ? updateMeasuredRest(
                  userId,
                  workoutId,
                  measuredRest.source_set_id,
                  extraSeconds === 30 ? 'add30' : 'add60',
                  currentTime,
                )
              : null;
            const nextDeadline =
              nextSession?.deadline ?? Math.max(deadline, currentTime) + extraSeconds * 1000;
            if (nextSession) setMeasuredRest(nextSession);
            setNow(currentTime);
            setDeadline(nextDeadline);
            writeStorage(storageKey, nextDeadline);
            setAnnouncement(`К отдыху добавлено ${extraSeconds} секунд`);
          }}
        >
          <Icon name="plus" size={16} /> {extraSeconds} {quick ? 'с' : 'сек'}
        </Button>
      ))}
      {measuredRest && !measuredRest.needs_review && (
        <Button
          className="active-workout-rest__stop"
          type="button"
          aria-label="Стоп: завершить отдых"
          onClick={() => {
            const stoppedAt = Date.now();
            const result = updateMeasuredRest(
              userId,
              workoutId,
              measuredRest.source_set_id,
              'complete',
              stoppedAt,
            );
            setMeasuredRest(null);
            removeStorage(storageKey);
            setDeadline(0);
            setNow(stoppedAt);
            setCompletedNotice(
              result?.status === 'completed'
                ? 'Отдых завершён по отметке'
                : 'Нет достоверного замера отдыха',
            );
            compactNotice();
          }}
        >
          Стоп
        </Button>
      )}

      <Button
        type="button"
        variant="secondary"
        aria-disabled={Boolean(completedNotice)}
        tabIndex={completedNotice ? -1 : undefined}
        onClick={() => {
          if (completedNotice) return;
          if (measuredRest) {
            updateMeasuredRest(userId, workoutId, measuredRest.source_set_id, 'skip');
            setMeasuredRest(null);
          }
          removeStorage(storageKey);
          setDeadline(0);
          setNow(Date.now());
          setCompletedNotice(`Отдых пропущен · ${nextPosition}`);
          compactNotice();
        }}
      >
        Пропустить
      </Button>
    </>
  );
  const collapseRest = (
    <Button
      type="button"
      variant="ghost"
      className="active-workout-rest__collapse"
      aria-label="Свернуть таймер"
      onClick={(event) => {
        if (event.detail > 1) return;
        captureLayoutAnchor();
        setCollapsed(true);
        writeStorage(`${storageKey}:panel-collapsed`, true);
      }}
    >
      <Icon name="chevron-up" size={20} />
    </Button>
  );
  const restStatus = (
    <button
      type="button"
      className={quickRest ? 'workout-clock-status' : 'active-workout-rest__status'}
      aria-haspopup="dialog"
      aria-label={`Состояние отдыха: ${collapsedRestStatus}. Подробнее`}
      onClick={(event) => {
        // A second click from restart must not activate a newly placed control.
        if (event.detail > 1) return;
        event.currentTarget.focus();
        setRestDialog('sync');
      }}
    >
      {quickRest ? (
        restSaveError || isOfflineRest ? (
          collapsedRestStatus
        ) : (
          'Осталось'
        )
      ) : (
        <>
          {' '}
          {(hasPendingRest || restSaveError || isOfflineRest) && (
            <Icon name={restSaveError || isOfflineRest ? 'warning' : 'sync'} size={16} />
          )}
          <span role="status">{collapsedRestStatus}</span>
        </>
      )}
    </button>
  );
  const restPanel = (
    <aside
      ref={panel}
      {...glassProps('tinted')}
      className={restPanelClassName}
      aria-label="Отдых между подходами"
      onMouseDown={(event) => {
        if (event.target instanceof Element && event.target.closest('button'))
          event.preventDefault();
      }}
      onClick={(event) => event.stopPropagation()}
    >
      {needsReview ? (
        <div className="active-workout-rest__review">
          <Icon name="warning" size={20} />
          <div>
            <strong>Уточнить отдых</strong>
            <span>Время в фоне не засчитано</span>
          </div>
          <Button
            type="button"
            aria-haspopup="dialog"
            onClick={(event) => {
              if (event.detail > 1) return;
              event.currentTarget.focus();
              if (measuredRest) setRestDialog({ recoveryId: measuredRest.start_mutation_id });
            }}
          >
            Уточнить
          </Button>
        </div>
      ) : collapsed && isRunningRest ? (
        <div className="active-workout-rest__collapsed">
          <div>
            <strong role="status">{collapsedRestStatus}</strong>
            <span className="active-workout-rest__collapsed-times">
              Осталось{' '}
              <span role="timer" aria-label="Отдых" aria-live="off">
                {formatWorkoutDuration(seconds)}
              </span>
              {' · '}
              <span>ФАКТ {formatWorkoutDuration(measuredElapsedSeconds)}</span>
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            aria-label="Развернуть таймер"
            onClick={(event) => {
              if (event.detail > 1) return;
              captureLayoutAnchor();
              setAllTimes(true);
              setCollapsed(false);
              writeStorage(`${storageKey}:panel-collapsed`, false);
            }}
          >
            Развернуть
          </Button>
        </div>
      ) : (
        <>
          {!showCompact && (
            <div className="active-workout-rest__top">
              <div className="active-workout-rest__time">
                {quickRest ? restStatus : <span>ОСТАЛОСЬ</span>}
                <strong
                  role={completedNotice ? undefined : 'timer'}
                  aria-label="Отдых"
                  aria-live="off"
                >
                  {formatWorkoutDuration(seconds)}
                </strong>
              </div>
              {measuredRest && (
                <div className="active-workout-rest__actual">
                  <div className="active-workout-rest__actual-value">
                    <span>ФАКТ</span>
                    <strong aria-label="Время по отметке пользователя" aria-live="off">
                      {formatWorkoutDuration(measuredElapsedSeconds)}
                    </strong>
                  </div>
                </div>
              )}
              {!quickRest && restStatus}
              {quickRest && pauseCountdown}
              {isRunningRest && !timerMenu && collapseRest}
            </div>
          )}
          {quickRest && measuredRest && (
            <progress
              className="rest-progress"
              aria-label="Осталось до конца планового отдыха"
              max={Math.max(seconds, measuredRest.adjusted_seconds)}
              value={seconds}
            />
          )}
          <div className="active-workout-rest__actions" hidden={showCompact}>
            {restActions(quickRest && !desktopRest)}
            {quickRest && (
              <button
                className="workout-timer-menu"
                type="button"
                aria-label="Управление отдыхом"
                aria-haspopup="dialog"
                onClick={() => setTimerMenu(true)}
              >
                <Icon name="more-horizontal" size={20} />
              </button>
            )}
          </div>
          {showCompact && (
            <>
              {!terminalNoticeDismissed && (
                <button
                  type="button"
                  className="active-workout-rest__complete-summary"
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    if (event.detail > 1) return;
                    event.currentTarget.focus();
                    setRestDialog('sync');
                  }}
                >
                  {(hasPendingRest ||
                    restSaveError ||
                    isOfflineRest ||
                    terminalRestLabel.startsWith('Нет')) && (
                    <span className="active-workout-rest__complete-mark" aria-hidden="true">
                      <Icon
                        name={
                          restSaveError || isOfflineRest || terminalRestLabel.startsWith('Нет')
                            ? 'warning'
                            : 'sync'
                        }
                        size={16}
                      />
                    </span>
                  )}
                  <span className="active-workout-rest__complete-copy">{terminalRestLabel}</span>
                  {isCompletedLatestRest && latestRest?.measured_seconds != null && (
                    <span className="active-workout-rest__complete-copy">
                      ФАКТ {formatWorkoutDuration(latestRest.measured_seconds)}
                    </span>
                  )}
                </button>
              )}
              {(restartCandidate || !terminalNoticeDismissed) && (
                <div className="active-workout-rest__complete-actions">
                  {restartCandidate && (
                    <Button
                      type="button"
                      onClick={() => {
                        if (
                          !restartCandidate ||
                          restRecords.some((row) => row.status === 'running')
                        )
                          return;
                        const started = restartMeasuredRest(
                          userId,
                          workoutId,
                          restartCandidate.start_mutation_id,
                          Date.now(),
                        );
                        if (!started) return;
                        setNow(Date.now());
                        setMeasuredRest(started);
                        setDeadline(started.deadline);
                        setCompletedNotice(null);
                        setTerminalNoticeDismissed(false);
                        setCompact(false);
                        setCollapsed(false);
                        setRestSaveError(null);
                        setAnnouncement('Новый интервал отдыха');
                        writeStorage(storageKey, started.deadline);
                        writeStorage(`${storageKey}:panel-collapsed`, false);
                      }}
                    >
                      Новый отдых
                    </Button>
                  )}
                  {!terminalNoticeDismissed && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        captureLayoutAnchor();
                        setTerminalNoticeDismissed(Boolean(restartCandidate));
                        setCompletedNotice(null);
                        setCompact(false);
                      }}
                    >
                      Скрыть
                    </Button>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}
      <span className="sr-only" role="status" aria-atomic="true">
        {needsReview
          ? 'Уточните длительность отдыха или не учитывайте замер'
          : (completedNotice ?? announcement)}
      </span>
    </aside>
  );
  return (
    <>
      {restPanel}
      <div ref={restSpacer} className="active-workout-rest-spacer" aria-hidden="true" />
      {timerMenu && isRunningRest && (
        <WorkoutSheet title="Отдых между подходами" onClose={() => setTimerMenu(false)}>
          <div
            className="workout-timer-controls"
            onClick={(event) => {
              if ((event.target as Element).closest('button')) setTimerMenu(false);
            }}
          >
            <div>
              Осталось<strong>{formatWorkoutDuration(seconds)}</strong>
            </div>
            <div>
              По таймеру<strong>{formatWorkoutDuration(measuredElapsedSeconds)}</strong>
            </div>
            {pauseCountdown}
            {restActions()}
            <button
              type="button"
              onClick={() => {
                captureLayoutAnchor();
                setAllTimes(true);
              }}
            >
              Показать оба таймера
            </button>
            <button
              type="button"
              onClick={() => {
                captureLayoutAnchor();
                setCollapsed(true);
                writeStorage(`${storageKey}:panel-collapsed`, true);
              }}
            >
              Свернуть таймер
            </button>
          </div>
        </WorkoutSheet>
      )}
      {restDialogOpen &&
        createPortal(
          <div
            className="modal app-section--design-v2 active-workout-rest-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`rest-dialog-title-${workoutId}`}
            aria-describedby={`rest-dialog-description-${workoutId}`}
          >
            <button
              type="button"
              className="modal__backdrop"
              aria-label="Закрыть сведения об отдыхе"
              onClick={(event) => {
                if (event.detail <= 1) setRestDialog(null);
              }}
            />
            <div
              className="modal__panel active-workout-rest-dialog__panel"
              ref={restDialogRef}
              tabIndex={-1}
            >
              <header className="active-workout-rest-dialog__header">
                <h2 id={`rest-dialog-title-${workoutId}`}>{restDialogTitle}</h2>
                <IconButton
                  type="button"
                  className="active-workout-rest-dialog__close"
                  aria-label="Закрыть сведения об отдыхе"
                  onClick={() => setRestDialog(null)}
                >
                  <CloseIcon />
                </IconButton>
              </header>
              {!quickRest && isRunningRest && pauseCountdown}
              {recoveryDialogOpen && measuredRest?.needs_review && (
                <section
                  className="active-workout-rest__recovery"
                  role="group"
                  aria-label="Уточнение фактического отдыха"
                >
                  <p id={`rest-dialog-description-${workoutId}`}>
                    Приложение было неактивно, поэтому прошедшее время не считается достоверным
                    замером.
                  </p>
                  <label htmlFor={`rest-recovery-${workoutId}`}>Фактическое время, минуты</label>
                  <input
                    aria-invalid={Boolean(recoveryValidation)}
                    aria-describedby={
                      recoveryValidation ? `rest-recovery-error-${workoutId}` : undefined
                    }
                    id={`rest-recovery-${workoutId}`}
                    type="text"
                    inputMode="decimal"
                    className="ui-input"
                    placeholder="Например, 2,5"
                    value={recoveredMinutes}
                    onChange={(event) => {
                      setRecoveredMinutes(event.target.value);
                      setRecoveryValidation('');
                    }}
                  />
                  {recoveryValidation && (
                    <span id={`rest-recovery-error-${workoutId}`} role="alert">
                      {recoveryValidation}
                    </span>
                  )}
                  <div className="active-workout-rest__recovery-actions">
                    <Button
                      variant="secondary"
                      type="button"
                      onClick={() => {
                        updateMeasuredRest(userId, workoutId, measuredRest.source_set_id, 'skip');
                        setMeasuredRest(null);
                        removeStorage(storageKey);
                        setDeadline(0);
                        setCompletedNotice('Отдых не учитывается');
                        setRestDialog(null);
                        compactNotice();
                      }}
                    >
                      Не учитывать
                    </Button>
                    <Button
                      type="button"
                      onClick={() => {
                        const value = Number(recoveredMinutes.trim().replace(',', '.'));
                        const correctedSeconds = Math.round(value * 60);
                        if (
                          !recoveredMinutes.trim() ||
                          !Number.isFinite(value) ||
                          correctedSeconds < 0 ||
                          correctedSeconds > 86400
                        ) {
                          setRecoveryValidation('Введите время от 0 до 1440 минут');
                          return;
                        }
                        const result = updateMeasuredRest(
                          userId,
                          workoutId,
                          measuredRest.source_set_id,
                          'complete',
                          Date.now(),
                          correctedSeconds,
                        );
                        if (result?.status !== 'completed') {
                          setRecoveryValidation(
                            'Не удалось сохранить уточнение. Попробуйте ещё раз.',
                          );
                          return;
                        }
                        setMeasuredRest(null);
                        removeStorage(storageKey);
                        setDeadline(0);
                        setCompletedNotice('Отдых сохранён по вашей отметке');
                        setRestDialog(null);
                        compactNotice();
                      }}
                    >
                      Сохранить время
                    </Button>
                  </div>
                </section>
              )}

              {syncDialogOpen && (
                <p
                  id={`rest-dialog-description-${workoutId}`}
                  role={restSaveError ? 'alert' : 'status'}
                >
                  {restSaveError ??
                    (hasPendingRest
                      ? `${restPendingLabel}. Данные сохранены на устройстве и ожидают синхронизации.`
                      : isOfflineRest
                        ? 'Нет сети. Таймер продолжает работать. Данные сохранены на устройстве.'
                        : 'Данные отдыха синхронизированы.')}
                </p>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

export function TodayWorkout({
  embedded = false,
  today,
  onCompletionClose,
}: {
  embedded?: boolean;
  today?: string;
  onCompletionClose?: () => void;
}) {
  const { toast, confirm } = useFeedback();
  const { user } = useAuth();
  const capabilities = useRuntimeCapabilities();
  const dateRestrictionRef = useRef<HTMLParagraphElement>(null);
  const queryClient = useQueryClient();
  const [guide, setGuide] = useState<{ id: number; title: string } | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [previews, setPreviews] = useState<
    Record<
      number,
      {
        source: Workout['exercises'][number]['progression_guidance'];
        value: Workout['exercises'][number]['progression_guidance'];
      }
    >
  >({});
  const [dismissedGuidance, setDismissedGuidance] = useState<Set<number>>(() => new Set());
  const [expandedExercises, setExpandedExercises] = useState<Set<number>>(() => new Set());
  const [completionFeedback, setCompletionFeedback] = useState<{ exerciseId: number } | null>(null);
  const [executionModes, setExecutionModes] = useState<Record<number, 'bilateral' | SideMode>>({});
  const [modeChoicesOpen, setModeChoicesOpen] = useState<Set<number>>(() => new Set());
  const [modeSaving, setModeSaving] = useState<Set<number>>(() => new Set());
  const [planEdit, setPlanEdit] = useState<{ exerciseId: number; setId: number } | null>(null);

  useEffect(() => {
    if (!completionFeedback) return;
    const clearWhenHidden = () => {
      if (
        document.visibilityState === 'hidden' ||
        document.documentElement.dataset.yfcViewportActive === 'false'
      )
        setCompletionFeedback(null);
    };
    const timer = window.setTimeout(() => setCompletionFeedback(null), 450);
    const observer = new MutationObserver(clearWhenHidden);
    observer.observe(document.documentElement, { attributeFilter: ['data-yfc-viewport-active'] });
    document.addEventListener('visibilitychange', clearWhenHidden);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener('visibilitychange', clearWhenHidden);
    };
  }, [completionFeedback]);
  const workout = useQuery({
    queryKey: ['workout', 'today'],
    queryFn: () => api<Workout>('/api/v1/workouts/today'),
    initialData: () => (user ? loadCurrentActiveWorkoutSnapshot(user.id) : undefined),
    initialDataUpdatedAt: 0,
    refetchOnReconnect: false,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 1,
  });
  const sharedSync = useContext(ActiveWorkoutSyncContext);
  const localSync = useActiveWorkoutQueue(
    sharedSync ? undefined : user?.id,
    sharedSync ? undefined : workout.data,
  );
  const activeSync = sharedSync ?? localSync;
  const online = useOnlineStatus();
  const historyEnabled = Boolean(
    user?.id &&
    workout.data &&
    online &&
    !workout.isFetching &&
    !workout.isError &&
    activeSync.pendingCount === 0 &&
    !['pending', 'syncing', 'offline', 'error', 'conflict'].includes(activeSync.syncState),
  );
  const setHistory = useQuery({
    queryKey: ['workout', 'set-history', user?.id, workout.data?.id, workout.dataUpdatedAt],
    queryFn: ({ signal }) =>
      api<WorkoutSetHistory>(`/api/v1/workouts/${workout.data!.id}/set-history`, {
        signal,
        cache: 'no-store',
      }),
    enabled: historyEnabled,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
  });
  const historyState: SetHistoryState = !online
    ? 'offline'
    : workout.isError || ['error', 'conflict'].includes(activeSync.syncState) || setHistory.isError
      ? 'unavailable'
      : !historyEnabled || setHistory.isFetching || setHistory.isPending
        ? 'loading'
        : 'ready';
  useScreenWakeLock(workout.data?.status === 'in_progress');
  const [finishMotionWorkoutId, setFinishMotionWorkoutId] = useState<number | null>(null);
  const consumeFinishMotion = useCallback(() => setFinishMotionWorkoutId(null), []);
  const mutation = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown }) =>
      api<Workout | void>(path, { method, body }),
    onSuccess: async (result, variables) => {
      if (variables.path.endsWith('/finish')) {
        trackCoreProductEvent(
          { name: 'workout_completed', surface: productEventSurface() },
          'workout_completed',
        );
        trackProductEvent(
          {
            name: 'next_action_completed',
            surface: productEventSurface(),
            action_kind: 'active_workout',
            position: 'primary',
          },
          { dedupe: 'session', dedupeKey: 'next-action:active-workout:completed' },
        );
        if (user?.has_workout_history === false) {
          trackGrowthEvent('first_workout_completed', { dedupe: 'session' });
        }
        if (result) {
          if (result.status === 'completed') setFinishMotionWorkoutId(result.id);
          await reconcileFinishedWorkout(queryClient, result, activeSync.clear);
        } else {
          await activeSync.clear();
          await queryClient.invalidateQueries({ queryKey: ['workout'] });
        }
        window.dispatchEvent(new Event(PWA_SAFE_UPDATE_EVENT));
        haptic('success');
      } else {
        if (variables.path.endsWith('/start')) {
          trackCoreProductEvent(
            { name: 'workout_started', surface: productEventSurface() },
            'workout_started',
          );
          if (user?.has_workout_history === false) {
            trackGrowthEvent('first_workout_started', { dedupe: 'session' });
          }
        }
        await queryClient.invalidateQueries({ queryKey: ['workout'] });
      }
    },
    onError: (reason) => {
      haptic('error');
      toast((reason as Error).message, 'error');
    },
  });
  const completed = useMemo(
    () =>
      workout.data?.exercises
        .flatMap((item) => item.sets)
        .filter(
          (item) => activeSync.pendingBySet.get(item.id)?.values.is_completed ?? item.is_completed,
        ).length ?? 0,
    [activeSync.pendingBySet, workout.data],
  );
  const total = useMemo(
    () => workout.data?.exercises.flatMap((item) => item.sets).length ?? 0,
    [workout.data],
  );
  const [completionNavigation, setCompletionNavigation] = useState<{
    setId: number;
    accepted: boolean;
  } | null>(null);
  const navigatedCompletion = useRef<typeof completionNavigation>(null);
  const autosaveSetId = useRef<number | null>(null);
  const enqueueSet = async (
    setId: number,
    version: number,
    values: ActiveWorkoutSetValues,
    immediate?: boolean,
    completing = false,
  ) => {
    autosaveSetId.current = !immediate && !values.is_completed ? setId : null;
    const navigation = completing ? { setId, accepted: false } : null;
    if (navigation) setCompletionNavigation(navigation);
    const accepted = await activeSync.enqueue(setId, version, values, immediate);
    if (navigation)
      setCompletionNavigation((current) =>
        current === navigation ? (accepted ? { setId, accepted: true } : navigation) : current,
      );
    return accepted;
  };
  const [selectedExercise, setSelectedExercise] = useState<number>();
  const [overviewOpen, setOverviewOpen] = useState(false);
  const [showNavigation, setShowNavigation] = useState(false);
  const [tool, setTool] = useState<{ id: number; name: string }>();
  const [exerciseMenu, setExerciseMenu] = useState(false);
  const [headerHistory, setHeaderHistory] = useState<number>();
  const [extrasHost, setExtrasHost] = useState<HTMLDivElement | null>(null);
  const [selectedRow, selectRow] = useState<number>();
  const appendSet = useMutation({
    mutationFn: ({ id, exerciseId, tail }: { id: number; exerciseId: number; tail: number }) =>
      api<Workout>(
        `/api/v1/workouts/${id}/exercises/${exerciseId}/working-sets?after_set_id=${tail}`,
        { method: 'POST' },
      ),
    onSuccess: async (updated, { exerciseId }) => {
      const added = updated.exercises.find((item) => item.id === exerciseId)?.sets.at(-1);
      await queryClient.invalidateQueries({ queryKey: ['workout'] });
      if (added) {
        setSelectedExercise(exerciseId);
        selectRow(added.id);
        requestAnimationFrame(() =>
          document
            .querySelector(`[data-workout-set-id="${added.id}"]`)
            ?.scrollIntoView({ block: 'center' }),
        );
      }
    },
    onError: (reason) => {
      toast((reason as Error).message, 'error');
      void queryClient.invalidateQueries({ queryKey: ['workout'] });
    },
  });
  const currentSet = (() => {
    if (!workout.data) return null;
    for (const { item: exercise } of currentFirst(workout.data.exercises, selectedExercise)) {
      for (const { item: set } of currentFirst(exercise.sets, selectedRow)) {
        const isCompleted =
          activeSync.pendingBySet.get(set.id)?.values.is_completed ?? set.is_completed;
        if (
          !isCompleted ||
          (completionNavigation?.setId === set.id && !completionNavigation.accepted)
        )
          return { exercise, set };
      }
    }
    return null;
  })();
  const currentSetId = currentSet?.set.id;
  const clearActiveState = activeSync.clear;
  const pendingActiveCount = activeSync.pendingCount;

  useEffect(() => {
    let frame: number | undefined;
    let pointerActive = false;
    let manualScroll = false;
    let pointerStartY = 0;
    let correctionPending = false;
    let focusedRow: Element | null = null;
    let focusResetFrame: number | undefined;
    const telegramSurface = isTelegramSurface();
    const standalonePwa = !telegramSurface && isPwaStandalone();
    const root = document.documentElement;
    let focusPlacementPending = false;
    let focusGeometry: number[] = [];
    if (standalonePwa) root.dataset.yfcPwaFocusPlacement = 'true';
    const safeArea = standalonePwa ? document.createElement('div') : null;
    if (safeArea) {
      safeArea.style.cssText =
        'position:fixed;visibility:hidden;pointer-events:none;height:var(--yfc-layout-safe-top,0px)';
      document.body.append(safeArea);
    }
    const keepFieldsVisible = () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        if (manualScroll) return;
        // Only focus owns PWA placement; typing/ACK and native pan must not restart it.
        if (standalonePwa && !focusPlacementPending) return;
        // A pressed control must stay under the pointer until its click is delivered.
        if (pointerActive) {
          correctionPending = true;
          return;
        }
        correctionPending = false;
        const editingRir = document.activeElement?.matches('.active-workout-rir button');
        if (!editingWorkoutField() && !editingRir) return;
        if (standalonePwa && editingWorkoutField()) {
          // Standalone iOS owns focus visibility; app scroll would compete with native keyboard pan.
          focusPlacementPending = false;
          return;
        }
        const input = document.activeElement as HTMLElement;
        const controls = input.closest('.active-workout-set__controls') ?? input;
        const box = controls.getBoundingClientRect();
        const inputBox = input.getBoundingClientRect();
        // iOS can settle the visual viewport by a small fraction of the field height.
        const visibilityTolerance = standalonePwa ? Math.max(1, inputBox.height * 0.05) : 1;
        const viewport = window.visualViewport;
        const top = viewport?.offsetTop ?? 0;
        let bottom = top + (viewport?.height ?? window.innerHeight);
        const timer = document.querySelector('.active-workout-rest')?.getBoundingClientRect();
        let safeTop = top + (safeArea?.getBoundingClientRect().height ?? 0);
        if (!standalonePwa && timer && timer.bottom > top && timer.top < bottom)
          safeTop = Math.max(safeTop, timer.bottom);
        if (standalonePwa) {
          const dockElement = document.getElementById('appBottomNav');
          const dock = dockElement?.getBoundingClientRect();
          if (
            dockElement &&
            getComputedStyle(dockElement).visibility !== 'hidden' &&
            dock &&
            dock.height > 0 &&
            dock.top > safeTop
          )
            bottom = Math.min(bottom, dock.top);
          // Do not reserve a sticky panel that is not covering the active field.
          if (
            timer &&
            timer.bottom > top &&
            timer.top < bottom &&
            timer.bottom > inputBox.top &&
            timer.top < inputBox.bottom
          )
            safeTop = Math.max(safeTop, timer.bottom);
          const geometry = [top, bottom, safeTop, window.scrollY, inputBox.top, inputBox.bottom];
          if (
            geometry.some(
              (value, index) => Math.abs(value - (focusGeometry[index] ?? Infinity)) > 0.5,
            )
          ) {
            focusGeometry = geometry;
            // Measure native focus geometry before correcting an occluded field.
            keepFieldsVisible();
            return;
          }
          if (
            inputBox.top >= safeTop - visibilityTolerance &&
            inputBox.bottom <= bottom + visibilityTolerance
          )
            return;
        }
        // Leave room for viewport rounding when the full set fits above the keyboard.
        if (
          !standalonePwa &&
          document.documentElement.dataset.yfcKeyboard === 'visible' &&
          controls.closest('.strength-set.is-current') &&
          box.height + 8 <= bottom - safeTop
        )
          bottom -= 8;
        // The dock can return after focus leaves a number field for RIR.
        // Include the following summary only when both controls fit together.
        if (editingRir && !standalonePwa) {
          const dock = document.getElementById('appBottomNav')?.getBoundingClientRect();
          const next = controls
            .closest('.compact-set')
            ?.nextElementSibling?.querySelector('.set-summary')
            ?.getBoundingClientRect();
          if (dock?.height && dock.top > safeTop) {
            bottom = Math.min(bottom, dock.top - 8);
            if (
              next &&
              next.top < dock.bottom &&
              next.bottom - box.top <= bottom - safeTop &&
              next.bottom > bottom
            ) {
              window.scrollBy({ top: Math.ceil(next.bottom - bottom), behavior: 'instant' });
              return;
            }
          }
        }
        const topOccluded = inputBox.top < safeTop - visibilityTolerance;
        const target =
          standalonePwa && !topOccluded
            ? inputBox
            : box.height <= bottom - safeTop
              ? box
              : inputBox;
        const delta =
          target.top < safeTop ? target.top - safeTop : Math.max(0, target.bottom - bottom);
        // Ignore subpixel observer noise; visible displacement still gets corrected.
        if (Math.abs(delta) > 1) {
          window.scrollBy({ top: delta, behavior: 'instant' });
        }
      });
    };
    const pointerDown = (event: PointerEvent) => {
      pointerActive = true;
      // A timer action can be taken while inspecting an earlier set. Keep that position.
      manualScroll =
        event.target instanceof Element && Boolean(event.target.closest('.active-workout-rest'));
      pointerStartY = event.clientY;
    };
    const pointerMove = (event: PointerEvent) => {
      if (!pointerActive || Math.abs(event.clientY - pointerStartY) <= 8) return;
      manualScroll = true;
      focusPlacementPending = false;
      correctionPending = false;
    };
    const pointerEnd = () => {
      pointerActive = false;
      if (manualScroll) {
        correctionPending = false;
        return;
      }
      if (correctionPending) keepFieldsVisible();
    };
    const viewport = window.visualViewport;
    let viewportTop = viewport?.offsetTop;
    let viewportHeight = viewport?.height ?? window.innerHeight;
    let windowHeight = window.innerHeight;
    const panViewport = () => {
      const nextTop = viewport?.offsetTop ?? 0;
      if (nextTop === viewportTop) return;
      viewportTop = nextTop;
      if (standalonePwa) {
        if (focusPlacementPending) keepFieldsVisible();
        return;
      }
      keepFieldsVisible();
    };
    const resizeViewport = () => {
      const nextHeight = viewport?.height ?? window.innerHeight;
      const changed = Math.abs(nextHeight - viewportHeight) > 0.5;
      viewportHeight = nextHeight;
      if (!standalonePwa || changed) {
        keepFieldsVisible();
      }
    };
    const resizeWindow = () => {
      const changed = Math.abs(window.innerHeight - windowHeight) > 0.5;
      windowHeight = window.innerHeight;
      if (!standalonePwa || changed) {
        keepFieldsVisible();
      }
    };
    const observer = new ResizeObserver(keepFieldsVisible);
    const scrollWindow = () => {
      if (standalonePwa && focusPlacementPending) keepFieldsVisible();
    };
    const focus = () => {
      manualScroll = false;
      focusPlacementPending = true;
      focusGeometry = [];
      observer.disconnect();
      const row = document.activeElement?.closest('.active-workout-set');
      if (
        row &&
        (editingWorkoutField() || document.activeElement?.matches('.active-workout-rir button'))
      ) {
        if (focusedRow !== row) {
          // Stop an in-flight completion scroll before the keyboard takes over positioning.
          if (!standalonePwa)
            window.scrollTo({ top: window.scrollY, left: window.scrollX, behavior: 'instant' });
          focusedRow = row;
        }
        observer.observe(row);
        const dock = document.getElementById('appBottomNav');
        if (dock && document.activeElement?.matches('.active-workout-rir button'))
          observer.observe(dock);
      } else {
        focusedRow = null;
      }
      keepFieldsVisible();
    };
    const focusOut = () => {
      if (focusResetFrame !== undefined) window.cancelAnimationFrame(focusResetFrame);
      focusResetFrame = window.requestAnimationFrame(() => {
        focusResetFrame = undefined;
        if (
          !editingWorkoutField() &&
          !document.activeElement?.matches('.active-workout-rir button')
        ) {
          focusedRow = null;
          focusPlacementPending = false;
        }
      });
    };
    const input = () => {
      focusPlacementPending = false;
    };
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', focusOut);
    document.addEventListener('input', input, true);
    document.addEventListener('pointerdown', pointerDown, true);
    document.addEventListener('pointermove', pointerMove, true);
    document.addEventListener('pointerup', pointerEnd, true);
    document.addEventListener('pointercancel', pointerEnd, true);
    viewport?.addEventListener('resize', resizeViewport);
    viewport?.addEventListener('scroll', panViewport);
    window.addEventListener('resize', resizeWindow);
    window.addEventListener('scroll', scrollWindow, { passive: true });
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame);
      if (focusResetFrame !== undefined) window.cancelAnimationFrame(focusResetFrame);
      observer.disconnect();
      safeArea?.remove();
      if (standalonePwa) delete root.dataset.yfcPwaFocusPlacement;
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', focusOut);
      document.removeEventListener('input', input, true);
      document.removeEventListener('pointerdown', pointerDown, true);
      document.removeEventListener('pointermove', pointerMove, true);
      document.removeEventListener('pointerup', pointerEnd, true);
      document.removeEventListener('pointercancel', pointerEnd, true);
      viewport?.removeEventListener('resize', resizeViewport);
      viewport?.removeEventListener('scroll', panViewport);
      window.removeEventListener('resize', resizeWindow);
      window.removeEventListener('scroll', scrollWindow);
    };
  }, []);

  useEffect(() => {
    if (
      user &&
      pendingActiveCount === 0 &&
      workout.error instanceof ApiError &&
      workout.error.status === 404
    ) {
      const stale = loadCurrentActiveWorkoutSnapshot(user.id);
      if (stale) void clearActiveState();
    }
  }, [clearActiveState, pendingActiveCount, user, workout.error]);

  useLayoutEffect(() => {
    if (!completionNavigation?.accepted || navigatedCompletion.current === completionNavigation)
      return;
    // Let the newly-current RIR row and the rest timer settle before taking
    // the one allowed completion-navigation scroll measurement.
    let layoutFrame: number | null = null;
    const frame = window.requestAnimationFrame(() => {
      layoutFrame = window.requestAnimationFrame(() => {
        navigatedCompletion.current = completionNavigation;
        // Only acceptance owns navigation; autosave and later queue acknowledgements do not.
        const focused = document.activeElement;
        if (
          focused instanceof HTMLElement &&
          focused.closest(`[data-workout-set-id="${completionNavigation.setId}"]`)
        )
          focused.blur();
        if (!currentSetId || editingWorkoutField()) return;
        const row = document.querySelector<HTMLElement>(`[data-workout-set-id="${currentSetId}"]`);
        const controls = row?.querySelector<HTMLElement>('.active-workout-set__controls');
        if (!controls) return;
        const viewport = window.visualViewport;
        const top = viewport?.offsetTop ?? 0;
        const bottom = top + (viewport?.height ?? window.innerHeight);
        const timer = document.querySelector('.active-workout-rest')?.getBoundingClientRect();
        const dock = document.getElementById('appBottomNav')?.getBoundingClientRect();
        const safeTop =
          Math.max(top, timer && timer.top < bottom && timer.bottom > top ? timer.bottom : top) + 8;
        const safeBottom =
          Math.min(bottom, dock && dock.height > 0 && dock.top > safeTop ? dock.top : bottom) - 8;
        const fields = controls.getBoundingClientRect();
        const exercise = row?.closest('.active-workout-exercise');
        const sameExercise = exercise?.querySelector(
          `[data-workout-set-id="${completionNavigation.setId}"]`,
        );
        // On exercise change keep its name in view when it fits together with the controls.
        const heading = !sameExercise && exercise?.querySelector('.active-workout-exercise__head');
        const next = row?.nextElementSibling
          ?.querySelector('.set-summary')
          ?.getBoundingClientRect();
        const available = safeBottom - safeTop;
        const end = next && next.bottom - fields.top <= available ? next.bottom : fields.bottom;
        const start = heading
          ? heading.getBoundingClientRect().top
          : (row?.getBoundingClientRect().top ?? fields.top);
        const first = end - start <= available ? start : fields.top;
        const box = { top: first, bottom: end, height: end - first };
        if (box.top >= safeTop && box.bottom <= safeBottom) return;
        const targetTop = safeTop + Math.max(0, (safeBottom - safeTop - box.height) / 2);
        let delta = box.top - targetTop;
        // Keep the newly active controls fully within the available viewport.
        // Taller RIR controls must not be pushed under the sticky timer just to
        // clear the following (non-current) set from the dock.
        const minScroll = box.bottom - safeBottom;
        const maxScroll = box.top - safeTop;
        if (minScroll <= maxScroll) {
          delta = Math.max(minScroll, Math.min(delta, maxScroll));
        }
        window.scrollBy({ top: Math.ceil(delta), behavior: 'instant' });
      });
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (layoutFrame !== null) window.cancelAnimationFrame(layoutFrame);
    };
  }, [completionNavigation, currentSetId]);

  useEffect(() => {
    if (!isTelegramSurface() && isPwaStandalone()) return;
    if (pendingActiveCount !== 0 || autosaveSetId.current !== currentSetId || editingWorkoutField())
      return;
    const frame = window.requestAnimationFrame(() => {
      if (editingWorkoutField() || autosaveSetId.current !== currentSetId) return;
      const row = document.querySelector<HTMLElement>(
        '[data-workout-set-id="' + currentSetId + '"]',
      );
      const controls = row?.querySelector('.active-workout-set__controls')?.getBoundingClientRect();
      const dock = document.getElementById('appBottomNav')?.getBoundingClientRect();
      const timer = document.querySelector('.active-workout-rest')?.getBoundingClientRect();
      if (!row || !controls || !dock?.height || !timer) return;
      const viewport = window.visualViewport;
      const top = Math.max(viewport?.offsetTop ?? 0, timer.bottom);
      const viewportBottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? innerHeight);
      const bottom = Math.min(viewportBottom, dock.top > top ? dock.top : viewportBottom) - 8;
      const next = row.nextElementSibling?.querySelector('.set-summary')?.getBoundingClientRect();
      const last =
        next && next.top < dock.bottom && next.bottom - controls.top <= bottom - top
          ? next.bottom
          : controls.bottom;
      const delta = Math.min(last - bottom, controls.top - top);
      if (delta > 0) window.scrollBy({ top: Math.ceil(delta), behavior: 'instant' });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [currentSetId, pendingActiveCount]);

  if (workout.isLoading)
    return (
      <Card title="Тренировка сегодня">
        <LoadingState />
      </Card>
    );
  if (
    workout.error instanceof ApiError &&
    workout.error.status === 404 &&
    activeSync.pendingCount === 0
  )
    return (
      <Card title="Тренировка сегодня">
        <EmptyState title="Сегодня отдых" text="На сегодня тренировка не назначена." />
      </Card>
    );
  if (
    !workout.data ||
    (workout.error &&
      !(
        workout.error instanceof ApiError &&
        (workout.error.status === 0 ||
          (workout.error.status === 404 && activeSync.pendingCount > 0))
      ))
  )
    return (
      <Card title="Тренировка сегодня">
        <ErrorState
          message={(workout.error as Error)?.message || 'Нет данных'}
          retry={() => void workout.refetch()}
        />
      </Card>
    );

  const data = workout.data;
  const recoveryWorkout: WorkoutScheduleItem = {
    id: data.id,
    scheduled_date: data.scheduled_date,
    scheduled_time: data.scheduled_time,
    title: data.title,
    status: data.status,
    day_number: data.day_number,
    week_number: data.week_number,
  };
  const started = data.status === 'in_progress';
  const isWorkoutDay =
    data.scheduled_date ===
    (today ?? dateInputValue(new Date(), user?.profile?.timezone || 'Europe/Moscow'));
  const hasCardio = data.exercises.some((exercise) => exercise.metric_type === 'cardio');
  const nextLabel = currentSet
    ? currentSet.exercise.metric_type === 'cardio'
      ? currentSet.exercise.exercise_title
      : `${currentSet.exercise.exercise_title}, подход ${currentSet.set.set_number}`
    : 'завершить тренировку';
  const syncFailed = activeSync.syncState === 'error' || activeSync.syncState === 'conflict';
  const syncInProgress = activeSync.syncState === 'syncing';
  const syncOffline = activeSync.syncState === 'offline';
  const needsComparison = !!(activeSync.planConflict || activeSync.sideConflict);
  const count = activeSync.pendingCount;
  const waiting =
    !online ||
    count > 0 ||
    syncFailed ||
    syncInProgress ||
    syncOffline ||
    needsComparison ||
    activeSync.syncState === 'pending';
  const unit =
    count !== activeSync.pendingBySet.size
      ? plural(count, 'изменение', 'изменения', 'изменений')
      : hasCardio
        ? plural(count, 'этап', 'этапа', 'этапов')
        : plural(count, 'подход', 'подхода', 'подходов');
  const syncText =
    !activeSync.durable && waiting && !syncFailed
      ? 'Хранилище недоступно'
      : !online && !count && !syncFailed
        ? 'Нет сети'
        : syncFailed
          ? 'Требуется действие'
          : syncInProgress
            ? 'Синхронизация…'
            : activeSync.pendingCount > 0
              ? syncOffline
                ? 'Сохранено на устройстве'
                : 'Сохранение…'
              : 'Синхронизировано';
  const syncNeedsAction = syncFailed || (activeSync.pendingCount > 0 && syncOffline);
  const finishHint = needsComparison
    ? 'Сравните версии в упражнении.'
    : syncInProgress
      ? 'Синхронизация…'
      : !online
        ? 'Нет сети. Дождитесь подключения.'
        : syncOffline || syncFailed
          ? activeSync.syncState === 'conflict'
            ? 'Изменения не совпадают. Проверьте результаты.'
            : 'Не удалось отправить результаты.'
          : 'Ожидаем подтверждения сервера.';
  const adaptationEntry =
    (data.status === 'planned' && isWorkoutDay) || started ? (
      capabilities.canMutatePrograms ? (
        <WorkoutAdaptation
          key={data.status}
          workout={data}
          safetyOnly={started}
          safetyNoteOnly={!isWorkoutDay}
        />
      ) : (
        <p className="muted demo-capability-notice" role="status">
          Изменение плана тренировки доступно после входа.
        </p>
      )
    ) : null;

  if (data.status === 'completed') {
    return (
      <WorkoutCompletionSummary
        readOnly={!capabilities.canMutateProgress}
        workout={data}
        onReturnToday={onCompletionClose}
        playFinishMotion={finishMotionWorkoutId === data.id}
        onFinishMotionConsumed={consumeFinishMotion}
      />
    );
  }

  const editedExercise = data.exercises.find((item) => item.id === planEdit?.exerciseId);
  const editedSet = editedExercise?.sets.find((item) => item.id === planEdit?.setId);
  if (planEdit && editedExercise && editedSet && started) {
    return (
      <WorkoutSetPlanEditor
        exercise={editedExercise}
        set={editedSet}
        pendingBySet={activeSync.pendingBySet}
        online={online}
        ready={
          activeSync.durable &&
          activeSync.pendingCount === 0 &&
          !workout.isFetching &&
          !workout.isError &&
          !['pending', 'syncing', 'offline', 'error', 'conflict'].includes(activeSync.syncState)
        }
        onClose={() => setPlanEdit(null)}
        onApply={activeSync.changePlannedTarget}
      />
    );
  }
  const isDone = (set: WorkoutSet) =>
    activeSync.pendingBySet.get(set.id)?.values.is_completed ?? set.is_completed;
  const finishWorkout = async () => {
    if (waiting || mutation.isPending) return;
    if (!(await activeSync.flushNow())) {
      haptic('error');
      toast('Сначала синхронизируйте результаты.', 'error');
      return;
    }
    const incomplete = total - completed;
    if (
      incomplete > 0 &&
      !(await confirm({
        title: 'Завершить неполную тренировку?',
        message: `Не отмечено ${hasCardio ? 'этапов' : 'подходов'}: ${incomplete}. Их можно оставить незаполненными и завершить тренировку.`,
        confirmText: 'Завершить',
        danger: false,
      }))
    )
      return;
    mutation.mutate({
      path: `/api/v1/workouts/${data.id}/finish`,
      method: 'POST',
      body: incomplete > 0 ? { confirm_incomplete: true } : undefined,
    });
  };
  const weekContext = data.source_cycle_week != null && data.week_type_known && (
    <span>
      Неделя {data.week_number} ·{' '}
      {data.week_type ? `${weekTypeLabels[data.week_type]} неделя` : 'тип недели не задан'}
    </span>
  );
  const overview = currentSet && (
    <ExerciseOverview
      exercises={data.exercises}
      currentId={currentSet.exercise.id}
      isDone={isDone}
      select={(id) => {
        setOverviewOpen(false);
        setSelectedExercise(id);
        if (data.exercises.find((item) => item.id === id)?.sets.every(isDone))
          setExpandedExercises((current) => new Set(current).add(id));
        requestAnimationFrame(() => {
          const heading = document.getElementById(`exercise-title-${id}`);
          if (!heading) return;
          heading.focus({ preventScroll: true });
          const timer = document.querySelector('.active-workout-rest')?.getBoundingClientRect();
          const box = heading.getBoundingClientRect();
          if (box.top < (timer?.bottom ?? 0) || box.bottom > innerHeight / 2)
            heading.scrollIntoView({ block: 'start', behavior: 'instant' });
        });
      }}
    />
  );

  return (
    <>
      <section
        className={`active-workout active-workout--design-v2 ${started ? 'active-workout--focused' : ''} ${embedded ? 'is-embedded' : ''}`}
      >
        {overviewOpen && overview && (
          <WorkoutSheet title="Упражнения" onClose={() => setOverviewOpen(false)}>
            {!isWorkoutDay && capabilities.canMutatePrograms && (
              <p>Заменить упражнение можно только в день тренировки. Запись подходов доступна.</p>
            )}
            {overview}
          </WorkoutSheet>
        )}
        <header className="active-workout-hero">
          {started ? (
            <>
              <div className="workout-heading">
                <div>
                  <h2>{data.title}</h2>
                  {weekContext}
                </div>
                <span>
                  <Icon name="clock" size={16} />
                  <button
                    type="button"
                    className="workout-mark"
                    aria-label="Основная навигация"
                    aria-controls="appBottomNav"
                    aria-expanded={showNavigation}
                    onClick={() => {
                      setTool(undefined);
                      setShowNavigation(!showNavigation);
                    }}
                  >
                    <Icon name="nav-profile" size={20} />
                  </button>
                  {data.started_at && <WorkoutDuration startedAt={data.started_at} />}
                </span>
              </div>
              <div
                className="workout-segments"
                role="progressbar"
                aria-label="Прогресс тренировки"
                aria-valuenow={completed}
                aria-valuemin={0}
                aria-valuemax={total}
              >
                {data.exercises.map((exercise) => (
                  <span key={exercise.id}>
                    <i
                      style={{
                        width: `${(100 * exercise.sets.filter(isDone).length) / Math.max(1, exercise.sets.length)}%`,
                      }}
                    />
                  </span>
                ))}
              </div>
              <div className="workout-progress-line">
                <span>
                  <span className="sr-only">В процессе</span>
                  {completed} из {total} {hasCardio ? 'этапов' : 'подходов'}
                </span>
                <div
                  className={`active-workout-sync ${syncNeedsAction || needsComparison || !online || (!activeSync.durable && waiting) || activeSync.message ? 'needs-attention' : ''} is-${activeSync.syncState}`}
                  role={syncNeedsAction ? 'alert' : 'status'}
                  aria-live="polite"
                >
                  {!waiting ? (
                    <Icon name="check" size={16} />
                  ) : (
                    <span className="active-workout-sync__dot" aria-hidden="true" />
                  )}
                  <div>
                    <strong>{syncText}</strong>
                    {activeSync.message && <span>{activeSync.message}</span>}
                  </div>
                  {currentSet && <AppThemeToggle />}
                  {syncNeedsAction &&
                    !needsComparison &&
                    activeSync.pendingCount > 0 &&
                    navigator.onLine && (
                      <button
                        className="secondary"
                        type="button"
                        onClick={() => void activeSync.retry()}
                      >
                        Повторить
                      </button>
                    )}
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="active-workout-hero__top">
                <div className="active-workout-hero__copy">
                  <span className="eyebrow">Тренировка · день {data.day_number}</span>
                  <h2>{data.title}</h2>
                  {weekContext && <p>{weekContext}</p>}
                  <p>
                    {data.scheduled_date}
                    {data.scheduled_time ? ` · ${data.scheduled_time.slice(0, 5)}` : ''}
                    {data.started_at && (
                      <>
                        {' · '}
                        <WorkoutDuration
                          startedAt={data.started_at}
                          completedAt={data.completed_at ?? undefined}
                        />
                      </>
                    )}
                  </p>
                </div>
                <Badge tone={data.status === 'completed' ? 'success' : 'neutral'}>
                  {data.status === 'completed'
                    ? 'Завершена'
                    : started
                      ? 'В процессе'
                      : 'Запланирована'}
                </Badge>
              </div>

              <div className="active-workout-progress">
                <TaskProgress completed={completed} label="Прогресс тренировки" total={total} />
                <div className="active-workout-progress__next" aria-live="polite">
                  <span>{currentSet ? 'Сейчас' : 'Следующий шаг'}</span>
                  <strong>{nextLabel}</strong>
                </div>
              </div>
            </>
          )}
          {started && capabilities.canMutatePrograms && !isWorkoutDay && (
            <p className="muted" role="status" tabIndex={-1} ref={dateRestrictionRef}>
              Заменить упражнение можно только в день тренировки. Запись подходов доступна.
            </p>
          )}
        </header>

        {data.status === 'planned' && (
          <Button
            fullWidth
            disabled={mutation.isPending}
            onClick={() =>
              mutation.mutate({ path: `/api/v1/workouts/${data.id}/start`, method: 'POST' })
            }
          >
            Начать тренировку
          </Button>
        )}

        {!currentSet && adaptationEntry}

        {user && started && (
          <RestTimer
            userId={user.id}
            workoutId={data.id}
            nextLabel={nextLabel}
            nextPosition={
              currentSet
                ? `Подход ${currentSet.set.set_number} из ${currentSet.exercise.sets.length}`
                : 'Все подходы отмечены'
            }
            eligibleRestSourceSetIds={data.exercises.flatMap((exercise) =>
              exercise.metric_type === 'cardio' || exercise.rest_seconds <= 0
                ? []
                : exercise.sets
                    .filter(
                      (set) =>
                        set.is_completed &&
                        (set.set_kind ?? 'working') === 'working' &&
                        !['warmup', 'activation'].includes(set.planned_role ?? ''),
                    )
                    .map((set) => set.id),
            )}
          />
        )}

        {user && capabilities.canMutatePrograms && (
          <ExerciseNoteRecovery userId={user.id} workout={data} />
        )}

        <div className="active-workout-exercises">
          {currentFirst(data.exercises, started ? currentSet?.exercise.id : undefined).map(
            ({ item: exercise, index: exerciseIndex }) => {
              const metricType = exercise.metric_type === 'cardio' ? 'cardio' : 'strength';
              const modeTarget =
                currentSet?.exercise.id === exercise.id
                  ? currentSet.set
                  : exercise.sets.find(
                      (item) =>
                        !(
                          activeSync.pendingBySet.get(item.id)?.values.is_completed ??
                          item.is_completed
                        ),
                    );
              const targetPending = modeTarget
                ? activeSync.pendingBySet.get(modeTarget.id)?.values
                : undefined;
              const targetMode = targetPending?.execution_mode ?? modeTarget?.execution_mode;
              const lastExplicitMode = [...exercise.sets]
                .reverse()
                .map(
                  (item) =>
                    activeSync.pendingBySet.get(item.id)?.values.execution_mode ??
                    item.execution_mode,
                )
                .find((mode) => mode != null);
              const executionMode =
                executionModes[exercise.id] ?? targetMode ?? lastExplicitMode ?? 'bilateral';
              const supportsSides = !!modeTarget && Object.hasOwn(modeTarget, 'sides');
              const modeBusy = modeSaving.has(exercise.id);
              const chooseExecutionMode = async (nextMode: 'bilateral' | SideMode) => {
                if (
                  !modeTarget ||
                  !supportsSides ||
                  !started ||
                  activeSync.sideConflict ||
                  modeBusy
                )
                  return;
                if (nextMode === targetMode) {
                  setExecutionModes((current) => ({ ...current, [exercise.id]: nextMode }));
                  setModeChoicesOpen((current) => {
                    const next = new Set(current);
                    next.delete(exercise.id);
                    return next;
                  });
                  return;
                }
                const existing = targetPending ?? modeTarget;
                const hasFacts =
                  existing.is_completed ||
                  existing.actual_reps != null ||
                  existing.actual_weight != null ||
                  existing.rir != null ||
                  existing.reached_failure != null ||
                  (!!existing.sides &&
                    [existing.sides.left, existing.sides.right].some(
                      (side) =>
                        side &&
                        (side.is_completed ||
                          side.actual_reps != null ||
                          side.actual_weight != null ||
                          side.rir != null ||
                          side.reached_failure != null),
                    ));
                if (
                  hasFacts &&
                  !(await confirm({
                    title: 'Изменить способ выполнения?',
                    message:
                      'Введённые данные этого незавершённого подхода будут очищены. Завершённые подходы не изменятся.',
                    confirmText: 'Изменить и очистить',
                    danger: false,
                  }))
                )
                  return;
                setModeSaving((current) => new Set(current).add(exercise.id));
                try {
                  const accepted = await enqueueSet(
                    modeTarget.id,
                    modeTarget.version ?? 1,
                    {
                      actual_reps: null,
                      actual_weight: null,
                      rir: null,
                      reached_failure: null,
                      execution_mode: nextMode,
                      first_side: null,
                      sides: nextMode === 'bilateral' ? null : { left: null, right: null },
                      confirm_mode_change: true,
                      set_kind: existing.set_kind ?? 'working',
                      is_completed: false,
                    },
                    true,
                    false,
                  );
                  if (accepted) {
                    for (const other of exercise.sets) {
                      if (other.id === modeTarget.id) continue;
                      const pending = activeSync.pendingBySet.get(other.id)?.values;
                      const value = pending ?? other;
                      const sideHasFacts =
                        value.sides &&
                        [value.sides.left, value.sides.right].some(
                          (side) =>
                            side &&
                            (side.is_completed ||
                              side.actual_reps != null ||
                              side.actual_weight != null ||
                              side.rir != null ||
                              side.reached_failure != null),
                        );
                      if (
                        value.is_completed ||
                        value.actual_reps != null ||
                        value.actual_weight != null ||
                        value.rir != null ||
                        value.reached_failure != null ||
                        sideHasFacts
                      )
                        continue;
                      const saved = await activeSync.enqueue(
                        other.id,
                        other.version ?? 1,
                        {
                          actual_reps: null,
                          actual_weight: null,
                          rir: null,
                          reached_failure: null,
                          execution_mode: nextMode,
                          first_side: null,
                          sides: nextMode === 'bilateral' ? null : { left: null, right: null },
                          confirm_mode_change: true,
                          set_kind: value.set_kind ?? 'working',
                          is_completed: false,
                        },
                        true,
                        true,
                      );
                      if (!saved) {
                        toast(
                          'Не удалось сохранить способ выполнения для всех незаполненных подходов.',
                          'error',
                        );
                        break;
                      }
                    }
                    setExecutionModes((current) => ({ ...current, [exercise.id]: nextMode }));
                    setModeChoicesOpen((current) => {
                      const next = new Set(current);
                      next.delete(exercise.id);
                      return next;
                    });
                    if (navigator.onLine)
                      void queryClient.invalidateQueries({
                        queryKey: ['workout', 'today'],
                        exact: true,
                      });
                  }
                } finally {
                  setModeSaving((current) => {
                    const next = new Set(current);
                    next.delete(exercise.id);
                    return next;
                  });
                }
              };
              const firstRecordedId = started ? exercise.sets.find(isDone)?.id : undefined;
              const exerciseCompleted = exercise.sets.filter(
                (set) =>
                  activeSync.pendingBySet.get(set.id)?.values.is_completed ?? set.is_completed,
              ).length;
              const canReplaceExercise =
                started &&
                isWorkoutDay &&
                capabilities.canMutatePrograms &&
                (!hasWorkoutExecutionEvidence(exercise, activeSync.pendingBySet) ||
                  (canReplaceRemaining(data, exercise) &&
                    !exercise.sets.some((s) => activeSync.pendingBySet.has(s.id))));
              const replacementBlockedByExecution =
                started && isWorkoutDay && capabilities.canMutatePrograms && !canReplaceExercise;
              const isPersistedComplete = shouldCollapseCompletedExercise(exercise.sets, (setId) =>
                activeSync.pendingBySet.has(setId),
              );
              const isCurrentExercise = currentSet?.exercise.id === exercise.id;
              const exerciseOpen = isCurrentExercise || expandedExercises.has(exercise.id);
              const exerciseNote =
                user && started && capabilities.canMutatePrograms ? (
                  <ExerciseExecutionNote
                    key={`${user.id}-${data.id}-${exercise.id}-${JSON.stringify(noteIdentity(data, exercise))}`}
                    userId={user.id}
                    workout={data}
                    exercise={exercise}
                    visible={exerciseOpen}
                  />
                ) : null;
              const groupKind =
                exercise.group_kind ?? (exercise.superset_group ? ('superset' as const) : null);
              const groupLabel =
                groupKind && groupKind !== 'sequence'
                  ? `${formatPlannedGroupKind(groupKind)}${
                      exercise.group_order || exercise.superset_order
                        ? ` · ${exercise.group_order ?? exercise.superset_order}`
                        : ''
                    }`
                  : null;
              const saved = previews[exercise.id];
              const original = exercise.progression_guidance;
              const suggestion = saved && saved.source === original ? saved.value : original;
              const suggestedWeight =
                metricType === 'strength' && executionMode === 'bilateral'
                  ? (suggestion?.suggested_weight ?? null)
                  : null;
              const targetSetUpdates = suggestion?.proposal?.target_set_updates ?? [];
              const sideProposal = suggestion?.proposal?.proposed_side_weights
                ? suggestion.proposal
                : null;
              const guidanceApplied =
                !sideProposal &&
                targetSetUpdates.length > 0 &&
                targetSetUpdates.every((update) => {
                  const set = exercise.sets.find((item) => item.id === update.set_id);
                  const pending = set ? activeSync.pendingBySet.get(set.id)?.values : undefined;
                  return (
                    set != null &&
                    (pending?.actual_weight ?? set.actual_weight) === update.proposed_weight
                  );
                });
              const applyScalarGuidance =
                started && suggestedWeight != null && targetSetUpdates.length > 0
                  ? () => {
                      for (const update of targetSetUpdates) {
                        const set = exercise.sets.find((item) => item.id === update.set_id);
                        if (!set) continue;
                        const pending = activeSync.pendingBySet.get(set.id)?.values;
                        if (pending?.is_completed ?? set.is_completed) continue;
                        activeSync.enqueue(set.id, update.set_version, {
                          actual_reps: pending?.actual_reps ?? set.actual_reps ?? null,
                          actual_weight: update.proposed_weight ?? null,
                          rir: pending?.rir ?? set.rir ?? null,
                          set_kind: pending?.set_kind ?? set.set_kind ?? 'working',
                          reached_failure: pending?.reached_failure ?? set.reached_failure ?? false,
                          is_completed: pending?.is_completed ?? set.is_completed,
                        });
                      }
                    }
                  : undefined;
              const applySideGuidance =
                started && sideProposal?.eligibility_status === 'eligible'
                  ? async () => {
                      if (!(await activeSync.flushNow())) {
                        toast('Сначала синхронизируйте сохранённые подходы.', 'error');
                        throw new Error('Очередь не синхронизирована');
                      }
                      try {
                        await api(
                          `/api/v1/programs/assigned/${sideProposal.target_program_id}/progression-proposals/${sideProposal.proposal_id}/review`,
                          {
                            method: 'POST',
                            body: {
                              decision: 'confirm',
                              workout_id: sideProposal.target_workout_id,
                              exercise_id: sideProposal.target_exercise_id,
                              expected_revision_number: sideProposal.target_revision_number,
                              expected_set_versions: Object.fromEntries(
                                targetSetUpdates.map((item) => [item.set_id, item.set_version]),
                              ),
                            },
                          },
                        );
                        await queryClient.invalidateQueries({
                          queryKey: ['workout', 'today'],
                          exact: true,
                        });
                      } catch (error) {
                        toast(
                          'Не удалось применить рекомендации. Обновите тренировку и проверьте данные.',
                          'error',
                        );
                        throw error;
                      }
                    }
                  : undefined;
              const guidanceElement =
                metricType === 'strength' &&
                suggestion &&
                (executionMode === 'bilateral' || suggestion.side_guidance) &&
                !dismissedGuidance.has(exercise.id) ? (
                  <ProgressionGuidance
                    applied={guidanceApplied}
                    exerciseKey={exercise.id}
                    guidance={suggestion}
                    configuration={
                      original &&
                      !data.assigned_by_coach &&
                      !exercise.prescription &&
                      executionMode === 'bilateral' &&
                      (!original.proposal ||
                        original.proposal.rule_kind === 'legacy_progression_guidance') ? (
                        <ProgressionSettings
                          guidance={suggestion}
                          workoutId={data.id}
                          rowId={exercise.id}
                          onPreview={(value) =>
                            setPreviews((current) => ({
                              ...current,
                              [exercise.id]: { source: original, value },
                            }))
                          }
                        />
                      ) : undefined
                    }
                    onApply={sideProposal ? applySideGuidance : applyScalarGuidance}
                    onDismiss={() =>
                      setDismissedGuidance((current) => new Set(current).add(exercise.id))
                    }
                  />
                ) : undefined;
              const replacement = (
                <>
                  {canReplaceExercise && (
                    <WorkoutAdaptation
                      key={exercise.exercise_id}
                      dateRestrictionRef={dateRestrictionRef}
                      entryContext="workout"
                      entryLabel="Заменить только в этой тренировке"
                      initialTargetId={exercise.id}
                      safetyOnly={false}
                      workout={data}
                    />
                  )}
                  {replacementBlockedByExecution && (
                    <span
                      className="ui-button ui-button--secondary ui-button--full active-workout-exercise__replacement-slot"
                      aria-hidden="true"
                    >
                      Заменить только в этой тренировке
                    </span>
                  )}
                </>
              );
              const focus = started && isCurrentExercise;
              const supportsWorkingSet =
                exercise.sets.length > 0 &&
                metricType === 'strength' &&
                executionMode === 'bilateral' &&
                exercise.sets.every(
                  (item) =>
                    item.hold_seconds == null &&
                    !item.sides &&
                    (!item.execution_mode || item.execution_mode === 'bilateral'),
                );
              const compact = focus && supportsWorkingSet;
              const guide = (
                <button
                  type="button"
                  className="exercise-guide-trigger compact"
                  onClick={() =>
                    setGuide({ id: exercise.exercise_id, title: exercise.exercise_title })
                  }
                >
                  {compact && <Icon name="week-in-progress" size={16} />}
                  <span>
                    {exercise.has_guide || metricType === 'strength' ? 'Техника' : 'Подробнее'}
                  </span>
                </button>
              );
              const reveal =
                (selector: string, name = 'note') =>
                () => {
                  if (compact && currentSet) setTool({ id: currentSet.set.id, name });
                  requestAnimationFrame(() => {
                    const target = document
                      .getElementById(`workout-exercise-${exercise.id}-details`)
                      ?.closest('article')
                      ?.querySelector<HTMLElement>(selector);
                    if (!target) return;
                    if (target instanceof HTMLDetailsElement) target.open = true;
                    if (
                      target instanceof HTMLButtonElement &&
                      target.getAttribute('aria-expanded') !== 'true'
                    )
                      target.click();
                    const section = target.isConnected
                      ? target
                      : document
                          .getElementById(`workout-exercise-${exercise.id}-details`)
                          ?.closest('article')
                          ?.querySelector<HTMLElement>('.set-text');
                    if (!section) return;
                    (section.querySelector<HTMLElement>('summary, textarea') ?? section).focus({
                      preventScroll: true,
                    });
                    // Keep the return control in view even as an expanded helper loads its contents.
                    const back = section.closest('.exercise-tools')?.querySelector('.close-tool');
                    if (back) back.scrollIntoView({ block: 'start', behavior: 'instant' });
                    else section.scrollIntoView({ block: 'center', behavior: 'instant' });
                  });
                };
              const more = compact ? (
                <>
                  <button
                    type="button"
                    onClick={reveal('.compact-extras .active-workout-set__advanced', 'options')}
                  >
                    <Icon name="set-options" size={20} />
                    Параметры подхода
                    <Icon name="chevron-right" size={16} />
                  </button>
                  {user && (
                    <button type="button" onClick={reveal('.set-text-trigger, .set-text', 'text')}>
                      <Icon name="text-entry" size={20} />
                      Ввести текстом
                      <Icon name="chevron-right" size={16} />
                    </button>
                  )}
                  <h3>Тренировка</h3>
                  {currentSet?.set.set_kind !== 'warmup' &&
                    currentSet?.set.planned_role !== 'warmup' && (
                      <button
                        type="button"
                        onClick={reveal('.compact-extras .active-workout-set__helpers', 'helpers')}
                      >
                        <Icon name="exercise" size={20} />
                        Разминка и блины
                        <Icon name="chevron-right" size={16} />
                      </button>
                    )}
                  <button type="button" onClick={() => setOverviewOpen(true)}>
                    <Icon name="checklist" size={20} />
                    Выбрать упражнение
                    <Icon name="chevron-right" size={16} />
                  </button>
                  {canReplaceExercise && (
                    <button type="button" onClick={reveal('.workout-replace button', 'replace')}>
                      <Icon name="sync" size={20} />
                      Заменить упражнение
                      <Icon name="chevron-right" size={16} />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={reveal('.active-session-summary__toggle', 'summary')}
                  >
                    <Icon name="question-circle" size={20} />
                    Что делать сейчас?
                    <Icon name="chevron-right" size={16} />
                  </button>
                  <button
                    className="finish-early"
                    type="button"
                    disabled={mutation.isPending}
                    onClick={finishWorkout}
                  >
                    <Icon name="finish-flag" size={20} />
                    Закончить раньше
                    <Icon name="chevron-right" size={16} />
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={reveal('.is-current .active-workout-set__advanced')}
                  >
                    Параметры подхода
                  </button>
                  {exerciseNote && (
                    <button type="button" onClick={reveal('.exercise-execution-note')}>
                      Заметка
                    </button>
                  )}
                  {currentSet?.set.set_kind !== 'warmup' &&
                    currentSet?.set.planned_role !== 'warmup' && (
                      <button type="button" onClick={reveal('.active-workout-set__helpers')}>
                        Разминка и блины
                      </button>
                    )}
                  {canReplaceExercise && (
                    <button type="button" onClick={reveal('.workout-replace button')}>
                      Заменить упражнение
                    </button>
                  )}
                  {user && metricType === 'strength' && executionMode === 'bilateral' && (
                    <button type="button" onClick={reveal('.set-text-trigger, .set-text')}>
                      Ввести текстом
                    </button>
                  )}
                  <button type="button" onClick={reveal('.active-session-summary__toggle')}>
                    Что делать сейчас?
                  </button>
                  <button type="button" disabled={mutation.isPending} onClick={finishWorkout}>
                    Закончить раньше
                  </button>
                </>
              );

              return (
                <article
                  className={`active-workout-exercise ${compact ? 'compact-exercise' : ''} ${isCurrentExercise ? 'is-current' : ''} ${exerciseCompleted === exercise.sets.length ? 'is-completed' : ''} ${groupLabel ? 'is-superset' : ''}`}
                  key={exercise.id}
                  data-motion-confirm={
                    (!exerciseOpen && completionFeedback?.exerciseId === exercise.id) || undefined
                  }
                  onAnimationEnd={(event) => {
                    if (
                      event.target === event.currentTarget &&
                      event.animationName === 'active-workout-set-confirm'
                    )
                      setCompletionFeedback(null);
                  }}
                >
                  <header className="active-workout-exercise__head">
                    {focus && (
                      <div className="workout-technique">
                        <button
                          type="button"
                          className="workout-technique__open exercise-guide-trigger"
                          aria-label={`Техника упражнения «${exercise.exercise_title}»`}
                          onClick={() =>
                            setGuide({ id: exercise.exercise_id, title: exercise.exercise_title })
                          }
                        >
                          <span className="workout-technique__heading">
                            <strong>Техника</strong>
                            <span>
                              Подробнее <Icon name="chevron-right" size={16} />
                            </span>
                          </span>
                          {isCurrentExercise &&
                          (exercise.media_state === 'approved_animated' ||
                            exercise.media_state === 'approved_static' ||
                            exercise.media_state === 'blocked') ? (
                            <div
                              className={`active-workout-exercise__media ${exercise.media_state === 'blocked' ? 'active-workout-exercise__media--blocked' : ''}`}
                            >
                              {exercise.media_state === 'blocked' ? (
                                <div
                                  className="exercise-media-asset--missing"
                                  role="img"
                                  aria-label={`${exercise.exercise_title}: Изображение пока недоступно. Для этого упражнения нет проверенного визуального материала.`}
                                >
                                  <Icon name="info" size={24} />
                                  <strong>Изображение пока недоступно</strong>
                                  <span>
                                    Для этого упражнения нет проверенного визуального материала.
                                  </span>
                                </div>
                              ) : (
                                <ExerciseMediaAsset
                                  animationUrl={exercise.media_animation_url}
                                  videoSources={exercise.media_video_sources}
                                  alt={`${exercise.exercise_title}: техника движения`}
                                  thumbnailUrl={exercise.media_thumbnail_url}
                                  thumbnailSources={exercise.media_thumbnail_sources}
                                  preferredMode={exercise.media_preferred_mode}
                                  variant="animation"
                                />
                              )}
                            </div>
                          ) : (
                            <span className="workout-technique__missing">
                              <Icon name="exercise" size={24} />
                            </span>
                          )}
                        </button>
                        <div className="workout-sidebar">
                          <header>
                            <strong>Упражнения</strong>
                            <button
                              type="button"
                              onClick={() =>
                                compact ? setExerciseMenu(true) : setOverviewOpen(true)
                              }
                            >
                              Обзор <Icon name="checklist" size={16} />
                            </button>
                          </header>
                          {overview}
                        </div>
                      </div>
                    )}
                    <div className="active-workout-exercise__copy">
                      <span className={compact ? 'sr-only' : 'active-workout-exercise__step'}>
                        Упражнение {exerciseIndex + 1} из {data.exercises.length}
                      </span>
                      <h3 id={`exercise-title-${exercise.id}`} tabIndex={-1}>
                        {exercise.exercise_title}
                      </h3>
                      {metricType === 'cardio' ? (
                        <p>
                          {exercise.prescribed_duration_minutes
                            ? `План: ${exercise.prescribed_duration_minutes} мин`
                            : 'Запишите фактическую длительность'}
                        </p>
                      ) : (
                        <p>
                          {compact ? (
                            <>
                              Выполнено {exerciseCompleted} из {exercise.sets.length} · Отдых{' '}
                              {exercise.rest_seconds && exercise.rest_seconds % 60 === 0
                                ? `${exercise.rest_seconds / 60} мин`
                                : `${exercise.rest_seconds} с`}
                            </>
                          ) : (
                            <>
                              {exercise.prescribed_sets} × {exercise.prescribed_reps}
                            </>
                          )}
                          {!focus && ` · отдых ${exercise.rest_seconds} сек`}
                        </p>
                      )}
                      {groupLabel && <span className="active-workout-superset">{groupLabel}</span>}
                      {!compact && exercise.notes && (
                        <p className="exercise-note">{exercise.notes}</p>
                      )}
                      {!isCurrentExercise && (
                        <ExerciseSetupMemory
                          key={`setup-memory-${exercise.exercise_id}-${exercise.setup_memory?.version ?? 'none'}`}
                          canEdit={capabilities.canMutatePrograms}
                          exerciseId={exercise.exercise_id}
                          memory={exercise.setup_memory ?? null}
                          userId={user?.id ?? 0}
                        />
                      )}
                    </div>
                    <div className="active-workout-exercise__head-actions app-action-group">
                      {focus && (
                        <button
                          className="workout-list-button"
                          type="button"
                          aria-label={compact ? 'Меню упражнения' : 'Выбрать упражнение'}
                          aria-haspopup="dialog"
                          onClick={() => (compact ? setExerciseMenu(true) : setOverviewOpen(true))}
                        >
                          <Icon name={compact ? 'more-horizontal' : 'checklist'} size={20} />
                        </button>
                      )}
                      {(!isCurrentExercise || isPersistedComplete) && (
                        <button
                          type="button"
                          className="secondary active-workout-exercise__toggle"
                          aria-expanded={exerciseOpen}
                          aria-controls={`workout-exercise-${exercise.id}-details`}
                          onClick={() =>
                            setExpandedExercises((current) => {
                              const next = new Set(current);
                              if (next.has(exercise.id)) next.delete(exercise.id);
                              else next.add(exercise.id);
                              return next;
                            })
                          }
                        >
                          {exerciseOpen
                            ? metricType === 'cardio'
                              ? 'Скрыть результат'
                              : 'Скрыть подходы'
                            : isPersistedComplete
                              ? metricType === 'cardio'
                                ? 'Кардио сохранено'
                                : `${exerciseCompleted} из ${exercise.sets.length} сохранено`
                              : 'Открыть упражнение'}
                          <Icon name={exerciseOpen ? 'chevron-up' : 'chevron-down'} size={16} />
                        </button>
                      )}
                      {!focus && (
                        <>
                          {guide} {replacement}
                        </>
                      )}
                    </div>
                  </header>

                  {activeSync.sideConflict &&
                    exercise.sets.some((item) => item.id === activeSync.sideConflict?.setId) && (
                      <div className="active-workout-sides__conflict" role="alert">
                        <strong>Сравнить версии подхода</strong>
                        <p>
                          Эта вкладка:{' '}
                          <span>{sideVersionText(activeSync.sideConflict.local, metricType)}</span>
                        </p>
                        <p>
                          Другая вкладка:{' '}
                          <span>{sideVersionText(activeSync.sideConflict.server, metricType)}</span>
                        </p>
                        <p>
                          {activeSync.sideConflict.requiresModeConfirmation
                            ? 'Выберите полный вариант для обеих сторон.'
                            : 'Выберите, какие значения сохранить.'}
                        </p>
                        <div className="app-action-group">
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => void activeSync.resolveSideConflict('local')}
                          >
                            Оставить эту версию
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => void activeSync.resolveSideConflict('server')}
                          >
                            Выбрать другую версию
                          </Button>
                        </div>
                      </div>
                    )}

                  {activeSync.planConflict &&
                    exercise.sets.some((item) => item.id === activeSync.planConflict?.setId) && (
                      <div className="active-workout-sides__conflict" role="alert">
                        <strong>
                          {activeSync.planConflict.planChanged
                            ? 'План подхода изменился'
                            : 'Подход уже выполнен'}
                        </strong>
                        {activeSync.planConflict.planChanged && (
                          <p>
                            Новый план:{' '}
                            {changedPlanText(activeSync.planConflict.plan) ??
                              'недоступен для проверки'}
                          </p>
                        )}
                        <p>
                          Сохранено на устройстве:{' '}
                          {formatSetResult(
                            activeSync.planConflict.local.actual_reps,
                            activeSync.planConflict.local.actual_weight,
                          ) ?? 'значения не указаны'}
                        </p>
                        {activeSync.planConflict.server.is_completed ? (
                          <p>Подход уже выполнен в другой вкладке. Локальный результат сохранён.</p>
                        ) : (
                          <Button
                            type="button"
                            variant="secondary"
                            disabled={!changedPlanText(activeSync.planConflict.plan)}
                            onClick={async () => {
                              if (
                                await confirm({
                                  title: 'Сохранить результат?',
                                  message:
                                    'Проверьте новый план и сохранённые на устройстве значения.',
                                  confirmText: 'Сохранить результат',
                                  danger: false,
                                })
                              )
                                await activeSync.resolvePlanConflict();
                            }}
                          >
                            Проверить и сохранить результат
                          </Button>
                        )}
                      </div>
                    )}

                  <div id={`workout-exercise-${exercise.id}-details`} hidden={!exerciseOpen}>
                    {!isCurrentExercise && metricType === 'strength' && (
                      <ExerciseHistoryContext
                        enabled={started && exerciseOpen}
                        exerciseId={exercise.exercise_id}
                      />
                    )}
                    {!isCurrentExercise && guidanceElement}

                    {compact && (
                      <>
                        <div className="set-progress" aria-hidden="true">
                          {exercise.sets.map((item) => (
                            <span
                              key={item.id}
                              className={
                                (activeSync.pendingBySet.get(item.id)?.values.is_completed ??
                                item.is_completed)
                                  ? 'is-done'
                                  : ''
                              }
                            />
                          ))}
                        </div>
                        <div className="workout-tools exercise-actions">
                          {guide}
                          <button
                            type="button"
                            aria-haspopup="dialog"
                            onClick={() => setHeaderHistory(currentSetId)}
                          >
                            <Icon name="confidence-stale" size={16} /> История
                          </button>
                          {exerciseNote && (
                            <button type="button" onClick={reveal('.exercise-execution-note')}>
                              <Icon name="edit" size={16} /> Заметки
                            </button>
                          )}
                        </div>
                      </>
                    )}
                    <div className="active-workout-exercise__sets">
                      {compact && (
                        <div className="set-grid set-columns">
                          <span>№</span>
                          <span>Прошлая тренировка</span>
                          <span>Сегодня</span>
                        </div>
                      )}
                      {currentFirst(
                        exercise.sets,
                        focus && !compact ? currentSetId : undefined,
                      ).map(({ item: set, index: setIndex }) => {
                        const onConfirmed = () => {
                          if (
                            !expandedExercises.has(exercise.id) &&
                            exercise.sets.every(
                              (item) =>
                                item.id === set.id ||
                                (activeSync.pendingBySet.get(item.id)?.values.is_completed ??
                                  item.is_completed),
                            )
                          )
                            setCompletionFeedback({ exerciseId: exercise.id });
                        };
                        const previousStrength =
                          metricType === 'strength'
                            ? previousCompletedSet(exercise.sets, setIndex, activeSync.pendingBySet)
                            : undefined;
                        const previousSet =
                          metricType === 'strength'
                            ? previousStrength?.set
                            : setIndex > 0
                              ? exercise.sets[setIndex - 1]
                              : undefined;
                        const previousPending =
                          metricType === 'strength'
                            ? previousStrength?.pending
                            : previousSet
                              ? activeSync.pendingBySet.get(previousSet.id)
                              : undefined;
                        const previousValues = previousSet
                          ? resolvePreviousSetValues(previousSet, previousPending)
                          : undefined;
                        const previousSides = previousPending?.values.sides ?? previousSet?.sides;
                        const previousResult =
                          previousSides && metricType === 'strength'
                            ? sideHistoryText(previousSides)
                            : previousValues
                              ? metricType === 'cardio'
                                ? formatCardioResult(
                                    previousValues.duration_minutes,
                                    previousValues.distance_km,
                                  )
                                : formatSetResult(
                                    previousValues.actual_reps,
                                    previousValues.actual_weight,
                                  )
                              : null;
                        const pastHistory =
                          metricType === 'strength' && historyState === 'ready'
                            ? boundSetHistory(setHistory.data, data.id, exercise, set)
                            : undefined;
                        const pendingValues = activeSync.pendingBySet.get(set.id)?.values;
                        const savedMode = pendingValues?.execution_mode ?? set.execution_mode;
                        const scalar = pendingValues ?? set;
                        const hasScalarFacts =
                          scalar.actual_reps != null ||
                          scalar.actual_weight != null ||
                          scalar.rir != null ||
                          scalar.reached_failure != null;
                        const rowMode =
                          savedMode === 'per_side' || savedMode === 'alternating'
                            ? savedMode
                            : savedMode === 'bilateral' || hasScalarFacts || set.is_completed
                              ? 'bilateral'
                              : executionMode;
                        return metricType === 'cardio' ? (
                          <CardioWorkoutRow
                            key={set.id}
                            set={set}
                            disabled={!started}
                            exerciseTitle={exercise.exercise_title}
                            isCurrent={currentSet?.set.id === set.id}
                            previousResult={previousResult}
                            previousValues={previousValues}
                            pending={activeSync.pendingBySet.get(set.id)}
                            durable={activeSync.durable}
                            syncing={activeSync.syncState === 'syncing'}
                            syncFailed={syncFailed}
                            exerciseNote={currentSet?.set.id === set.id ? exerciseNote : undefined}
                            onConfirmed={onConfirmed}
                            enqueue={enqueueSet}
                          />
                        ) : rowMode === 'per_side' || rowMode === 'alternating' ? (
                          <SideWorkoutSetRow
                            key={set.id}
                            set={set}
                            mode={rowMode}
                            setPosition={setIndex + 1}
                            setTotal={exercise.sets.length}
                            prescribedReps={exercise.prescribed_reps}
                            disabled={
                              !started ||
                              modeBusy ||
                              activeSync.sideConflict?.setId === set.id ||
                              activeSync.planConflict?.setId === set.id
                            }
                            isCurrent={currentSet?.set.id === set.id}
                            previousSet={previousSet}
                            previousPending={previousPending}
                            pastHistory={pastHistory}
                            historyState={
                              historyState === 'ready' && !pastHistory
                                ? 'unavailable'
                                : historyState
                            }
                            restSeconds={exercise.rest_seconds}
                            userId={user?.id}
                            workoutId={data.id}
                            exerciseTitle={exercise.exercise_title}
                            pending={activeSync.pendingBySet.get(set.id)}
                            durable={activeSync.durable}
                            syncing={activeSync.syncState === 'syncing'}
                            exerciseNote={currentSet?.set.id === set.id ? exerciseNote : undefined}
                            onConfirmed={onConfirmed}
                            enqueue={enqueueSet}
                          />
                        ) : (
                          <WorkoutSetRow
                            exerciseMenu={
                              compact && currentSetId === set.id
                                ? {
                                    open: exerciseMenu,
                                    close: () => setExerciseMenu(false),
                                    count: exercise.sets.length,
                                  }
                                : undefined
                            }
                            exerciseHistory={
                              compact && currentSetId === set.id
                                ? {
                                    open: headerHistory === set.id,
                                    results: headerHistory === set.id &&
                                      historyState === 'ready' && (
                                        <section className="past-workout-list">
                                          <h3>Все подходы прошлой тренировки</h3>
                                          {exercise.sets.map((item) => {
                                            const match = boundSetHistory(
                                              setHistory.data,
                                              data.id,
                                              exercise,
                                              item,
                                            );
                                            const source =
                                              match?.history_status === 'matched'
                                                ? match.previous_workout
                                                : null;
                                            const result =
                                              source && !source.sides && source.hold_seconds == null
                                                ? formatSetResult(
                                                    source.actual_reps,
                                                    source.actual_weight,
                                                  )
                                                : null;
                                            return (
                                              <div key={item.id}>
                                                <span>Подход {item.set_number}</span>
                                                <strong>{result?.replace('.', ',') ?? '—'}</strong>
                                              </div>
                                            );
                                          })}
                                        </section>
                                      ),
                                    close: () => setHeaderHistory(undefined),
                                  }
                                : undefined
                            }
                            syncConflict={activeSync.planConflict?.setId === set.id}
                            extrasHost={extrasHost}
                            selectRow={compact ? () => selectRow(set.id) : undefined}
                            exerciseId={exercise.exercise_id}
                            key={set.id}
                            set={set}
                            setPosition={setIndex + 1}
                            setTotal={exercise.sets.length}
                            target={setTarget(exercise, set)}
                            firstRecorded={firstRecordedId === set.id}
                            guide={guide}
                            more={more}
                            restSeconds={exercise.rest_seconds}
                            userId={user?.id}
                            disabled={
                              !started || modeBusy || activeSync.planConflict?.setId === set.id
                            }
                            workoutId={data.id}
                            workoutExerciseId={exercise.id}
                            exerciseTitle={exercise.exercise_title}
                            hasWarmupRows={exercise.sets.some(
                              (item) =>
                                item.set_kind === 'warmup' || item.planned_role === 'warmup',
                            )}
                            isCurrent={currentSet?.set.id === set.id}
                            previousResult={previousResult}
                            previousValues={previousValues}
                            previousSetNumber={previousSet?.set_number}
                            previousPending={Boolean(previousPending)}
                            pastHistory={pastHistory}
                            historyState={
                              historyState === 'ready' && !pastHistory
                                ? 'unavailable'
                                : historyState
                            }
                            pending={activeSync.pendingBySet.get(set.id)}
                            durable={activeSync.durable}
                            syncing={activeSync.syncState === 'syncing'}
                            syncFailed={syncFailed}
                            exerciseNote={currentSet?.set.id === set.id ? exerciseNote : undefined}
                            onEditPlan={
                              started && capabilities.canMutatePrograms
                                ? () => setPlanEdit({ exerciseId: exercise.id, setId: set.id })
                                : undefined
                            }
                            onConfirmed={onConfirmed}
                            enqueue={enqueueSet}
                          />
                        );
                      })}
                      {started &&
                        supportsWorkingSet &&
                        (isCurrentExercise || (exerciseOpen && isPersistedComplete)) && (
                          <button
                            className="workout-append"
                            type="button"
                            disabled={
                              waiting ||
                              modeBusy ||
                              appendSet.isPending ||
                              mutation.isPending ||
                              !online
                            }
                            onClick={(event) => {
                              if (event.detail > 1 || appendSet.isPending) return;
                              const tail = exercise.sets.reduce((last, item) =>
                                item.set_number > last.set_number ? item : last,
                              );
                              appendSet.mutate({
                                id: data.id,
                                exerciseId: exercise.id,
                                tail: tail.id,
                              });
                            }}
                          >
                            <Icon name="plus" size={16} />{' '}
                            {appendSet.isPending
                              ? 'Добавляем…'
                              : !online
                                ? 'Добавление доступно при подключении'
                                : 'Добавить подход'}
                          </button>
                        )}
                    </div>
                    <div
                      className={
                        compact && !showNavigation ? 'exercise-tools' : 'workout-tools-full'
                      }
                      data-tool={tool?.id === currentSetId ? tool?.name : undefined}
                    >
                      {compact && !showNavigation && tool && tool.id === currentSetId && (
                        <button
                          type="button"
                          className="close-tool"
                          onClick={() => {
                            setTool(undefined);
                            document.getElementById('exercise-title-' + exercise.id)?.focus();
                          }}
                        >
                          <Icon name="close" size={16} />К подходам
                        </button>
                      )}
                      {compact && <div ref={setExtrasHost} className="compact-extras" />}
                      {compact && exercise.notes && (
                        <p className="exercise-note">{exercise.notes}</p>
                      )}
                      {isCurrentExercise && currentSet && (
                        <ActiveSessionSummary
                          key={`active-session-summary-${exercise.id}-${exercise.exercise_id}`}
                          adaptation={started ? undefined : adaptationEntry}
                          currentSet={currentSet.set}
                          exercise={exercise}
                          guidance={guidanceElement}
                          onFocusCurrentSet={() => {
                            const currentElement = document.querySelector<HTMLElement>(
                              `[data-workout-set-id="${currentSet.set.id}"]`,
                            );
                            if (!currentElement) return;
                            currentElement.scrollIntoView({ block: 'center' });
                            const field =
                              currentSet.exercise.metric_type === 'cardio' ? 'duration' : 'weight';
                            currentElement
                              .querySelector<HTMLElement>(`[data-workout-field="${field}"]`)
                              ?.focus({ preventScroll: true });
                          }}
                          pending={activeSync.pendingBySet.get(currentSet.set.id)}
                          safetyAction={started ? adaptationEntry : undefined}
                          setupMemory={
                            <ExerciseSetupMemory
                              key={`setup-memory-${exercise.exercise_id}-${exercise.setup_memory?.version ?? 'none'}`}
                              canEdit={capabilities.canMutatePrograms}
                              exerciseId={exercise.exercise_id}
                              memory={exercise.setup_memory ?? null}
                              userId={user?.id ?? 0}
                            />
                          }
                          started={started}
                        />
                      )}
                      {focus && (
                        <div className="workout-replace active-workout-exercise__head-actions">
                          {replacement}
                        </div>
                      )}
                      {replacementBlockedByExecution &&
                        data.assigned_by_coach &&
                        exerciseOpen &&
                        exerciseCompleted > 0 &&
                        exerciseCompleted < exercise.sets.length && (
                          <p className="muted">
                            В программе тренера заменить упражнение можно до записи первого подхода.
                          </p>
                        )}
                      {metricType === 'strength' && supportsSides && exerciseOpen && started && (
                        <div className="active-workout-sides__mode">
                          <button
                            type="button"
                            aria-expanded={modeChoicesOpen.has(exercise.id)}
                            aria-controls={`workout-mode-${exercise.id}`}
                            onClick={() =>
                              setModeChoicesOpen((current) => {
                                const next = new Set(current);
                                if (next.has(exercise.id)) next.delete(exercise.id);
                                else next.add(exercise.id);
                                return next;
                              })
                            }
                          >
                            Выполнение упражнения:{' '}
                            {executionMode === 'per_side'
                              ? 'по сторонам'
                              : executionMode === 'alternating'
                                ? 'поочерёдно'
                                : 'обычное'}{' '}
                            · изменить
                          </button>
                          <fieldset
                            id={`workout-mode-${exercise.id}`}
                            hidden={!modeChoicesOpen.has(exercise.id)}
                          >
                            <legend>Как выполняется упражнение?</legend>
                            {(
                              [
                                ['bilateral', 'Обычное'],
                                ['per_side', 'По сторонам'],
                                ['alternating', 'Поочерёдно'],
                              ] as const
                            ).map(([value, label]) => (
                              <label key={value}>
                                <input
                                  type="radio"
                                  name={`workout-mode-${exercise.id}`}
                                  value={value}
                                  checked={executionMode === value}
                                  disabled={!!activeSync.sideConflict || modeBusy}
                                  onChange={() => void chooseExecutionMode(value)}
                                />
                                {label}
                              </label>
                            ))}
                            <small>Завершённые результаты не изменятся.</small>
                          </fieldset>
                        </div>
                      )}
                      {started &&
                        user &&
                        metricType === 'strength' &&
                        executionMode === 'bilateral' && (
                          <SetTextInput
                            key={
                              user.id +
                              '-' +
                              data.id +
                              '-' +
                              exercise.id +
                              '-' +
                              exercise.exercise_id
                            }
                            exercise={exercise}
                            blocked={
                              !!activeSync.planConflict ||
                              !!activeSync.sideConflict ||
                              modeBusy ||
                              activeSync.pendingCount > 0
                            }
                            save={(id, version, values) =>
                              activeSync.enqueue(id, version, values, true, true)
                            }
                            startRest={(setId, seconds) => {
                              const rest = beginMeasuredRest(
                                user.id,
                                data.id,
                                setId,
                                seconds,
                                Date.now(),
                              );
                              if (rest)
                                window.dispatchEvent(
                                  new CustomEvent('fit:rest', {
                                    detail: {
                                      workoutId: data.id,
                                      setId,
                                      seconds,
                                      deadline: rest.deadline,
                                    },
                                  }),
                                );
                            }}
                          />
                        )}
                      {!isCurrentExercise && exerciseNote}
                    </div>
                  </div>
                </article>
              );
            },
          )}
        </div>

        {started && (
          <footer className="active-workout-finish">
            {waiting ? (
              <div role="status">
                <strong>
                  {count
                    ? activeSync.durable
                      ? `На устройстве ${count} ${unit}`
                      : `Без подтверждения: ${count} ${unit}`
                    : 'Завершение пока недоступно'}
                </strong>
                <span>
                  {!activeSync.durable && 'Хранилище недоступно. Оставьте приложение открытым. '}
                  {finishHint}
                </span>
              </div>
            ) : (
              <div>
                <strong>{currentSet ? 'Закончить раньше' : 'Тренировка готова'}</strong>
                <span>
                  {currentSet
                    ? `Без результата: ${total - completed} ${hasCardio ? plural(total - completed, 'этап', 'этапа', 'этапов') : plural(total - completed, 'подход', 'подхода', 'подходов')}.`
                    : hasCardio
                      ? 'Все результаты отмечены — можно завершать.'
                      : 'Все подходы отмечены — можно завершать.'}
                </span>
              </div>
            )}
            {waiting && !needsComparison && !syncInProgress && online ? (
              <Button
                variant="secondary"
                disabled={mutation.isPending}
                onClick={() => void activeSync.retry()}
              >
                {syncFailed || syncOffline ? 'Отправить ещё раз' : 'Синхронизировать'}
              </Button>
            ) : (
              <Button
                variant={currentSet ? 'secondary' : 'primary'}
                glass={currentSet ? 'regular' : undefined}
                disabled={waiting || mutation.isPending}
                onClick={finishWorkout}
              >
                Завершить тренировку
              </Button>
            )}
          </footer>
        )}
        <PreviousWorkoutNote workoutId={data.id} />
        <AiCoachContextualEntry
          actionLabel="Спросить про тренировку"
          context={{ surface: 'workout', resourceId: data.id }}
          entryPoint="workout"
        />
        {data.status !== 'in_progress' && data.status !== 'completed' && (
          <>
            {capabilities.canMutatePrograms ? (
              <WorkoutRecovery
                workout={recoveryWorkout}
                timeZone={user?.profile?.timezone}
                open={recoveryOpen}
                onOpenChange={setRecoveryOpen}
                triggerLabel="Изменить план или пропустить"
              />
            ) : (
              <p className="muted demo-capability-notice" role="status">
                Пропуск тренировки доступен после входа.
              </p>
            )}
          </>
        )}
      </section>

      {guide && (
        <ExerciseGuideDialog
          exerciseId={guide.id}
          exerciseTitle={guide.title}
          onClose={() => setGuide(null)}
        />
      )}
    </>
  );
}
