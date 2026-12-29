import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type {
  TrainingAnalytics,
  WorkoutProgress,
  WorkoutTimelineItem,
} from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';
import { AppLink } from '../../shared/navigation/router';
import { workoutStatusLabel } from '../../shared/statusLabels';
import {
  Badge,
  Button,
  DisclosureIcon,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../shared/ui/common';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { DateInput, TimeInput } from '../../shared/ui/PickerInput';
import { Icon } from '../../shared/ui/Icon';
import { WorkoutFeedbackDisclosure } from '../workouts/WorkoutFeedback';
import { workoutCompletionFeedbackLabels } from '../workouts/WorkoutCompletionSummary';
import { MuscleWorkloadList } from '../workouts/MuscleWorkload';
import { formatWorkoutSides } from '../workouts/workoutSideDisplay';

function formatDate(value: string): string {
  return new Date(`${value}T12:00:00`).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function CoachScheduleForm({
  workout,
  pending,
  onSave,
}: {
  workout: WorkoutTimelineItem;
  pending: boolean;
  onSave(date: string, time: string): void;
}) {
  const [date, setDate] = useState(workout.scheduled_date);
  const [time, setTime] = useState(workout.scheduled_time?.slice(0, 5) ?? '');
  return (
    <form
      className="toolbar wrap"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(date, time);
      }}
    >
      <label className="field compact-field">
        <span>Дата</span>
        <DateInput
          value={date}
          min={new Date().toISOString().slice(0, 10)}
          onChange={(event) => setDate(event.target.value)}
          required
        />
      </label>
      <label className="field compact-field">
        <span>Время</span>
        <TimeInput value={time} onChange={(event) => setTime(event.target.value)} />
      </label>
      <button
        type="submit"
        className="secondary"
        disabled={
          pending ||
          (date === workout.scheduled_date && time === (workout.scheduled_time?.slice(0, 5) ?? ''))
        }
      >
        {pending ? 'Сохраняем…' : 'Изменить дату и время'}
      </button>
    </form>
  );
}

import { CoachPhotos } from '../workouts/ProgressPhotos';
function WorkoutExercises({ workout }: { workout: WorkoutTimelineItem }) {
  return !workout.exercises.length ? (
    <p className="muted">Упражнения не добавлены.</p>
  ) : (
    workout.exercises.map((exercise) => (
      <div className="list-row" key={exercise.workout_exercise_id}>
        <div className="list-row__main">
          <strong>{exercise.exercise_title}</strong>
          {exercise.notes && <span className="muted">{exercise.notes}</span>}
          <span className="muted">
            {exercise.sets
              .filter(
                (set) =>
                  set.is_completed ||
                  (set.sides &&
                    [set.sides.left, set.sides.right].some(
                      (side) =>
                        side &&
                        (side.is_completed ||
                          side.actual_reps != null ||
                          side.actual_weight != null ||
                          side.rir != null ||
                          side.reached_failure != null),
                    )),
              )
              .map((set) =>
                set.sides
                  ? formatWorkoutSides(set.sides)
                  : `${set.actual_weight == null ? 'вес не указан' : `${set.actual_weight} кг`} × ${set.actual_reps == null ? 'повторы не указаны' : set.actual_reps}`,
              )
              .join(' · ') || 'Нет выполненных подходов'}
          </span>
        </div>
      </div>
    ))
  );
}
export function ClientAnalytics({
  clientId,
  clientName,
  canComment = true,
  canSchedule = true,
  focusedWorkoutId = null,
}: {
  clientId: number;
  clientName: string;
  canComment?: boolean;
  canSchedule?: boolean;
  focusedWorkoutId?: number | null;
}) {
  const { toast } = useFeedback();
  const queryClient = useQueryClient();
  const revealedWorkout = useRef<number | null>(null);
  const [showTrainingWorkload, setShowTrainingWorkload] = useState(false);
  const progress = useQuery({
    queryKey: queryKeys.trainer.clientAnalytics(clientId),
    enabled: !focusedWorkoutId,
    queryFn: () => api<WorkoutProgress>(`/api/v1/coach/clients/${clientId}/analytics`),
  });
  const timeline = useQuery({
    queryKey: [...queryKeys.trainer.clientWorkouts(clientId), focusedWorkoutId ?? 'recent'],
    queryFn: ({ signal }) =>
      api<WorkoutTimelineItem[]>(
        `/api/v1/coach/clients/${clientId}/workouts?limit=30${focusedWorkoutId ? `&workout_id=${focusedWorkoutId}` : ''}`,
        { signal },
      ),
    ...(focusedWorkoutId ? { refetchOnMount: 'always' as const, retry: false } : {}),
    select: (items) =>
      focusedWorkoutId ? items.filter((workout) => workout.id === focusedWorkoutId) : items,
  });
  const trainingAnalytics = useQuery({
    queryKey: queryKeys.trainer.clientTrainingAnalytics(clientId),
    queryFn: () =>
      api<TrainingAnalytics>(`/api/v1/coach/clients/${clientId}/training-analytics?period_days=30`),
    enabled: showTrainingWorkload && !focusedWorkoutId,
    retry: false,
  });
  const scheduleMutation = useMutation({
    mutationFn: ({ workoutId, date, time }: { workoutId: number; date: string; time: string }) =>
      api(`/api/v1/coach/clients/${clientId}/workouts/${workoutId}/schedule`, {
        method: 'PATCH',
        body: { scheduled_date: date, scheduled_time: time || null },
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['coach', 'client', clientId, 'workouts'] }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.clientAnalytics(clientId) }),
      ]);
      toast('Дата и время тренировки изменены');
    },
    onError: (reason) => toast((reason as Error).message, 'error'),
  });

  useEffect(() => {
    if (!focusedWorkoutId || !timeline.data || !timeline.isFetchedAfterMount) return;
    const details = document.getElementById(`coach-workout-${focusedWorkoutId}`);
    if (!(details instanceof HTMLDetailsElement) || revealedWorkout.current === focusedWorkoutId)
      return;
    revealedWorkout.current = focusedWorkoutId;
    details.open = true;
    details.querySelector('summary')?.focus({ preventScroll: true });
    (details.closest('.coach-client-detail') ?? details).scrollIntoView({
      block: 'start',
      behavior: 'instant',
    });
  }, [focusedWorkoutId, timeline.data, timeline.isFetchedAfterMount]);

  return (
    <div className="stack">
      {!focusedWorkoutId && (
        <>
          <CoachPhotos key={clientId} clientId={clientId} />
          {progress.isLoading ? (
            <LoadingState label="Считаем показатели…" />
          ) : progress.error ? (
            <ErrorState
              message={(progress.error as Error).message}
              retry={() => void progress.refetch()}
            />
          ) : progress.data ? (
            <>
              <div className="metric-grid">
                <div className="metric">
                  <span>Соблюдение плана</span>
                  <strong>{progress.data.adherence_percent}%</strong>
                </div>
                <div className="metric">
                  <span>Завершено</span>
                  <strong>{progress.data.workouts_completed}</strong>
                </div>
                <div className="metric">
                  <span>Серия</span>
                  <strong>{progress.data.current_streak}</strong>
                </div>
                <div className="metric">
                  <span>Вес</span>
                  <strong>
                    {progress.data.weight_change_kg == null
                      ? '—'
                      : `${progress.data.weight_change_kg > 0 ? '+' : ''}${progress.data.weight_change_kg} кг`}
                  </strong>
                </div>
              </div>
              {(progress.data.workouts_skipped > 0 || progress.data.workouts_missed > 0) && (
                <p className="muted">
                  Пропущено: {progress.data.workouts_skipped}; просрочено:{' '}
                  {progress.data.workouts_missed}.
                </p>
              )}
              <section
                className="coach-client-training-workload"
                aria-labelledby="coach-training-workload-title"
              >
                <div className="measurement-diary__header">
                  <div>
                    <h3 id="coach-training-workload-title">Распределение нагрузки</h3>
                    <p>Факты за 30 дней и сравнение с предыдущим равным периодом.</p>
                  </div>
                  {!showTrainingWorkload && (
                    <Button
                      aria-expanded={false}
                      variant="secondary"
                      onClick={() => setShowTrainingWorkload(true)}
                    >
                      Показать данные
                      <Icon name="chevron-down" size={16} />
                    </Button>
                  )}
                </div>
                {showTrainingWorkload && (
                  <>
                    {trainingAnalytics.isLoading ? (
                      <LoadingState label="Загружаем распределение нагрузки…" />
                    ) : trainingAnalytics.error ? (
                      <ErrorState
                        message="Не удалось загрузить распределение нагрузки. Остальные данные клиента доступны."
                        retry={() => void trainingAnalytics.refetch()}
                      />
                    ) : trainingAnalytics.data ? (
                      <MuscleWorkloadList analytics={trainingAnalytics.data} />
                    ) : null}
                  </>
                )}
              </section>
              {!!progress.data.personal_records.length && (
                <div>
                  <h3>Лучшие результаты</h3>
                  <div className="list-grid top-gap">
                    {progress.data.personal_records.slice(0, 5).map((record) => (
                      <div className="list-row" key={record.exercise_id}>
                        <div>
                          <strong>{record.exercise_title}</strong>
                          <p className="muted">{formatDate(record.last_performed_on)}</p>
                        </div>
                        <strong>
                          {record.max_weight_kg == null ? '—' : `${record.max_weight_kg} кг`}
                        </strong>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </>
      )}
      <div>
        {!focusedWorkoutId && <h3>Лента тренировок</h3>}
        {timeline.isPending || (focusedWorkoutId && !timeline.isFetchedAfterMount) ? (
          <LoadingState />
        ) : focusedWorkoutId && (timeline.error || !timeline.data?.length) ? (
          <>
            <EmptyState title="Тренировка недоступна" />
            <AppLink to="/coach">К событиям</AppLink>
          </>
        ) : timeline.error ? (
          <ErrorState
            message={(timeline.error as Error).message}
            retry={() => void timeline.refetch()}
          />
        ) : !timeline.data?.length ? (
          <EmptyState title="Тренировок пока нет" />
        ) : (
          <div className="list-grid top-gap">
            {timeline.data.map((workout) => (
              <details
                className="card compact-disclosure"
                id={`coach-workout-${workout.id}`}
                key={workout.id}
              >
                <summary className="yfc-disclosure-summary">
                  <span>
                    <strong>{workout.title}</strong>
                    <small>
                      {formatDate(workout.scheduled_date)}
                      {workout.scheduled_time
                        ? ` в ${workout.scheduled_time.slice(0, 5)}`
                        : ''} · {workout.completed_sets} подх. ·{' '}
                      {workout.volume_incomplete
                        ? 'объём указан не полностью'
                        : `${Math.round(workout.volume_kg)} кг`}
                    </small>
                  </span>
                  <Badge>{workoutStatusLabel(workout.status)}</Badge>
                  <DisclosureIcon />
                </summary>
                <div className="stack top-gap">
                  {workout.status === 'planned' && canSchedule && (
                    <CoachScheduleForm
                      workout={workout}
                      pending={
                        scheduleMutation.isPending &&
                        scheduleMutation.variables?.workoutId === workout.id
                      }
                      onSave={(date, time) =>
                        scheduleMutation.mutate({ workoutId: workout.id, date, time })
                      }
                    />
                  )}
                  {!focusedWorkoutId && <WorkoutExercises workout={workout} />}
                  {(workout.completion_feedback || workout.completion_note) && (
                    <div className="workout-completion-context">
                      {workout.completion_feedback && (
                        <strong>
                          Самооценка клиента:{' '}
                          {workoutCompletionFeedbackLabels[workout.completion_feedback]}
                        </strong>
                      )}
                      {workout.completion_note && <p>{workout.completion_note}</p>}
                    </div>
                  )}
                  {focusedWorkoutId && workout.exercises.length > 0 && (
                    <details>
                      <summary className="yfc-disclosure-summary">
                        Посмотреть тренировку
                        <DisclosureIcon />
                      </summary>
                      <WorkoutExercises workout={workout} />
                    </details>
                  )}
                  <WorkoutFeedbackDisclosure
                    defaultOpen={Boolean(focusedWorkoutId)}
                    workoutId={workout.id}
                    workoutTitle={workout.title}
                    workoutDate={workout.scheduled_date}
                    exercises={workout.exercises.map((exercise) => ({
                      workoutExerciseId: exercise.workout_exercise_id,
                      title: exercise.exercise_title,
                    }))}
                    viewer="trainer"
                    clientId={clientId}
                    clientName={clientName}
                    canCompose={canComment}
                  />
                </div>
              </details>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
