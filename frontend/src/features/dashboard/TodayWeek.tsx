import type { CardioSession, WorkoutScheduleItem } from '../../shared/api/types';
import { dateInputValue } from '../../shared/dateTime';
import {
  TRAINING_WEEK_LEGEND,
  WeekStrip,
  type WeekStripActivity,
  type WeekStripDayMeta,
  type WeekStripStatus,
} from '../../shared/ui/WeekStrip';
const weekStatusPriority = ['in_progress', 'completed', 'planned', 'skipped'] as const;

export function weekWorkoutForDate(
  workouts: WorkoutScheduleItem[] | undefined,
  value: string,
): WorkoutScheduleItem | undefined {
  const matches = workouts?.filter((item) => item.scheduled_date === value) ?? [];
  const priority = (status: string) => {
    const index = weekStatusPriority.indexOf(status as (typeof weekStatusPriority)[number]);
    return index === -1 ? weekStatusPriority.length : index;
  };
  return matches.sort((left, right) => priority(left.status) - priority(right.status))[0];
}

function weekStatus(
  item: WorkoutScheduleItem | undefined,
  date: string,
  today: string,
): WeekStripStatus | null {
  if (!item) return null;
  if (item.status === 'completed') return { key: 'completed', label: 'Выполнено' };
  if (item.status === 'in_progress') {
    return { key: 'in-progress', label: 'В процессе' };
  }
  if (item.status === 'skipped') return { key: 'skipped', label: 'Пропущено' };
  if (item.status === 'planned' && date > today) {
    return { key: 'upcoming', label: 'Предстоит тренировка' };
  }
  if (item.status === 'planned') {
    return { key: 'planned', label: 'Запланировано' };
  }
  return null;
}

export function weekCardioForDate(
  sessions: CardioSession[] | undefined,
  value: string,
  timeZone: string,
): CardioSession[] {
  return (sessions ?? []).filter(
    (session) => dateInputValue(new Date(session.scheduled_at), timeZone) === value,
  );
}

function combinedWeekStatus(
  workout: WorkoutScheduleItem | undefined,
  cardio: CardioSession[],
  date: string,
  today: string,
): WeekStripStatus | null {
  if (workout && cardio.length === 0) return weekStatus(workout, date, today);
  const statuses = [workout?.status, ...cardio.map((session) => session.status)].filter(
    (status): status is string => Boolean(status),
  );
  if (statuses.length === 0) return null;
  if (statuses.includes('in_progress')) {
    return { key: 'in-progress', label: 'В процессе' };
  }
  if (statuses.every((status) => status === 'completed')) {
    return { key: 'completed', label: 'Выполнено' };
  }
  if (statuses.includes('completed')) {
    return { key: 'in-progress', label: 'Часть плана выполнена' };
  }
  if (statuses.every((status) => status === 'skipped')) {
    return { key: 'skipped', label: 'Пропущено' };
  }
  if (statuses.includes('planned')) {
    return {
      key: date > today ? 'upcoming' : 'planned',
      label: date > today ? 'Запланировано' : 'План на сегодня',
    };
  }
  return weekStatus(workout, date, today);
}

export function WeekContext({
  anchorDate,
  cardio,
  navigation,
  selectedDate,
  today,
  timeZone,
  workouts,
  loading,
  error,
  onRetry,
  onSelect,
}: {
  anchorDate: string;
  cardio?: CardioSession[];
  navigation?: { onPrevious(): void; onNext(): void };
  selectedDate: string;
  today: string;
  timeZone: string;
  workouts?: WorkoutScheduleItem[];
  loading: boolean;
  error: boolean;
  onRetry(): void;
  onSelect(value: string): void;
}) {
  return (
    <>
      <WeekStrip
        anchorDate={anchorDate}
        ariaLabel="Эта неделя"
        getDayMeta={(date): WeekStripDayMeta => {
          const item = weekWorkoutForDate(workouts, date);
          const cardioSessions = weekCardioForDate(cardio, date, timeZone);
          const status = combinedWeekStatus(item, cardioSessions, date, today);
          const activities: WeekStripActivity[] = [];
          if (item) activities.push({ key: 'strength', label: 'Силовая' });
          if (cardioSessions.length > 0) {
            activities.push({ key: 'cardio', label: 'Кардио' });
          }
          if (activities.length === 0 && !loading && !error) {
            activities.push({ key: 'rest', label: 'Отдых' });
          }
          return {
            activities,
            status,
          };
        }}
        headerAction={
          error && !navigation ? (
            <button className="today-text-link" type="button" onClick={onRetry}>
              Обновить план
            </button>
          ) : undefined
        }
        loading={loading}
        loadingLabel="Загружаем план недели"
        legend={TRAINING_WEEK_LEGEND}
        mode="picker"
        navigation={navigation}
        onSelect={onSelect}
        selectedDate={selectedDate}
        title="Эта неделя"
        today={today}
      />
      {error && navigation && (
        <button className="today-text-link" type="button" onClick={onRetry}>
          Обновить план
        </button>
      )}
    </>
  );
}
