import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { ProgramTemplate, WorkoutScheduleItem } from '../../shared/api/types';
import { dateInputValue, formatCalendarDate } from '../../shared/dateTime';
import { AppLink } from '../../shared/navigation/router';
import { workoutStatusLabel } from '../../shared/statusLabels';
import {
  DisclosureIcon,
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../shared/ui/common';
import { ProgressExperience } from './ProgressExperience';
import { WeeklyCheckInCard } from './WeeklyCheckInCard';
import { WorkoutFeedbackDisclosure } from './WorkoutFeedback';
import { WorkoutRecovery } from './WorkoutRecovery';

function formatDate(value: string): string {
  return formatCalendarDate(value, {
    day: 'numeric',
    month: 'short',
    weekday: 'short',
  });
}

function ScheduleRow({
  item,
  timeZone,
  focusedCommentId,
  focusedExerciseId,
}: {
  item: WorkoutScheduleItem;
  timeZone?: string | null;
  focusedCommentId?: number | null;
  focusedExerciseId?: number | null;
}) {
  return (
    <article
      className="list-row workout-context-row"
      id={`workout-schedule-${item.id}`}
      tabIndex={-1}
      aria-label={`Тренировка ${item.title} в расписании`}
    >
      <div className="list-row__main">
        <strong>{item.title}</strong>
        <span className="muted">
          {formatDate(item.scheduled_date)}
          {item.scheduled_time ? ` в ${item.scheduled_time.slice(0, 5)}` : ''} · неделя{' '}
          {item.week_number}
        </span>
        <Badge>{workoutStatusLabel(item.status)}</Badge>
      </div>
      {(item.status === 'planned' || item.status === 'missed') && (
        <div className="list-row__actions workout-schedule-actions">
          <WorkoutRecovery
            workout={item}
            timeZone={timeZone}
            triggerLabel={item.status === 'missed' ? 'Вернуться к тренировке' : 'Изменить план'}
          />
        </div>
      )}
      <WorkoutFeedbackDisclosure
        workoutId={item.id}
        workoutTitle={item.title}
        workoutDate={item.scheduled_date}
        exercises={[]}
        viewer="client"
        focusedCommentId={focusedCommentId}
        focusedExerciseId={focusedExerciseId}
        defaultOpen={Boolean(focusedCommentId)}
      />
    </article>
  );
}

export function SchedulePanel({
  hasActiveProgram,
  readOnly,
  timeZone,
  focusedWorkoutId,
  focusedCommentId,
  focusedExerciseId,
}: {
  hasActiveProgram?: boolean;
  readOnly?: boolean;
  timeZone?: string | null;
  focusedWorkoutId?: number | null;
  focusedCommentId?: number | null;
  focusedExerciseId?: number | null;
}) {
  const schedule = useQuery({
    queryKey: ['workout', 'schedule'],
    queryFn: () => api<WorkoutScheduleItem[]>('/api/v1/workouts/schedule'),
  });
  // Observe the same Plan data as TemplatesList without a second request.
  const queryClient = useQueryClient();
  const templates = useSyncExternalStore(
    (notify) => queryClient.getQueryCache().subscribe(notify),
    () => queryClient.getQueryState<ProgramTemplate[]>(['templates', 'mine']),
  );
  // On Plan the header above this disclosure changes height on the first load.
  // Fetch in parallel, but keep the toggle out of reach until its position is stable.
  const planPending =
    hasActiveProgram !== undefined &&
    templates?.status === 'pending' &&
    templates.fetchStatus !== 'paused';
  // A retry after an error or offline pause must not unmount an open workout.
  const [waitingForPlan, setWaitingForPlan] = useState(planPending);
  if (waitingForPlan && !planPending) setWaitingForPlan(false);
  const templatesReady = templates?.status === 'success';
  const canOpenAssignment =
    templatesReady &&
    templates.data?.some((item) => item.is_active_for_current_user && item.assigned_program_id);
  useEffect(() => {
    if (
      waitingForPlan ||
      !focusedWorkoutId ||
      !schedule.data?.some((item) => item.id === focusedWorkoutId && item.status !== 'completed')
    )
      return;
    const row = document.getElementById(`workout-schedule-${focusedWorkoutId}`);
    let disclosure = row?.closest<HTMLDetailsElement>('details');
    while (disclosure) {
      disclosure.open = true;
      disclosure = disclosure.parentElement?.closest<HTMLDetailsElement>('details') ?? null;
    }
    row?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [focusedWorkoutId, schedule.data, waitingForPlan]);

  if (waitingForPlan) return <LoadingState label="Загружаем расписание…" />;

  const today = dateInputValue(new Date(), timeZone ?? undefined);
  const upcoming =
    schedule.data
      ?.filter(
        (item) =>
          item.status === 'in_progress' ||
          (item.scheduled_date >= today && item.status !== 'completed'),
      )
      .slice(0, 4) ?? [];
  const primary = upcoming.length ? upcoming : (schedule.data?.slice(0, 4) ?? []);
  const remaining = schedule.data?.filter((item) => !primary.includes(item)) ?? [];
  const row = (item: WorkoutScheduleItem) => (
    <ScheduleRow
      key={`${item.id}-${item.scheduled_date}-${item.scheduled_time}-${item.status}`}
      item={item}
      timeZone={timeZone}
      focusedCommentId={
        focusedWorkoutId === item.id && item.status !== 'completed' ? focusedCommentId : null
      }
      focusedExerciseId={
        focusedWorkoutId === item.id && item.status !== 'completed' ? focusedExerciseId : null
      }
    />
  );
  return (
    <Card
      className="workout-schedule-card"
      title="Расписание"
      description="Ближайшие тренировки · календарь на восемь недель"
    >
      {schedule.isLoading ? (
        <LoadingState />
      ) : schedule.error ? (
        <ErrorState
          message={(schedule.error as Error).message}
          retry={() => void schedule.refetch()}
        />
      ) : !schedule.data?.length ? (
        <>
          <EmptyState
            title="В календаре на ближайшие восемь недель нет тренировок"
            text={
              readOnly
                ? 'Настроить программу можно после входа.'
                : canOpenAssignment
                  ? 'Проверьте даты программы и порядок тренировок.'
                  : hasActiveProgram === false && templatesReady
                    ? 'Выберите или создайте программу выше, чтобы запланировать тренировки.'
                    : hasActiveProgram && templatesReady
                      ? 'Проверьте, осталась ли незавершённая тренировка в разделе «Сегодня».'
                      : undefined
            }
          />
          {canOpenAssignment && !readOnly && (
            <AppLink
              className="button-link secondary-link"
              to="/app?section=programs&view=manage&panel=operations"
            >
              Проверить назначение
            </AppLink>
          )}
        </>
      ) : (
        <div className="list-grid workout-schedule-list">
          {primary.map(row)}
          {remaining.length > 0 && (
            <details className="workout-schedule-all">
              <summary className="yfc-disclosure-summary">
                Все восемь недель · ещё {remaining.length}
                <DisclosureIcon />
              </summary>
              <div className="list-grid workout-schedule-list">{remaining.map(row)}</div>
            </details>
          )}
        </div>
      )}
    </Card>
  );
}

export function ProgressSchedule({
  timeZone,
  focusedWorkoutId,
  focusedCommentId,
  focusedExerciseId,
  focusWeeklyReview = false,
  userId = 'anonymous',
  measurementDiary,
}: {
  timeZone?: string | null;
  focusedWorkoutId?: number | null;
  focusedCommentId?: number | null;
  focusedExerciseId?: number | null;
  focusWeeklyReview?: boolean;
  userId?: number | 'anonymous';
  measurementDiary?: ReactNode;
}) {
  return (
    <div className="stack progress-schedule">
      <ProgressExperience measurementDiary={measurementDiary} timeZone={timeZone} />
      <WeeklyCheckInCard autoFocus={focusWeeklyReview} userId={userId} />
      <SchedulePanel
        timeZone={timeZone}
        focusedWorkoutId={focusedWorkoutId}
        focusedCommentId={focusedCommentId}
        focusedExerciseId={focusedExerciseId}
      />
    </div>
  );
}
