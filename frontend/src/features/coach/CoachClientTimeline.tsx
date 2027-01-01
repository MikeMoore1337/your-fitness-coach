import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { BodyMeasurement, ApiSchemas, WorkoutTimelineItem } from '../../shared/api/types';
import { formatMeasurementDetail } from './coachMeasurementFacts';
import { queryKeys } from '../../shared/queryKeys';
import { Badge, EmptyState, ErrorState, LoadingState } from '../../shared/ui/common';
import { Icon } from '../../shared/ui/Icon';
import { productEventSurface, trackProductEvent } from '../../shared/analytics/productEvents';

type TimelineEventKind = 'workout' | 'check_in' | 'measurement';

type TimelineEvent = {
  key: string;
  date: string;
  kind: TimelineEventKind;
  title: string;
  detail: string;
  actionLabel?: string;
  action?: () => void;
};

function formatDate(value: string): string {
  return new Date(`${value}T12:00:00`).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function workoutEventLabel(workout: WorkoutTimelineItem): { title: string; detail: string } {
  if (workout.status === 'completed') {
    return {
      title: 'Тренировка завершена',
      detail: `${workout.title} · ${workout.completed_sets} подходов${workout.completion_note ? ' · есть комментарий клиента' : ''}`,
    };
  }
  if (workout.status === 'skipped') {
    return { title: 'Тренировка пропущена', detail: workout.title };
  }
  if (workout.status === 'missed') {
    return { title: 'Тренировка просрочена', detail: workout.title };
  }
  return { title: 'Тренировка запланирована', detail: workout.title };
}

export function CoachClientTimeline({
  clientId,
  enabled,
  nutrition,
  onAccessDenied,
  onOpenWorkout,
  onOpenCheckIn,
  onOpenProgress,
}: {
  clientId: number;
  enabled: boolean;
  nutrition: boolean;
  onAccessDenied: () => void;
  onOpenWorkout: (workoutId: number) => void;
  onOpenCheckIn: (checkInId: number) => void;
  onOpenProgress: () => void;
}) {
  const workouts = useQuery({
    queryKey: queryKeys.trainer.clientWorkouts(clientId),
    queryFn: ({ signal }) =>
      api<WorkoutTimelineItem[]>(`/api/v1/coach/clients/${clientId}/workouts?limit=30`, { signal }),
    refetchOnMount: 'always',
    enabled,
    retry: false,
  });
  const checkIns = useQuery({
    queryKey: queryKeys.trainer.clientCheckIns(clientId),
    queryFn: ({ signal }) =>
      api<ApiSchemas['CoachCheckInEvents']>(
        `/api/v1/coach/clients/${clientId}/weekly-check-ins?limit=12&timeline=true`,
        { signal },
      ),
    refetchOnMount: 'always',
    enabled: enabled && nutrition,
    retry: false,
  });
  const measurements = useQuery({
    queryKey: queryKeys.measurements.subject(clientId),
    queryFn: ({ signal }) =>
      api<BodyMeasurement[]>(`/api/v1/coach/clients/${clientId}/measurements`, { signal }),
    refetchOnMount: 'always',
    enabled,
    retry: false,
  });

  const sources = [
    { name: 'Тренировки', query: workouts },
    ...(nutrition ? [{ name: 'Недельные итоги', query: checkIns }] : []),
    { name: 'Замеры', query: measurements },
  ];
  const denied = sources.some(({ query }) =>
    [401, 403, 404].includes((query.error as { status?: number } | null)?.status ?? 0),
  );
  useEffect(() => {
    if (enabled && denied) onAccessDenied();
  }, [enabled, denied, onAccessDenied]);
  const workoutRows = workouts.isFetchedAfterMount && !workouts.isError ? workouts.data : undefined;
  const reportRows =
    nutrition && checkIns.isFetchedAfterMount && !checkIns.isError
      ? checkIns.data?.items
      : undefined;
  const measurementRows =
    measurements.isFetchedAfterMount && !measurements.isError ? measurements.data : undefined;
  const events = useMemo<TimelineEvent[]>(() => {
    const workoutEvents = (workoutRows ?? []).map((workout): TimelineEvent => {
      const label = workoutEventLabel(workout);
      return {
        key: `workout:${workout.id}`,
        date: workout.completed_at?.slice(0, 10) ?? workout.scheduled_date,
        kind: 'workout',
        title: label.title,
        detail: label.detail,
        actionLabel: workout.status === 'completed' ? 'Посмотреть' : 'Открыть план',
        action: () => {
          trackProductEvent({
            name: 'coach_timeline_event_opened',
            surface: productEventSurface(),
            kind: 'workout',
          });
          onOpenWorkout(workout.id);
        },
      };
    });
    const checkInEvents = (reportRows ?? [])
      .filter((row) => row.user_id === clientId)
      .map((checkIn): TimelineEvent => ({
        key: `check-in:${checkIn.id}`,
        date: checkIn.submitted_on,
        kind: 'check_in',
        title:
          checkIn.status === 'completed' ? 'Недельный итог отправлен' : 'Недельный итог пропущен',
        detail:
          `${formatDate(checkIn.week_start)} — ${formatDate(checkIn.week_end)}` +
          (checkIn.status === 'completed'
            ? checkIn.reviewed
              ? ' · Проверен'
              : ' · Ждёт проверки'
            : ''),
        ...(checkIn.status === 'completed'
          ? {
              actionLabel: 'Открыть итог',
              action: () => {
                trackProductEvent({
                  name: 'coach_timeline_event_opened',
                  surface: productEventSurface(),
                  kind: 'check_in',
                });
                onOpenCheckIn(checkIn.id);
              },
            }
          : {}),
      }));
    const measurementEvents = (measurementRows ?? []).map((measurement): TimelineEvent => ({
      key: `measurement:${measurement.id}`,
      date: measurement.measured_on,
      kind: 'measurement',
      title: 'Замер сохранён',
      detail: formatMeasurementDetail(measurement),
      actionLabel: 'Открыть прогресс',
      action: () => {
        trackProductEvent({
          name: 'coach_timeline_event_opened',
          surface: productEventSurface(),
          kind: 'measurement',
        });
        onOpenProgress();
      },
    }));
    const unique = new Map(
      [...workoutEvents, ...checkInEvents, ...measurementEvents].map((event) => [event.key, event]),
    );
    return Array.from(unique.values())
      .sort(
        (left, right) => right.date.localeCompare(left.date) || right.key.localeCompare(left.key),
      )
      .slice(0, 30);
  }, [
    clientId,
    reportRows,
    measurementRows,
    onOpenCheckIn,
    onOpenProgress,
    onOpenWorkout,
    workoutRows,
  ]);

  if (!enabled) return null;
  if (denied) return <LoadingState label="Проверяем доступ…" />;
  const loading = sources.some(({ query }) => query.isLoading || !query.isFetchedAfterMount);
  const failed = sources.filter(({ query }) => query.isError);
  return (
    <section
      className="coach-client-timeline"
      data-testid="coach-client-timeline"
      aria-labelledby="coach-client-timeline-title"
    >
      <div className="coach-os-section-heading">
        <div>
          <span className="eyebrow">Авторитетные события клиента</span>
          <h3 id="coach-client-timeline-title">Лента активности</h3>
        </div>
        {events.length > 0 && <Badge>{events.length}</Badge>}
      </div>
      {!nutrition && <p className="muted">Нет доступа к недельным итогам.</p>}
      {loading && <LoadingState label="Собираем события клиента…" />}
      {failed.map(({ name, query }) => (
        <ErrorState
          key={name}
          message={name + ' временно недоступны.'}
          retry={() => void query.refetch()}
        />
      ))}
      {events.length === 0 ? (
        !loading &&
        !failed.length && (
          <EmptyState
            title="Событий пока нет"
            text="Здесь появятся тренировки, итоги и замеры клиента."
          />
        )
      ) : (
        <ol className="coach-client-timeline__list">
          {events.map((event) => (
            <li
              className="coach-client-timeline__item"
              key={event.key}
              data-event-kind={event.kind}
            >
              <div className="coach-client-timeline__marker" aria-hidden="true" />
              <div className="coach-client-timeline__body">
                <div className="coach-client-timeline__meta">
                  <time dateTime={event.date}>{formatDate(event.date)}</time>
                  <Badge tone="neutral">
                    {event.kind === 'workout'
                      ? 'Тренировка'
                      : event.kind === 'check_in'
                        ? 'Итог'
                        : 'Замер'}
                  </Badge>
                </div>
                <strong>{event.title}</strong>
                <p>{event.detail}</p>
                {event.action && (
                  <button type="button" className="text-button" onClick={event.action}>
                    {event.actionLabel} <Icon name="arrow-right" size={16} />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
