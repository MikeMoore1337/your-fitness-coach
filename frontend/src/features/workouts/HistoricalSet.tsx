import { DisclosureIcon } from '../../shared/ui/common';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { ApiSchemas } from '../../shared/api/types';
import s from './WeeklyWork.module.css';

type Entry = ApiSchemas['PerformedSet'];

export function movementTitle(set: Entry) {
  return (
    set.exercise_title ||
    (set.catalog_title ? set.catalog_title + ' (сейчас в каталоге)' : 'Название не сохранилось')
  );
}

function result(kg?: number | null, reps?: number | null) {
  if (kg == null) return reps == null ? 'Повторения не указаны' : reps + ' повт.';
  return (
    kg.toLocaleString('ru-RU') + ' кг' + (reps == null ? ' · повторения не указаны' : ' × ' + reps)
  );
}

export function SetFacts({ entry }: { entry: Entry }) {
  const kind = entry.warmup
    ? 'Разминка'
    : entry.set_kind === 'drop'
      ? 'Дроп-сет'
      : entry.set_kind === 'working'
        ? 'Рабочий'
        : 'Тип не указан';
  return (
    <>
      {entry.set_number != null && <>Подход {entry.set_number} · </>}
      {kind} ·{' '}
      {entry.duration_minutes != null
        ? entry.duration_minutes + ' мин'
        : entry.hold_seconds != null
          ? entry.hold_seconds + ' с'
          : result(entry.weight_kg, entry.reps)}
      {entry.sides &&
        (['left', 'right'] as const).map((key) => {
          const side = entry.sides?.[key];
          return (
            <div key={key}>
              {key === 'left' ? 'Левая' : 'Правая'} ·{' '}
              {side?.is_completed ? result(side.actual_weight, side.actual_reps) : 'Нет отметки'}
            </div>
          );
        })}
    </>
  );
}

export function HistoricalSet({
  setId,
  label = 'Открыть запись',
}: {
  setId: number;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className={s.source} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="yfc-disclosure-summary">
        {label}
        <DisclosureIcon />
      </summary>
      {open && <Source key={setId} setId={setId} />}
    </details>
  );
}

function Source({ setId }: { setId: number }) {
  const query = useQuery({
    queryKey: ['completed-set', setId],
    queryFn: ({ signal }) =>
      api<ApiSchemas['HistoricalSet']>('/api/v1/workouts/history/sets/' + setId, { signal }),
    refetchOnMount: 'always',
    gcTime: 0,
    retry: false,
  });
  const row = query.data;
  if (query.isError || (row && row.entry.set_id !== setId))
    return (
      <p role="alert">
        Запись недоступна.{' '}
        <button type="button" onClick={() => void query.refetch()}>
          Повторить
        </button>
      </p>
    );
  if (!row || !query.isFetchedAfterMount) return <p role="status">Загружаем подход…</p>;
  return (
    <div>
      {row.day.split('-').reverse().join('.')} · {row.workout_title}
      <div>
        Упражнение {row.entry.exercise_order} · {movementTitle(row.entry)}
      </div>
      <SetFacts entry={row.entry} />
    </div>
  );
}
