import { feedbackLink, feedbackHistory } from '../../shared/navigation/feedback';
import type { components } from '../../shared/api/schema';
import { BrandLockup } from '../../shared/ui/BrandLogo';
import { ExerciseShortcut, ProgramShortcuts } from '../programs/ProgramShortcuts';
import { BreakfastAction } from './BreakfastAction';
import { FastEntry } from '../cardio/FastEntry';
import {
  lazy,
  Suspense,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../app/AuthProvider';
import {
  ApiError,
  api,
  authDiscardChanged,
  authDiscardSnapshot,
  requiresLegacyReauthentication,
} from '../../shared/api/client';
import type {
  CardioSession,
  FoodDiaryDay,
  HydrationDay,
  ProgressSummary,
  WeeklyCheckInCurrent,
  Workout,
  WorkoutComment,
  WorkoutRecoveryState,
  WorkoutScheduleItem,
  ApiSchemas,
} from '../../shared/api/types';
import {
  addCalendarDays,
  calendarWeek,
  dateInputValue,
  formatCalendarDate,
} from '../../shared/dateTime';
import { positiveIntegerParam } from '../../shared/navigation/routeParams';
import { AppLink, useNavigation } from '../../shared/navigation/router';
import { queryKeys } from '../../shared/queryKeys';
import { crossContextCoordinator } from '../../shared/browser/crossContextLock';
import {
  activeWorkoutLockName,
  discardActiveWorkoutDataAfterAuthChange,
  loadActiveWorkoutQueue,
  loadCurrentActiveWorkoutSnapshot,
  saveActiveWorkoutSnapshot,
} from '../workouts/activeWorkoutQueue';
import { WorkoutAdaptation } from '../workouts/WorkoutAdaptation';
import { WorkoutRecovery } from '../workouts/WorkoutRecovery';
import { TodayWorkout } from '../workouts/TodayWorkout';
import { ActiveWorkoutSyncNotice } from '../workouts/ActiveWorkoutSync';
import { SessionRotationToday } from './SessionRotationToday';
import { PreviousWorkoutNote } from '../workouts/PreviousWorkoutNote';
import { ExerciseNoteRecovery } from '../workouts/ExerciseNoteRecovery';
import { Badge, Button, SemanticCard, Skeleton, LoadingState } from '../../shared/ui/common';
import { Icon } from '../../shared/ui/Icon';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { DailyWellbeingCheckIn } from '../wellbeing/DailyWellbeingCheckIn';
import {
  nextActionHref,
  selectMissedWorkout,
  selectNextAction,
  type NextAction,
  type NextActionKind,
  type NextActionPlan,
} from './nextAction';
import {
  productEventSurface,
  trackCoreProductEvent,
  trackGrowthEvent,
  trackProductEvent,
} from '../../shared/analytics/productEvents';
import { isPwaStandalone } from '../../shared/pwa/pwaRuntime';
import { useRuntimeCapabilities } from '../../shared/runtime/runtime';
import { programProfileReadiness } from '../profile/programReadiness';
import { weekWorkoutForDate, weekCardioForDate, WeekContext } from './TodayWeek';

const CardioQuickLog = lazy(() =>
  import('../cardio/CardioLogging').then((m) => ({ default: m.CardioQuickLog })),
);

export function formatTodayHeading(value: string): { title: string } {
  const weekday = formatCalendarDate(value, { weekday: 'long' });
  const date = formatCalendarDate(value, { day: 'numeric', month: 'long' });
  return {
    title: `Сегодня · ${weekday}, ${date}`,
  };
}

function formatWorkoutDate(value: string, today: string): string {
  if (value === today) return 'сегодня';
  return formatCalendarDate(value, { weekday: 'long', day: 'numeric', month: 'short' });
}

function formatAmount(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const numeric = Number(value);
  return Number.isFinite(numeric) ? String(Math.round(numeric)) : '—';
}

function finiteAmount(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function validDiaryRemaining(
  total: string | number | null | undefined,
  target: string | number | null | undefined,
  remaining: string | number | null | undefined,
): number | null {
  const totalAmount = finiteAmount(total);
  const targetAmount = finiteAmount(target);
  const remainingAmount = finiteAmount(remaining);
  if (totalAmount === null || targetAmount === null || remainingAmount === null) return null;
  return Math.abs(targetAmount - totalAmount - remainingAmount) <= 0.01 ? remainingAmount : null;
}

const nutritionMacroRows = [
  { key: 'protein_g', label: 'Белок' },
  { key: 'fat_g', label: 'Жиры' },
  { key: 'carbs_g', label: 'Углеводы' },
] as const;

const cardioActivityLabels: Record<CardioSession['activity_type'], string> = {
  walking: 'ходьба',
  running: 'бег',
  elliptical: 'эллиптический тренажёр',
  stationary_bike: 'велотренажёр',
  cycling: 'велосипед',
  rowing: 'гребля',
  stepper: 'степпер',
  swimming: 'плавание',
  other: 'активность',
};

function cardioSessionsCountLabel(value: number): string {
  const lastTwo = value % 100;
  if (lastTwo >= 11 && lastTwo <= 14) return `${value} сессий`;
  const last = value % 10;
  if (last === 1) return `${value} сессия`;
  if (last >= 2 && last <= 4) return `${value} сессии`;
  return `${value} сессий`;
}

function compactSignal(value: string, maxLength = 140): string {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized.length > maxLength
    ? `${normalized.slice(0, maxLength - 1).trimEnd()}…`
    : normalized;
}

function workoutStatusLabel(status: string): string {
  if (status === 'in_progress') return 'В процессе';
  if (status === 'completed') return 'Завершена';
  return 'Запланирована';
}

export function formatNutritionDateLabel(value: string, today: string): string {
  if (value === today) return 'сегодня';
  return formatCalendarDate(value, { day: 'numeric', month: 'long', year: 'numeric' });
}

function useNutritionDay(date: string, today: string) {
  const future = date > today;
  const diary = useQuery({
    queryKey: ['nutrition', 'diary', date],
    queryFn: () => api<FoodDiaryDay>(`/api/v1/nutrition/diary?diary_date=${date}`),
    enabled: !future,
  });
  const hydration = useQuery({
    queryKey: queryKeys.nutrition.hydrationDate(date),
    queryFn: () => api<HydrationDay>(`/api/v1/nutrition/hydration?diary_date=${date}`),
    enabled: !future,
  });
  const target = useQuery({
    queryKey: ['nutrition', 'targets', 'resolved', date],
    staleTime: 0,
    queryFn: () =>
      api<ApiSchemas['NutritionResolvedTargetResponse']>(
        `/api/v1/nutrition/targets/for-date?target_date=${date}`,
      ),
    enabled: future,
  });
  return { diary, hydration, target };
}

function hasNutritionConfirmation(
  diary: FoodDiaryDay | undefined,
  hydration: HydrationDay | undefined,
): boolean {
  return Boolean(
    diary?.status_is_explicit ||
    diary?.meals.some((meal) => meal.entries.length > 0) ||
    hydration?.entries.length,
  );
}

type TodayActionDestination = 'nutrition' | 'progress';

function actionUsesTodayDestination(
  action: NextAction,
  destination: TodayActionDestination,
): boolean {
  const target = action.target;
  if (destination === 'nutrition') {
    return (
      target.type === 'nutrition' ||
      (target.type === 'progress_weekly_action' && target.destination === 'nutrition')
    );
  }

  if (
    target.type === 'trainer_feedback' ||
    target.type === 'progress_workout' ||
    target.type === 'progress' ||
    target.type === 'weekly_review'
  ) {
    return true;
  }
  return (
    target.type === 'progress_weekly_action' &&
    (target.destination === 'body' || target.destination === 'progress')
  );
}

function planUsesTodayDestination(
  plan: NextActionPlan,
  destination: TodayActionDestination,
): boolean {
  return [plan.primary, ...plan.secondary].some((action) =>
    actionUsesTodayDestination(action, destination),
  );
}

function NutritionSummary({
  date,
  today,
  nutrition,
  canAddFood,
  showAction = true,
}: {
  date: string;
  today: string;
  nutrition: ReturnType<typeof useNutritionDay>;
  canAddFood: boolean;
  showAction?: boolean;
}) {
  const { diary, hydration, target } = nutrition;

  if (date > today) {
    if (target.isFetching) {
      return (
        <section className="today-panel today-summary-card">
          <div aria-label="Загружаем питание" className="today-summary-skeleton" role="status">
            <Skeleton height="48px" width="100%" />
          </div>
        </section>
      );
    }
    if (target.error || !target.data) {
      return (
        <section className="today-panel today-inline-state" role="alert">
          <strong>Цель питания временно недоступна</strong>
          <button className="today-text-link" type="button" onClick={() => void target.refetch()}>
            Повторить
          </button>
        </section>
      );
    }
    const title = `Цель на ${formatNutritionDateLabel(date, today)}`;
    const values = target.data.target;
    const source = {
      schedule: 'По программе',
      date: 'Изменено вручную',
      base: 'Базовая цель',
      none: null,
    }[target.data.origin];
    return (
      <section className="today-nutrition" aria-label={title}>
        <h2>
          <Icon name="nav-nutrition" size={16} /> {title}
        </h2>
        <div className="today-nutrition__content">
          <div className="today-nutrition__food-group">
            <div className="today-nutrition__values">
              {values ? (
                <>
                  <p>
                    <strong>{formatAmount(values.calories)}</strong> ккал
                  </p>
                  {source && <p>{source}</p>}
                  <dl className="today-nutrition__macros" aria-label="Белки, жиры и углеводы">
                    {nutritionMacroRows.map(({ key, label }) => (
                      <div key={key}>
                        <dt>{label}</dt>
                        <dd>{formatAmount(values[key])} г</dd>
                      </div>
                    ))}
                  </dl>
                </>
              ) : (
                <p>Цель на этот день не задана</p>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (diary.isLoading) {
    return (
      <section className="today-panel today-summary-card">
        <div aria-label="Загружаем питание" className="today-summary-skeleton" role="status">
          <Skeleton height="48px" width="100%" />
        </div>
      </section>
    );
  }

  if (diary.error || !diary.data) {
    return (
      <section className="today-panel today-inline-state" role="alert">
        <strong>Сводка питания временно недоступна</strong>
        <button className="today-text-link" type="button" onClick={() => void diary.refetch()}>
          Повторить
        </button>
      </section>
    );
  }

  const hasFoodEntries = diary.data.meals.some((meal) => meal.entries.length > 0);
  const calorieTotal = finiteAmount(diary.data.totals.energy_kcal);
  const calorieTarget = finiteAmount(diary.data.targets?.energy_kcal);
  const calorieRemaining = hasFoodEntries
    ? validDiaryRemaining(
        diary.data.totals.energy_kcal,
        diary.data.targets?.energy_kcal,
        diary.data.remaining?.energy_kcal,
      )
    : null;
  const quickFood = date === today && canAddFood;
  const foodSummary =
    diary.data.status === 'fasted'
      ? 'Без приёмов пищи'
      : diary.data.status === 'incomplete' && diary.data.status_is_explicit
        ? 'Отмечен как частичный'
        : 'Записей пока нет';
  const hydrationSummary = hydration.data
    ? hydration.data.entries.length === 0
      ? 'Вода пока не записана'
      : hydration.data.goal?.enabled && hydration.data.goal.target_ml
        ? `Вода ${hydration.data.total_ml} из ${hydration.data.goal.target_ml} мл`
        : `Вода ${hydration.data.total_ml} мл`
    : hydration.isLoading
      ? 'Вода загружается…'
      : 'Вода недоступна';
  const dateLabel = formatNutritionDateLabel(date, today);
  const nutritionTitle = date === today ? 'Питание на сегодня' : `Питание за ${dateLabel}`;
  const caloriesLabel = date === today ? 'Калории за сегодня' : `Калории за ${dateLabel}`;
  const calorieValueLabel =
    calorieTarget === null
      ? `${formatAmount(diary.data.totals.energy_kcal)} ккал`
      : `${formatAmount(diary.data.totals.energy_kcal)} из ${formatAmount(diary.data.targets?.energy_kcal)} ккал`;
  return (
    <section className="today-nutrition" aria-label={nutritionTitle}>
      <h2>
        <Icon name="nav-nutrition" size={16} />
        {nutritionTitle}
      </h2>
      <div className="today-nutrition__content">
        <div className="today-nutrition__food-group">
          <div className="today-nutrition__values">
            {hasFoodEntries ? (
              <>
                <p aria-label={`${caloriesLabel}: ${calorieValueLabel}`}>
                  <strong>
                    {quickFood && !diary.data.targets && calorieTotal !== null
                      ? Math.round(calorieTotal).toLocaleString('ru-RU')
                      : formatAmount(diary.data.totals.energy_kcal)}
                    {!diary.data.targets && ' ккал'}
                  </strong>
                  {diary.data.targets
                    ? ` / ${formatAmount(diary.data.targets.energy_kcal)} ккал`
                    : ''}
                </p>
                <small>
                  {diary.data.status === 'complete'
                    ? 'День подтверждён'
                    : diary.data.status_is_explicit
                      ? 'Отмечен как частичный'
                      : 'День не подтверждён'}
                </small>
                {calorieRemaining !== null && (
                  <small className="today-nutrition__remaining">
                    {calorieRemaining >= 0
                      ? `Осталось ${formatAmount(calorieRemaining)} ккал`
                      : `Выше ориентира на ${formatAmount(Math.abs(calorieRemaining))} ккал`}
                  </small>
                )}
                {diary.data.targets &&
                  calorieTotal !== null &&
                  calorieTarget !== null &&
                  calorieTarget > 0 && (
                    <progress aria-label={caloriesLabel} max={calorieTarget} value={calorieTotal} />
                  )}
                {(!quickFood || diary.data.targets) && (
                  <dl className="today-nutrition__macros" aria-label="Белки, жиры и углеводы">
                    {nutritionMacroRows.map(({ key, label }) => {
                      const total = diary.data.totals[key];
                      const target = diary.data.targets?.[key];
                      const targetAmount = finiteAmount(target);
                      return (
                        <div key={key}>
                          <dt>{label}</dt>
                          <dd>
                            {targetAmount === null
                              ? `${formatAmount(total)} г`
                              : `${formatAmount(total)} / ${formatAmount(target)} г`}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                )}
              </>
            ) : (
              <p className="today-nutrition__empty">{foodSummary}</p>
            )}
          </div>
          {canAddFood && diary.data.status === 'fasted' ? (
            <AppLink
              className="today-summary-card__action today-food-action"
              to={`/app?section=nutrition&date=${date}&quick_add=food`}
            >
              Изменить отметку
            </AppLink>
          ) : quickFood ? (
            <AppLink
              className="today-summary-card__action today-food-action"
              to={`/app?section=nutrition&date=${date}&quick_add=food`}
              aria-label="+ Еда"
            >
              <Icon name="plus" size={16} /> Еда
            </AppLink>
          ) : (
            showAction && (
              <AppLink
                className="today-summary-card__action"
                to={`/app?section=nutrition&date=${date}`}
                aria-label="Открыть дневник питания"
              >
                <span className="today-nutrition__action-label-full">Открыть дневник питания</span>
                <span className="today-nutrition__action-label-compact" aria-hidden="true">
                  Открыть дневник
                </span>
              </AppLink>
            )
          )}
        </div>
        <div className="today-nutrition__water">
          <span>{hydrationSummary}</span>
          <AppLink
            className="today-summary-card__action"
            to={`/app?section=nutrition&date=${date}&hydration=quick`}
            aria-label="+ Вода"
          >
            <Icon name="plus" size={16} /> Вода
          </AppLink>
        </div>
      </div>
    </section>
  );
}

function ActivitySummary({
  cardio,
  date,
  error,
  loading,
  timeZone,
  today,
}: {
  cardio?: CardioSession[];
  date: string;
  error: boolean;
  loading: boolean;
  timeZone: string;
  today: string;
}) {
  if (loading || error) return null;
  const elapsedSeconds = (session: CardioSession) =>
    session.interval_seconds?.reduce((sum, stage) => sum + stage, 0) ??
    (finiteAmount(session.duration_minutes) ?? 0) * 60;
  const completedSessions = weekCardioForDate(cardio, date, timeZone).filter(
    (session) => session.status === 'completed' && elapsedSeconds(session) > 0,
  );
  if (completedSessions.length === 0) return null;

  const totalDuration = completedSessions.reduce(
    (total, session) => total + elapsedSeconds(session),
    0,
  );
  const durationLabel =
    totalDuration % 60
      ? [
          totalDuration >= 60 ? Math.floor(totalDuration / 60) + ' мин' : '',
          (totalDuration % 60) + ' с',
        ]
          .filter(Boolean)
          .join(' ')
      : formatAmount(totalDuration / 60) + ' мин';
  const summary =
    completedSessions.length === 1
      ? `Кардио · ${cardioActivityLabels[completedSessions[0]!.activity_type]} · ${durationLabel}`
      : `${cardioSessionsCountLabel(completedSessions.length)} · ${durationLabel}`;
  const dateLabel = date === today ? 'сегодня' : formatNutritionDateLabel(date, today);

  return (
    <section className="today-activity-grid" aria-label={`Активность за ${dateLabel}`}>
      <SemanticCard
        action={<AppLink to="/app?section=progress&view=cardio">Открыть кардио</AppLink>}
        className="today-panel today-summary-card today-summary-card--activity"
        family="training"
        icon="nav-today"
        summary={summary}
        title="Активность"
        variant="action"
      />
    </section>
  );
}

function ProgressSummaryPanel({
  summary,
  weightAction,
}: {
  summary: ReturnType<typeof useProgressSummary>;
  weightAction?: ReactNode;
}) {
  if (summary.isLoading) {
    return (
      <section className="today-progress-grid" aria-label="Загружаем прогресс">
        <Skeleton className="today-progress-skeleton" height="76px" width="100%" />
      </section>
    );
  }
  if (summary.error || !summary.data) {
    return (
      <section className="today-panel today-inline-state today-progress-unavailable" role="alert">
        <span>Прогресс временно недоступен. Остальные данные на экране актуальны.</span>
        <button className="today-text-link" type="button" onClick={() => void summary.refetch()}>
          Повторить
        </button>
        {weightAction}
      </section>
    );
  }

  const completedWorkouts = summary.data.training.completed_workouts;
  const latestWeight = summary.data.body.latest_measurement?.weight_kg;
  const progressSignal =
    latestWeight != null
      ? `последний вес ${latestWeight.toLocaleString('ru-RU')} кг`
      : completedWorkouts > 0
        ? `${completedWorkouts} ${completedWorkouts === 1 ? 'тренировка' : completedWorkouts < 5 ? 'тренировки' : 'тренировок'} за 30 дней`
        : null;

  return (
    <section className="today-progress-grid" aria-label="Главное о прогрессе">
      <SemanticCard
        action={
          <>
            <AppLink className="today-progress-link" to="/app?section=progress">
              <span className="sr-only">Открыть прогресс</span>
            </AppLink>
            {weightAction}
          </>
        }
        className="today-panel today-summary-card today-summary-card--progress"
        family="progress"
        icon="nav-progress"
        summary={progressSignal ?? 'Появится после первых тренировок и замеров'}
        title="Прогресс"
        variant="action"
      />
    </section>
  );
}

function useProgressSummary() {
  return useQuery({
    queryKey: queryKeys.progress.summary(30),
    queryFn: () => api<ProgressSummary>('/api/v1/workouts/progress/summary?period_days=30'),
  });
}

function countLabel(count: number, one: string, few: string, many: string) {
  const form = new Intl.PluralRules('ru').select(count);
  return count + ' ' + (form === 'one' ? one : form === 'few' ? few : many);
}
function setCount(sets: number) {
  return countLabel(sets, 'подход', 'подхода', 'подходов');
}
function plannedCounts(exercises: number, sets: number) {
  return countLabel(exercises, 'упражнение', 'упражнения', 'упражнений') + ' · ' + setCount(sets);
}

function WorkoutOverview({
  today,
  workout,
  todayScheduleItem,
  trainerComment,
  progress,
  detailsOpen,
  startPending,
  onOpenDetails,
  onAddActivity,
  onStart,
  onOpenRecovery,
  canMutateProgress,
  hasActiveProgram,
  plan,
}: {
  today: string;
  workout?: Workout;
  todayScheduleItem?: WorkoutScheduleItem;
  trainerComment?: WorkoutComment;
  progress: ReturnType<typeof useProgressSummary>;
  detailsOpen: boolean;
  startPending: boolean;
  onOpenDetails(): void;
  onAddActivity(): void;
  onStart(workoutId: number): void;
  canMutateProgress: boolean;
  hasActiveProgram: boolean;
  plan: NextActionPlan;
  onOpenRecovery(): void;
}) {
  const totalSets =
    workout?.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0) ?? 0;
  const completedSets =
    workout?.exercises.reduce(
      (sum, exercise) => sum + exercise.sets.filter((set) => set.is_completed).length,
      0,
    ) ?? 0;
  const completedToday = !workout && progress.data?.training.last_completed_workout_on === today;
  const nextWorkout = progress.data?.training.next_workout;
  const primaryActionKind = plan.primary.kind;
  const [expandedKey, setExpandedKey] = useState('');
  const key = today + '-' + workout?.id + '-' + primaryActionKind;
  const compact = workout?.status === 'planned' || workout?.status === 'in_progress';
  const showActions = !compact || expandedKey === key;
  const secondaryActionKinds = !showActions
    ? ''
    : plan.secondary.map((item) => item.kind).join('|');

  useEffect(() => {
    trackProductEvent(
      {
        name: 'next_action_shown',
        surface: productEventSurface(),
        action_kind: primaryActionKind,
        position: 'primary',
      },
      { dedupe: 'session', dedupeKey: `next-action:${primaryActionKind}:primary` },
    );
    for (const kind of secondaryActionKinds.split('|').filter(Boolean)) {
      trackProductEvent(
        {
          name: 'next_action_shown',
          surface: productEventSurface(),
          action_kind: kind as NextActionKind,
          position: 'secondary',
        },
        { dedupe: 'session', dedupeKey: `next-action:${kind}:secondary` },
      );
    }
  }, [primaryActionKind, secondaryActionKinds]);

  const trackNextActionClick = (item: NextAction, position: 'primary' | 'secondary') => {
    trackProductEvent({
      name: 'next_action_clicked',
      surface: productEventSurface(),
      action_kind: item.kind,
      position,
    });
    const destination =
      item.kind === 'active_workout' || item.kind === 'scheduled_workout'
        ? 'workout'
        : item.kind === 'weekly_review'
          ? 'weekly_review'
          : item.kind === 'ready_program' || item.kind === 'create_program'
            ? 'programs'
            : item.kind === 'resume_program'
              ? 'programs'
              : item.kind === 'workout_recovery'
                ? 'workout'
                : item.kind === 'nutrition'
                  ? 'nutrition'
                  : item.kind === 'progress_weekly_action'
                    ? item.target.type === 'progress_weekly_action' &&
                      item.target.destination === 'today'
                      ? 'workout'
                      : item.target.type === 'progress_weekly_action' &&
                          item.target.destination === 'nutrition'
                        ? 'nutrition'
                        : 'progress'
                    : item.kind === 'trainer_feedback' || item.kind === 'workout_result'
                      ? 'progress'
                      : null;
    if (position === 'primary' && destination) {
      trackProductEvent({
        name: 'today_primary_action_selected',
        surface: productEventSurface(),
        destination,
      });
    }
  };

  const renderActionLink = (item: NextAction, position: 'primary' | 'secondary') => {
    if (item.target.type === 'today_workout' && item.kind === 'scheduled_workout') {
      const id = item.target.workoutId;
      return (
        <Button
          key={item.kind}
          fullWidth
          type="button"
          disabled={startPending}
          variant="secondary"
          onClick={() => {
            trackNextActionClick(item, position);
            onStart(id);
          }}
        >
          {item.title}
        </Button>
      );
    }
    if (item.target.type === 'workout_recovery') {
      return (
        <Button
          fullWidth
          key={`${item.kind}-${position}`}
          variant={position === 'primary' ? 'primary' : 'secondary'}
          type="button"
          onClick={() => {
            trackNextActionClick(item, position);
            onOpenRecovery();
          }}
        >
          {item.title}
        </Button>
      );
    }
    if (item.target.type === 'activity') {
      return (
        <Button
          disabled={!canMutateProgress}
          fullWidth
          key={`${item.kind}-${position}`}
          variant="secondary"
          type="button"
          onClick={() => {
            trackNextActionClick(item, position);
            onAddActivity();
          }}
        >
          {item.title}
        </Button>
      );
    }
    return (
      <AppLink
        className={position === 'primary' ? 'button-link' : 'button-link secondary-link'}
        key={`${item.kind}-${position}`}
        onClick={() => trackNextActionClick(item, position)}
        to={nextActionHref(item.target)}
      >
        {item.title}
      </AppLink>
    );
  };

  const renderPrimaryWorkoutAction = (item: NextAction) => {
    const started = workout?.status === 'in_progress';
    const workoutId = item.target.type === 'today_workout' ? item.target.workoutId : null;
    return (
      <Button
        className="today-pulse-action"
        fullWidth
        disabled={startPending}
        type="button"
        onClick={() => {
          trackNextActionClick(item, 'primary');
          if (started) onOpenDetails();
          else if (workoutId !== null) onStart(workoutId);
        }}
      >
        {startPending ? 'Начинаем…' : started ? 'Продолжить тренировку' : 'Начать тренировку'}
      </Button>
    );
  };

  const assignment = plan.assignment;
  const coachActions =
    assignment || trainerComment ? (
      <>
        {assignment && (
          <AppLink
            className="button-link secondary-link today-assignment"
            to={feedbackLink(assignment.id)}
          >
            <span>
              Задание тренера
              <small>
                {assignment.task_title} ·{' '}
                {assignment.due_at
                  ? 'до ' +
                    new Date(assignment.due_at).toLocaleString('ru-RU', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })
                  : 'без срока'}
              </small>
            </span>
            <Icon name="chevron-right" size={20} />
          </AppLink>
        )}
        {plan.secondary
          .filter((item) => item.kind === 'trainer_feedback')
          .map((item) => renderActionLink(item, 'secondary'))}
        <AppLink to={feedbackHistory}>Все ответы тренера</AppLink>
      </>
    ) : null;
  const renderActions = (className = 'today-workout-actions') => (
    <div className={className}>
      {plan.primary.kind === 'active_workout' || plan.primary.kind === 'scheduled_workout'
        ? renderPrimaryWorkoutAction(plan.primary)
        : renderActionLink(plan.primary, 'primary')}
      {coachActions}
      {!showActions ? (
        <Button fullWidth variant="secondary" type="button" onClick={() => setExpandedKey(key)}>
          {workout?.status === 'planned' && workout.scheduled_date === today && canMutateProgress
            ? 'Упражнения и время'
            : 'Подробнее'}
        </Button>
      ) : (
        <>
          {plan.secondary
            .filter((item) => item.kind !== 'trainer_feedback')
            .map((item) => renderActionLink(item, 'secondary'))}
          {workout?.status === 'in_progress' && (
            <p className="muted">
              {workout.exercises.map((exercise) => exercise.exercise_title).join(' · ')}
            </p>
          )}
          {workout?.status === 'planned' && !detailsOpen && (
            <Button fullWidth variant="secondary" type="button" onClick={onOpenDetails}>
              Посмотреть упражнения
            </Button>
          )}
          {workout?.status === 'planned' &&
            workout.scheduled_date === today &&
            (canMutateProgress ? (
              <WorkoutAdaptation workout={workout} entryContext="today" />
            ) : (
              <p className="muted demo-capability-notice" role="status">
                Изменение плана тренировки доступно после входа.
              </p>
            ))}
          {!canMutateProgress && plan.secondary.some((item) => item.target.type === 'activity') && (
            <p className="muted demo-capability-notice" role="status">
              Добавление активности доступно после входа.
            </p>
          )}
        </>
      )}
    </div>
  );

  if (!hasActiveProgram && plan.primary.kind === 'nutrition') {
    return (
      <>
        <div className="today-workout-copy">
          <Badge>Питание</Badge>
          <h2 id="today-workout-title">Дневник питания</h2>
          <p>{plan.primary.context}</p>
        </div>
        {renderActions()}
      </>
    );
  }

  if (workout?.status === 'completed') {
    return (
      <>
        <div className="today-workout-copy">
          <span>Готово</span>
          <h2 id="today-workout-title">Тренировка завершена</h2>
          <p>
            {workout.completion_summary
              ? setCount(workout.completion_summary.completed_sets) +
                (workout.completion_summary.duration_seconds != null
                  ? ' · ' + Math.ceil(workout.completion_summary.duration_seconds / 60) + ' мин'
                  : '')
              : 'Результат сохранён.'}
          </p>
        </div>
        {renderActions()}
      </>
    );
  }

  if (workout?.status === 'planned' && plan.primary.kind === 'trainer_feedback') {
    return (
      <>
        <div className="today-workout-copy">
          <span>Тренер</span>
          <h2 id="today-workout-title">Новый комментарий</h2>
          <p>К тренировке «{workout.title}»</p>
        </div>
        {renderActions()}
      </>
    );
  }
  if (workout) {
    const started = workout.status === 'in_progress';
    return (
      <>
        <div className="today-workout-copy">
          <div className="today-workout-copy__status">
            <span>
              {started
                ? 'В процессе'
                : workout.status === 'planned'
                  ? workout.assigned_by_coach
                    ? 'Назначил тренер'
                    : 'По плану'
                  : workoutStatusLabel(workout.status)}
              {!started && !workout.assigned_by_coach && workout.scheduled_time
                ? ' · ' + workout.scheduled_time.slice(0, 5)
                : ''}
            </span>
          </div>
          <img
            className="today-workout-photo"
            src="/assets/marketing/strength-row.webp"
            alt=""
            width="1536"
            height="1024"
          />
          <h2 id="today-workout-title">{workout.title}</h2>
          <p>
            {started
              ? `${completedSets} из ${totalSets} подходов отмечено`
              : plannedCounts(workout.exercises.length, totalSets)}
          </p>
        </div>
        {renderActions()}
      </>
    );
  }

  if (completedToday) {
    return (
      <>
        <div className="today-workout-copy">
          <span>Готово</span>
          <h2 id="today-workout-title">Тренировка завершена</h2>
          <p>
            {nextWorkout
              ? `Следующая — ${formatWorkoutDate(nextWorkout.scheduled_date, today)}${nextWorkout.scheduled_time ? ` в ${nextWorkout.scheduled_time.slice(0, 5)}` : ''}.`
              : 'На сегодня главное действие выполнено.'}
          </p>
        </div>
        {renderActions()}
      </>
    );
  }

  if (todayScheduleItem?.status === 'planned') {
    return (
      <>
        <div className="today-workout-copy">
          <Badge>План на сегодня</Badge>
          <h2 id="today-workout-title">{todayScheduleItem.title}</h2>
          <p>Тренировка запланирована на сегодня. Откройте её, чтобы начать.</p>
        </div>
        {renderActions()}
      </>
    );
  }

  if (plan.primary.kind === 'trainer_feedback') {
    return (
      <>
        <div className="today-workout-copy">
          <Badge tone="warning">Комментарий тренера</Badge>
          <h2 id="today-workout-title">Тренер оставил комментарий</h2>
          <p>{trainerComment ? compactSignal(trainerComment.body) : ''}</p>
        </div>
        {renderActions()}
      </>
    );
  }

  if (plan.primary.kind === 'weekly_review') {
    return (
      <>
        <div className="today-workout-copy">
          <Badge>Итоги недели</Badge>
          <h2 id="today-workout-title">Неделя готова к проверке</h2>
          <p>Коротко отметьте нагрузку, восстановление и то, насколько легко было держать план.</p>
        </div>
        {renderActions()}
      </>
    );
  }

  if (plan.primary.kind === 'profile' || plan.primary.kind === 'ready_program') {
    const create = plan.secondary.find((item) => item.kind === 'create_program');
    return (
      <div className="discovery-pair first-plan">
        <div className="stack">
          <div className="card stack">
            <h2 id="today-workout-title">
              {plan.primary.kind === 'profile'
                ? 'Ваша первая программа'
                : 'Программы по вашей цели'}
            </h2>
            <p>
              {plan.primary.context}.
              {plan.primary.kind === 'profile' && ' Можно посмотреть упражнения до запуска.'}
            </p>
            {renderActionLink(plan.primary, 'primary')}
            {coachActions}
          </div>
          <ExerciseShortcut />
        </div>
        <ProgramShortcuts
          onCreate={create ? () => trackNextActionClick(create, 'secondary') : undefined}
        />
      </div>
    );
  }

  if (!hasActiveProgram) {
    return (
      <>
        <div className="today-workout-copy">
          <h2 id="today-workout-title">С чего начнём?</h2>
          <p>{plan.primary.context}</p>
        </div>
        {renderActions('today-workout-actions today-workout-actions--quick-start')}
      </>
    );
  }

  return (
    <>
      <div className="today-workout-copy">
        <span>Отдых</span>
        <h2 id="today-workout-title">День восстановления</h2>
        <p>
          {nextWorkout
            ? `Ближайшая — ${formatWorkoutDate(nextWorkout.scheduled_date, today)}${nextWorkout.scheduled_time ? ` в ${nextWorkout.scheduled_time.slice(0, 5)}` : ''}: ${nextWorkout.title}.`
            : 'В активном плане пока нет ближайшей тренировки.'}
        </p>
      </div>
      {renderActions()}
    </>
  );
}

function millisecondsUntilNextCalendarDay(timeZone: string): number {
  const now = Date.now();
  const currentDay = dateInputValue(new Date(now), timeZone);
  let lowerBound = now;
  let upperBound = now + 30 * 60 * 60 * 1000;

  while (dateInputValue(new Date(upperBound), timeZone) === currentDay) {
    upperBound += 12 * 60 * 60 * 1000;
  }
  while (upperBound - lowerBound > 1_000) {
    const candidate = Math.floor((lowerBound + upperBound) / 2);
    if (dateInputValue(new Date(candidate), timeZone) === currentDay) lowerBound = candidate;
    else upperBound = candidate;
  }
  return Math.max(1_000, upperBound - now + 100);
}

function useCalendarDay(timeZone: string): string {
  const [day, setDay] = useState(() => dateInputValue(new Date(), timeZone));

  useEffect(() => {
    let timer: number | undefined;
    const scheduleNextDay = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(refresh, millisecondsUntilNextCalendarDay(timeZone));
    };
    const refresh = () => {
      setDay((current) => {
        const next = dateInputValue(new Date(), timeZone);
        return next === current ? current : next;
      });
      scheduleNextDay();
    };
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') refresh();
    };

    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [timeZone]);

  return day;
}

export function TodayDashboard({
  initialWellbeingDate,
  initialWellbeingOpen = false,
  initialCardioOpen = false,
  onWellbeingExit,
}: {
  initialWellbeingDate?: string;
  initialWellbeingOpen?: boolean;
  initialCardioOpen?: boolean;
  onWellbeingExit?: () => void;
} = {}) {
  const { user } = useAuth();
  const capabilities = useRuntimeCapabilities();
  const { toast } = useFeedback();
  const { navigate, search, hash } = useNavigation();
  const queryClient = useQueryClient();
  const detailsRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<'auto' | 'dashboard' | 'opening' | 'workout'>('auto');
  const [openedRecoveryId, setOpenedRecoveryId] = useState<number>();
  const [showCardioLog, setShowCardioLog] = useState(false);
  const wellbeingRequested = Boolean(initialWellbeingOpen || initialWellbeingDate);
  const quickActionRequested = wellbeingRequested || initialCardioOpen;
  // Remember the explicit choice even if the form closes before today's workout loads.
  if (quickActionRequested && view !== 'dashboard') setView('dashboard');
  const noticeUserId = user?.id;
  const timeZone = user?.profile?.timezone || 'Europe/Moscow';
  const today = useCalendarDay(timeZone);
  const [selectedDate, setSelectedDate] = useState(today);
  const [weekAnchor, setWeekAnchor] = useState(today);
  const [weekHost] = useState(() => document.createElement('div'));
  const desktopWeekSlot = useRef<HTMLDivElement>(null);
  const mobileWeekSlot = useRef<HTMLDivElement>(null);
  const pendingWeekFocus = useRef<HTMLElement | null>(null);
  const [desktopWeekNavigation, setDesktopWeekNavigation] = useState(
    () => window.matchMedia?.('(min-width: 900px)').matches ?? window.innerWidth >= 900,
  );

  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 900px)');
    const sync = () => {
      pendingWeekFocus.current =
        document.activeElement instanceof HTMLElement && weekHost.contains(document.activeElement)
          ? document.activeElement
          : null;
      const desktop = media?.matches ?? window.innerWidth >= 900;
      setDesktopWeekNavigation(desktop);
      if (!desktop) setWeekAnchor(selectedDate);
    };
    media?.addEventListener?.('change', sync);
    window.addEventListener('resize', sync);
    return () => {
      media?.removeEventListener?.('change', sync);
      window.removeEventListener('resize', sync);
    };
  }, [selectedDate, weekHost]);

  useEffect(() => {
    if (capabilities.canMutateProgress || !noticeUserId) return;
    const id = wellbeingRequested
      ? 'demo-wellbeing-unavailable'
      : initialCardioOpen
        ? 'demo-cardio-unavailable'
        : null;
    if (!id) return;
    const frame = window.requestAnimationFrame(() => {
      const notice = document.getElementById(id);
      notice?.scrollIntoView({ block: 'center', behavior: 'instant' });
      notice?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [capabilities.canMutateProgress, initialCardioOpen, noticeUserId, wellbeingRequested]);

  const clearQuickAction = (savedWellbeingDate?: string) => {
    if (!quickActionRequested) return;
    const params = new URLSearchParams(search);
    params.delete('cardio');
    params.delete('wellbeing');
    params.delete('wellbeing_date');
    if (savedWellbeingDate) params.set('wellbeing_date', savedWellbeingDate);
    const nextSearch = params.toString();
    navigate(`/app${nextSearch ? `?${nextSearch}` : ''}`, true, undefined, {
      preserveScroll: true,
    });
  };
  const openWorkout = (pending = false) => {
    clearQuickAction();
    setShowCardioLog(false);
    setView(pending ? 'opening' : 'workout');
  };
  const workoutReady = () => setView((current) => (current === 'opening' ? 'workout' : current));
  const calendarContextRef = useRef(`${timeZone}:${today}`);
  const heading =
    selectedDate === today
      ? formatTodayHeading(today)
      : {
          title: formatCalendarDate(selectedDate, {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          }),
        };
  const progress = useProgressSummary();
  const latestMeasurement = progress.data?.body.latest_measurement;
  const nutrition = useNutritionDay(selectedDate, today);
  const nutritionConfirmed =
    selectedDate === today &&
    hasNutritionConfirmation(nutrition.diary.data, nutrition.hydration.data);
  const nutritionDataAvailable =
    selectedDate === today && nutrition.diary.isSuccess && nutrition.hydration.isSuccess;
  const weekDates = calendarWeek(weekAnchor);
  const weekStart = weekDates[0] ?? today;
  const weekEnd = weekDates.at(-1) ?? today;
  const currentWeekStart = calendarWeek(today)[0] ?? today;
  const selectedWeekDates = calendarWeek(selectedDate);
  const selectedWeekStart = selectedWeekDates[0] ?? today;
  const selectedWeekEnd = selectedWeekDates.at(-1) ?? today;
  const week = useQuery({
    queryKey: ['workout', 'week'],
    queryFn: () => api<WorkoutScheduleItem[]>('/api/v1/workouts/week'),
  });
  const viewedSchedule = useQuery({
    queryKey: ['workout', 'schedule', weekStart, weekEnd],
    queryFn: () =>
      api<WorkoutScheduleItem[]>(
        `/api/v1/workouts/schedule?date_from=${weekStart}&date_to=${weekEnd}`,
      ),
    enabled: weekStart !== currentWeekStart,
  });
  const selectedSchedule = useQuery({
    queryKey: ['workout', 'schedule', selectedWeekStart, selectedWeekEnd],
    queryFn: () =>
      api<WorkoutScheduleItem[]>(
        `/api/v1/workouts/schedule?date_from=${selectedWeekStart}&date_to=${selectedWeekEnd}`,
      ),
    enabled: selectedWeekStart !== currentWeekStart,
  });
  const displayedSchedule = weekStart === currentWeekStart ? week : viewedSchedule;
  const selectedScheduleQuery = selectedWeekStart === currentWeekStart ? week : selectedSchedule;
  const recovery = useQuery({
    queryKey: ['workout', 'recovery'],
    queryFn: ({ signal }) => api<WorkoutRecoveryState>('/api/v1/workouts/recovery', { signal }),
    refetchOnMount: 'always',
    enabled: Boolean(user),
  });
  const rotation = useQuery({
    queryKey: ['workout', 'session-rotation'],
    queryFn: () =>
      api<ApiSchemas['SessionRotationStateResponse']>('/api/v1/workouts/session-rotation', {
        cache: 'no-store',
      }),
    enabled: Boolean(user?.has_active_program),
    retry: false,
  });
  const cardioWeek = useQuery({
    queryKey: queryKeys.cardio.range(weekStart, weekEnd),
    queryFn: () =>
      api<CardioSession[]>(
        `/api/v1/workouts/cardio?date_from=${weekStart}&date_to=${weekEnd}&limit=100`,
      ),
  });
  const selectedCardioWeek = useQuery({
    queryKey: queryKeys.cardio.range(selectedWeekStart, selectedWeekEnd),
    queryFn: () =>
      api<CardioSession[]>(
        `/api/v1/workouts/cardio?date_from=${selectedWeekStart}&date_to=${selectedWeekEnd}&limit=100`,
      ),
  });
  const weeklyReview = useQuery({
    queryKey: ['weekly-check-ins', 'current'],
    queryFn: () => api<WeeklyCheckInCurrent>('/api/v1/check-ins/weekly/current'),
  });
  const workout = useQuery({
    queryKey: ['workout', 'today'],
    queryFn: () => api<Workout>('/api/v1/workouts/today'),
    initialData: () => (user ? loadCurrentActiveWorkoutSnapshot(user.id) : undefined),
    initialDataUpdatedAt: 0,
    refetchOnReconnect: false,
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 1,
  });
  const noTodayWorkout = workout.error instanceof ApiError && workout.error.status === 404;
  const hasPendingLocalChanges = Boolean(
    user && workout.data && loadActiveWorkoutQueue(user.id, workout.data.id).queue.length > 0,
  );
  const visibleWorkout = noTodayWorkout && !hasPendingLocalChanges ? undefined : workout.data;
  const suspendDiscard = useMemo(
    () => ({ ...authDiscardSnapshot(), userId: user?.id, workoutId: workout.data?.id }),
    [user?.id, workout.data?.id],
  );

  const persistSnapshotOnSuspend = useCallback(() => {
    if (!user || !workout.data || workout.data.status !== 'in_progress') return;
    void crossContextCoordinator
      .run(activeWorkoutLockName(user.id, workout.data.id), () => {
        if (authDiscardChanged(suspendDiscard) || requiresLegacyReauthentication()) return;
        saveActiveWorkoutSnapshot(user.id, workout.data!);
        if (authDiscardChanged(suspendDiscard))
          discardActiveWorkoutDataAfterAuthChange(user.id, workout.data!.id);
      })
      .catch(() => undefined);
  }, [suspendDiscard, user, workout.data]);

  useEffect(() => {
    const refreshOnReturn = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine) return;
      const queueLength =
        user && workout.data ? loadActiveWorkoutQueue(user.id, workout.data.id).queue.length : 0;
      if (queueLength > 0) return;
      void queryClient.invalidateQueries({ queryKey: ['workout', 'today'], exact: true });
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') persistSnapshotOnSuspend();
      else refreshOnReturn();
    };
    window.addEventListener('pagehide', persistSnapshotOnSuspend);
    window.addEventListener('freeze', persistSnapshotOnSuspend);
    window.addEventListener('pageshow', refreshOnReturn);
    window.addEventListener('focus', refreshOnReturn);
    window.addEventListener('online', refreshOnReturn);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', persistSnapshotOnSuspend);
      window.removeEventListener('freeze', persistSnapshotOnSuspend);
      window.removeEventListener('pageshow', refreshOnReturn);
      window.removeEventListener('focus', refreshOnReturn);
      window.removeEventListener('online', refreshOnReturn);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [persistSnapshotOnSuspend, queryClient, user, workout.data]);

  useEffect(() => {
    if (!user || !isPwaStandalone() || workout.fetchStatus !== 'idle') return;
    const snapshot = loadCurrentActiveWorkoutSnapshot(user.id);
    if (!snapshot || snapshot.status !== 'in_progress') return;
    const resumed = visibleWorkout?.id === snapshot.id && visibleWorkout.status === 'in_progress';
    trackProductEvent(
      {
        name: resumed ? 'pwa_workout_resume_success' : 'pwa_workout_resume_failure',
        surface: productEventSurface(),
      },
      { dedupe: 'session', dedupeKey: `workout:${snapshot.id}` },
    );
  }, [user, visibleWorkout, workout.fetchStatus]);

  const todayScheduleItem =
    weekWorkoutForDate(week.data, today) ??
    (visibleWorkout
      ? {
          id: visibleWorkout.id,
          scheduled_date: visibleWorkout.scheduled_date,
          scheduled_time: visibleWorkout.scheduled_time,
          title: visibleWorkout.title,
          status: visibleWorkout.status,
          day_number: visibleWorkout.day_number,
          week_number: visibleWorkout.week_number,
        }
      : undefined);
  const selectedScheduleItem = weekWorkoutForDate(selectedScheduleQuery.data, selectedDate);
  const comments = useQuery({
    queryKey: todayScheduleItem
      ? queryKeys.workoutComments.client(todayScheduleItem.id, user?.id)
      : ['workout', 'comments', 'today', 'disabled'],
    queryFn: ({ signal }) =>
      api<WorkoutComment[]>(`/api/v1/workouts/${todayScheduleItem!.id}/comments`, { signal }),
    enabled: Boolean(todayScheduleItem),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30000,
  });
  const trainerComment =
    !comments.isFetchedAfterMount || comments.isError
      ? undefined
      : comments.data
          ?.slice()
          .sort(
            (left, right) =>
              new Date(right.updated_at ?? right.created_at).getTime() -
                new Date(left.updated_at ?? left.created_at).getTime() || right.id - left.id,
          )[0];

  const detailsOpen =
    view === 'workout' || (view === 'auto' && visibleWorkout?.status === 'completed');
  const profileMissing = useMemo(
    () =>
      Boolean(
        user && !user.has_active_program && !programProfileReadiness(user.profile).isComplete,
      ),
    [user],
  );
  const hasActiveProgram =
    Boolean(user?.has_active_program) && recovery.data?.status !== 'no_active_program';
  const recoveryParams = new URLSearchParams(search);
  const linkedRecovery = recoveryParams.has('recovery_workout_id');
  const recoveryWorkoutId = linkedRecovery
    ? positiveIntegerParam(recoveryParams, 'recovery_workout_id')
    : openedRecoveryId;
  const recoveryOpen = recoveryWorkoutId !== undefined;
  const recoveryState =
    !recovery.error && (!linkedRecovery || recovery.isFetchedAfterMount)
      ? recovery.data
      : undefined;
  const missedWorkout = selectMissedWorkout(recoveryState, recoveryWorkoutId);
  const assignments = useQuery({
    queryKey: ['trainer-feedback', user?.id, 'next', user?.trainer?.id],
    queryFn: ({ signal }) =>
      api<components['schemas']['ClientFeedbackItem'][]>(
        '/api/v1/check-ins/trainer-feedback?outstanding=true',
        { signal },
      ),
    enabled: !!user?.trainer && capabilities.canMutateProgress,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30000,
    retry: false,
  });
  const nextActionPlan = selectNextAction({
    assignment:
      assignments.isFetchedAfterMount && !assignments.isError ? assignments.data?.[0] : undefined,
    appFocus: user?.app_focus,
    today,
    hasActiveProgram,
    workout: visibleWorkout,
    todayScheduleItem,
    trainerComment,
    weeklyReview: weeklyReview.data,
    lastCompletedWorkoutOn: progress.data?.training.last_completed_workout_on,
    nextWorkout: progress.data?.training.next_workout,
    recovery: recoveryState,
    recoveryWorkoutId,
    profileBlocksRecommendation: profileMissing,
    hasNutritionConfirmation: nutritionConfirmed,
    nutritionDataAvailable,
    hasFoodShortcut:
      selectedDate === today &&
      capabilities.canMutateNutritionEntries &&
      nutrition.diary.isSuccess &&
      !nutrition.diary.data?.repeat_candidate,
  });
  const weekAboveOverview =
    desktopWeekNavigation && !['profile', 'ready_program'].includes(nextActionPlan.primary.kind);
  useLayoutEffect(() => {
    const target = weekAboveOverview ? desktopWeekSlot.current : mobileWeekSlot.current;
    if (!target || target.contains(weekHost)) return;
    target.appendChild(weekHost);
    if (pendingWeekFocus.current?.isConnected && document.activeElement === document.body) {
      pendingWeekFocus.current.focus({ preventScroll: true });
    }
    pendingWeekFocus.current = null;
  }, [weekAboveOverview, detailsOpen, weekHost]);
  const start = useMutation({
    mutationFn: (workoutId: number) =>
      api<Workout>(`/api/v1/workouts/${workoutId}/start`, { method: 'POST' }),
    onSuccess: async (startedWorkout) => {
      trackCoreProductEvent(
        { name: 'workout_started', surface: productEventSurface() },
        'workout_started',
      );
      if (user?.has_workout_history === false) {
        trackGrowthEvent('first_workout_started', { dedupe: 'session' });
      }
      trackProductEvent(
        {
          name: 'next_action_completed',
          surface: productEventSurface(),
          action_kind: 'scheduled_workout',
          position: 'primary',
        },
        { dedupe: 'session', dedupeKey: `next-action:scheduled-workout:${startedWorkout.id}` },
      );
      queryClient.setQueryData(['workout', 'today'], startedWorkout);
      queryClient.setQueryData<WorkoutScheduleItem[]>(['workout', 'week'], (items) =>
        items?.map((item) =>
          item.id === startedWorkout.id ? { ...item, status: startedWorkout.status } : item,
        ),
      );
      workoutReady();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workout', 'week'], exact: true }),
        queryClient.invalidateQueries({ queryKey: queryKeys.progress.summaries }),
      ]);
    },
    onError: (reason) => toast((reason as Error).message, 'error'),
  });

  useEffect(() => {
    if (!detailsOpen) return;
    const details = detailsRef.current;
    details?.scrollIntoView?.({ behavior: 'instant', block: 'start' });
    if (!details) return;

    // The current set can arrive after the panel opens. Correct dock clearance
    // once when it mounts, without scrolling again on query refresh.
    let frame: number | null = null;
    let corrected = false;
    const correctOnce = () => {
      if (corrected || frame !== null) return;
      const action = details.querySelector<HTMLElement>(
        '.active-workout-set.is-current [data-workout-field="done"]',
      );
      const dock = document.getElementById('appBottomNav');
      if (!action || !dock) return;

      frame = window.requestAnimationFrame(() => {
        frame = null;
        if (!details.isConnected || corrected) return;
        const viewport = window.visualViewport;
        const viewportTop = viewport?.offsetTop ?? 0;
        const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
        const dockRect = dock.getBoundingClientRect();
        if (dockRect.top > viewportTop && dockRect.height < viewportBottom) {
          const actionRect = action.getBoundingClientRect();
          // Keep a larger clearance than the dock edge: font metrics can shift
          // the action down after initial mount, especially on narrow WebKit/Chromium.
          const safeBottom = Math.min(viewportBottom, dockRect.top) - 56;
          if (actionRect.top < viewportBottom && actionRect.bottom > safeBottom) {
            window.scrollBy({
              top: Math.ceil(actionRect.bottom - safeBottom),
              behavior: 'instant',
            });
          }
        }
        corrected = true;
        observer.disconnect();
      });
    };
    const observer = new MutationObserver(correctOnce);
    observer.observe(details, { childList: true, subtree: true });
    correctOnce();

    return () => {
      observer.disconnect();
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [detailsOpen]);

  const setRecoveryDialogOpen = (open: boolean) => {
    setOpenedRecoveryId(open ? missedWorkout?.id : undefined);
    if (open || !linkedRecovery) return;
    const params = new URLSearchParams(search);
    params.delete('recovery_workout_id');
    const nextSearch = params.toString();
    navigate(`/app${nextSearch ? `?${nextSearch}` : ''}${hash}`, true, window.history.state);
  };

  useEffect(() => {
    const calendarContext = `${timeZone}:${today}`;
    if (calendarContextRef.current === calendarContext) return;
    calendarContextRef.current = calendarContext;
    setSelectedDate(today);
    setWeekAnchor(today);
    // A resumed workout stays open when the profile's calendar day changes.
    setView((current) =>
      current === 'workout' && visibleWorkout?.status === 'in_progress' ? current : 'dashboard',
    );
    setOpenedRecoveryId(undefined);
    void Promise.all([
      queryClient.invalidateQueries({ queryKey: ['workout', 'today'], exact: true }),
      queryClient.invalidateQueries({ queryKey: ['workout', 'week'], exact: true }),
      queryClient.invalidateQueries({ queryKey: ['workout', 'recovery'], exact: true }),
      queryClient.invalidateQueries({ queryKey: ['weekly-check-ins', 'current'], exact: true }),
      queryClient.invalidateQueries({ queryKey: queryKeys.progress.summaries }),
    ]);
  }, [queryClient, timeZone, today, visibleWorkout?.status]);

  const workoutFailed = Boolean(workout.error && !noTodayWorkout && !visibleWorkout);
  const previousNoteWorkoutId =
    selectedDate === today &&
    visibleWorkout &&
    (visibleWorkout.status === 'planned' || visibleWorkout.status === 'in_progress')
      ? visibleWorkout.id
      : null;
  const priorityContextLoading = Boolean(
    !visibleWorkout &&
    user?.has_active_program &&
    (week.isLoading ||
      recovery.isLoading ||
      weeklyReview.isLoading ||
      (todayScheduleItem && comments.isLoading)),
  );

  if (detailsOpen && visibleWorkout) {
    return (
      <div className="today-workout-focus" ref={detailsRef}>
        <header className="today-workout-focus__header">
          <button className="today-text-link" type="button" onClick={() => setView('dashboard')}>
            <BrandLockup className="workout-brand" />
            <Icon name="arrow-left" size={16} /> К сводке
          </button>
          <div>
            <span>{visibleWorkout.title}</span>
            <strong>
              {visibleWorkout.status === 'completed' ? 'Итог тренировки' : 'Текущая тренировка'}
            </strong>
          </div>
          <span>
            День {visibleWorkout.day_number} ·{' '}
            {visibleWorkout.status === 'completed'
              ? 'Завершена'
              : visibleWorkout.status === 'in_progress'
                ? 'В процессе'
                : 'План'}
          </span>
        </header>
        <TodayWorkout
          key={visibleWorkout.id}
          embedded
          today={today}
          onCompletionClose={() => setView('dashboard')}
        />
      </div>
    );
  }

  return (
    <div className="today-dashboard today-dashboard--design-v2">
      <ActiveWorkoutSyncNotice />
      {user && capabilities.canMutatePrograms && <ExerciseNoteRecovery userId={user.id} />}
      <header className="today-dashboard__header">
        <p className="today-dashboard__date">{heading.title.replace(/^Сегодня · /, '')}</p>
        <h1 aria-label={heading.title}>Сегодня</h1>
        <p className="today-dashboard__desktop-summary">Тренировки, питание и прогресс за день</p>
      </header>

      {weekAboveOverview && <div ref={desktopWeekSlot} />}
      {createPortal(
        <WeekContext
          anchorDate={weekAnchor}
          cardio={cardioWeek.data}
          navigation={
            desktopWeekNavigation
              ? {
                  onPrevious: () => setWeekAnchor((anchor) => addCalendarDays(anchor, -7)),
                  onNext: () => setWeekAnchor((anchor) => addCalendarDays(anchor, 7)),
                }
              : undefined
          }
          selectedDate={selectedDate}
          today={today}
          timeZone={timeZone}
          workouts={displayedSchedule.data}
          loading={displayedSchedule.isLoading || cardioWeek.isLoading}
          error={Boolean(displayedSchedule.error || cardioWeek.error)}
          onRetry={() => void Promise.all([displayedSchedule.refetch(), cardioWeek.refetch()])}
          onSelect={(date) => {
            setSelectedDate(date);
            setView('dashboard');
            setRecoveryDialogOpen(false);
            if (date !== today) {
              trackProductEvent({
                name: 'today_week_navigated',
                surface: productEventSurface(),
                direction: 'workout_day',
              });
            }
          }}
        />,
        weekHost,
      )}

      <div className="today-dashboard__overview">
        <div className="today-dashboard__training">
          <section
            className={`today-workout-spotlight semantic-card semantic-card--action semantic-card--training${noTodayWorkout ? ' today-workout-spotlight--rest-day' : ''}`}
            data-card-variant="action"
            data-semantic-family="training"
            aria-labelledby="today-workout-title"
          >
            {selectedDate !== today ? (
              selectedScheduleQuery.isLoading ? (
                <div
                  className="today-summary-skeleton"
                  aria-label="Загружаем выбранный день"
                  role="status"
                >
                  <Skeleton height="34px" width="62%" />
                  <Skeleton height="20px" width="44%" />
                </div>
              ) : selectedScheduleQuery.error ? (
                <div className="today-inline-state" role="alert">
                  <strong id="today-workout-title">Не удалось загрузить выбранный день</strong>
                  <button
                    className="today-text-link"
                    type="button"
                    onClick={() => void selectedScheduleQuery.refetch()}
                  >
                    Повторить
                  </button>
                </div>
              ) : selectedScheduleItem ? (
                <div className="today-selected-day">
                  <h2 id="today-workout-title">{selectedScheduleItem.title}</h2>
                  <p>
                    {workoutStatusLabel(selectedScheduleItem.status)} ·{' '}
                    {formatWorkoutDate(selectedScheduleItem.scheduled_date, today)}
                  </p>
                  <AppLink
                    className="today-text-link"
                    to={
                      selectedScheduleItem.status === 'completed'
                        ? `/app?section=progress&workout_id=${selectedScheduleItem.id}`
                        : `/app?section=programs&workout_id=${selectedScheduleItem.id}&return_to=${encodeURIComponent('/app?section=today')}`
                    }
                  >
                    Открыть тренировку
                  </AppLink>
                </div>
              ) : (
                <div className="today-selected-day">
                  <h2 id="today-workout-title">Силовая тренировка не запланирована</h2>
                  <p>Выберите другой день или откройте программу тренировок.</p>
                </div>
              )
            ) : rotation.isLoading ? (
              <div className="today-inline-state" role="status">
                Проверяем порядок тренировок…
              </div>
            ) : rotation.data?.mode === 'rotation' ? (
              <SessionRotationToday
                state={rotation.data}
                refreshing={rotation.isFetching}
                pendingLocalChanges={hasPendingLocalChanges}
                onStarting={() => openWorkout(true)}
                onStarted={workoutReady}
                onResume={() => {
                  if (visibleWorkout?.id === rotation.data?.current?.workout_id) {
                    openWorkout();
                    return;
                  }
                  openWorkout(true);
                  void workout.refetch().then((result) => {
                    if (result.data?.id === rotation.data?.current?.workout_id) workoutReady();
                  });
                }}
              />
            ) : rotation.isError && visibleWorkout?.status !== 'in_progress' ? (
              <div className="today-inline-state" role="alert">
                <strong id="today-workout-title">Не удалось проверить порядок тренировок</strong>
                <button
                  className="today-text-link"
                  type="button"
                  onClick={() => void rotation.refetch()}
                >
                  Повторить
                </button>
              </div>
            ) : workout.isLoading ||
              priorityContextLoading ||
              (noTodayWorkout && progress.isLoading && user?.has_active_program) ? (
              <div className="today-workout-copy" role="status">
                <span>Обновление</span>
                <h2 id="today-workout-title">Загружаем план…</h2>
              </div>
            ) : workoutFailed ? (
              <>
                <div className="today-workout-copy" role="alert">
                  <span>{navigator.onLine ? 'Ошибка загрузки' : 'Нет связи'}</span>
                  <h2 id="today-workout-title">План не загрузился</h2>
                  <p>Проверьте соединение и попробуйте снова</p>
                </div>
                <Button fullWidth type="button" onClick={() => void workout.refetch()}>
                  Повторить
                </Button>
              </>
            ) : (
              <BreakfastAction
                userId={user?.id}
                key={[user?.id, today, visibleWorkout?.id, nextActionPlan.primary.kind].join('-')}
                today={today}
                timeZone={timeZone}
                candidate={
                  user &&
                  capabilities.canMutateNutritionEntries &&
                  !visibleWorkout &&
                  nextActionPlan.primary.kind === 'nutrition' &&
                  nutrition.diary.data?.status !== 'fasted'
                    ? nutrition.diary.data?.repeat_candidate
                    : null
                }
              >
                <WorkoutOverview
                  today={today}
                  workout={visibleWorkout}
                  todayScheduleItem={todayScheduleItem}
                  trainerComment={trainerComment}
                  progress={progress}
                  detailsOpen={detailsOpen}
                  startPending={start.isPending}
                  onOpenDetails={() => openWorkout()}
                  onAddActivity={() => navigate('/app?section=today&cardio=1')}
                  onStart={(workoutId) => {
                    openWorkout(true);
                    start.mutate(workoutId);
                  }}
                  canMutateProgress={capabilities.canMutateProgress}
                  hasActiveProgram={hasActiveProgram}
                  plan={nextActionPlan}
                  onOpenRecovery={() => setRecoveryDialogOpen(true)}
                />
              </BreakfastAction>
            )}
          </section>

          {previousNoteWorkoutId !== null && (
            <PreviousWorkoutNote workoutId={previousNoteWorkoutId} />
          )}

          {selectedDate === today && missedWorkout && (
            <WorkoutRecovery
              key={`${missedWorkout.id}:${missedWorkout.scheduled_date}:${missedWorkout.scheduled_time}:${recoveryOpen}`}
              workout={missedWorkout}
              timeZone={timeZone}
              open={recoveryOpen}
              onOpenChange={setRecoveryDialogOpen}
              hideTrigger
            />
          )}
          {selectedDate === today && recoveryOpen && !missedWorkout && !recovery.isFetching && (
            <div className="today-inline-state" role="alert">
              <p>
                {recovery.error
                  ? 'Не удалось проверить расписание.'
                  : 'Тренировка недоступна для восстановления.'}
              </p>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setRecoveryDialogOpen(false)}
              >
                Закрыть
              </Button>
            </div>
          )}

          {!weekAboveOverview && <div ref={mobileWeekSlot} />}
        </div>
        <div className="today-dashboard__facts">
          <NutritionSummary
            date={selectedDate}
            today={today}
            nutrition={nutrition}
            canAddFood={capabilities.canMutateNutritionEntries}
            showAction={
              selectedDate !== today || !planUsesTodayDestination(nextActionPlan, 'nutrition')
            }
          />
          <ActivitySummary
            cardio={selectedCardioWeek.data}
            date={selectedDate}
            error={Boolean(selectedCardioWeek.error)}
            loading={selectedCardioWeek.isLoading}
            timeZone={timeZone}
            today={today}
          />
          {user && capabilities.canMutateProgress && selectedDate === today ? (
            <FastEntry
              key={user.id + '-' + today}
              userId={user.id}
              today={today}
              timeZone={timeZone}
              todayWeight={
                latestMeasurement?.measured_on === today ? latestMeasurement.weight_kg : null
              }
              renderProgress={(action) => (
                <ProgressSummaryPanel summary={progress} weightAction={action} />
              )}
            />
          ) : (
            <ProgressSummaryPanel summary={progress} />
          )}
          {user && wellbeingRequested && (
            <>
              {!capabilities.canMutateProgress && (
                <p
                  id="demo-wellbeing-unavailable"
                  tabIndex={-1}
                  className="muted demo-capability-notice"
                  role="status"
                >
                  Отметка самочувствия доступна после входа. В демо ответы не отправляются.
                </p>
              )}
              {capabilities.canMutateProgress && (
                <DailyWellbeingCheckIn
                  autoFocus={initialWellbeingOpen}
                  initialDate={initialWellbeingDate || selectedDate}
                  key={`${user.id}:${initialWellbeingDate || selectedDate}:${
                    initialWellbeingOpen ? 'open' : 'closed'
                  }`}
                  onExit={initialWellbeingOpen ? onWellbeingExit : undefined}
                  onSaved={initialWellbeingOpen ? clearQuickAction : undefined}
                  timeZone={timeZone}
                  userId={user.id}
                />
              )}
            </>
          )}
        </div>
      </div>

      {!wellbeingRequested &&
        (initialCardioOpen || showCardioLog) &&
        (capabilities.canMutateProgress ? (
          <Suspense fallback={<LoadingState />}>
            <CardioQuickLog
              key={`${selectedDate}:${initialCardioOpen}`}
              onDismiss={() => {
                setShowCardioLog(true);
                clearQuickAction();
              }}
              startOpen={initialCardioOpen}
              today={selectedDate}
            />
          </Suspense>
        ) : (
          <p
            id="demo-cardio-unavailable"
            tabIndex={-1}
            className="muted demo-capability-notice"
            role="status"
          >
            Добавление кардио доступно после входа.
          </p>
        ))}
    </div>
  );
}
