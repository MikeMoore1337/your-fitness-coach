import { DateInput } from '../../shared/ui/PickerInput';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getUserFacingErrorMessage } from '../../shared/api/client';
import type { ApiSchemas, Exercise } from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';
import s from './PersonalProgress.module.css';
const dayLabel = (day: string) => day.split('-').reverse().join('.');
const units: Record<string, string> = {
  kg: 'кг',
  cm: 'см',
  min: 'мин',
  weeks: 'нед.',
  sessions: 'трен.',
  reps: 'повт.',
};
const url = '/api/v1/me/goals';
const metrics = {
  weight_kg: 'Вес тела, кг',
  waist_cm: 'Талия, см',
  chest_cm: 'Грудь, см',
  hips_cm: 'Бёдра, см',
  thigh_cm: 'Бедро, см',
  biceps_cm: 'Бицепс, см',
  working_kg: 'Рабочий вес, кг',
  reps: 'Повторения',
  active_weeks: 'Недели с тренировкой',
  workouts: 'Число тренировок',
  cardio_minutes: 'Кардио, мин',
};
const status = {
  active: 'В работе',
  achieved: 'Достигнута',
  overdue: 'Срок прошёл',
  archived: 'В архиве',
  insufficient: 'Недостаточно данных',
};
const key = [...queryKeys.progress.summaries, 'goals'];
type Goal = ApiSchemas['GoalRecord'];
export function PersonalGoals({
  page,
  go,
  today,
}: {
  page: number;
  go: (n: number) => void;
  today: string;
}) {
  const client = useQueryClient();
  const [selected, select] = useState('');
  const [editing, edit] = useState<Goal | null>(null);
  const [metric, set] = useState('weight_kg');
  const total = ['active_weeks', 'workouts', 'cardio_minutes'].includes(metric);
  const strength = ['working_kg', 'reps'].includes(metric);
  const goals = useQuery({ queryKey: key, queryFn: () => api<ApiSchemas['GoalView'][]>(url) });
  const id = selected || goals.data?.[0]?.goal.goal_id;
  const versions = useQuery({
    queryKey: [...key, id],
    queryFn: () => api<Goal[]>(url + '/' + id + '/versions'),
    enabled: !!id && page === 11,
  });
  const catalog = useQuery({
    queryKey: ['personal-goal-exercises'],
    queryFn: () => api<Exercise[]>('/api/v1/programs/exercises'),
    enabled: page === 9 && strength,
  });
  const save = useMutation({
    mutationFn: ({ item, body }: { item: Goal | null; body: unknown }) =>
      api<Goal>(item ? url + '/' + item.goal_id : url, { method: item ? 'PUT' : 'POST', body }),
    onSuccess: async (g) => {
      select(g.goal_id);
      edit(null);
      await client.invalidateQueries({ queryKey: queryKeys.progress.summaries });
      go(10);
    },
  });
  const failure = save.isError && (
    <p role="alert">{getUserFacingErrorMessage(save.error, 'Не удалось сохранить цель.')}</p>
  );
  if (page === 9)
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({
            item: editing,
            body: {
              ...Object.fromEntries(new FormData(e.currentTarget)),
              ...(editing ? { version: editing.version } : {}),
            },
          });
        }}
      >
        {editing ? (
          <p>Изменение цели · {metrics[editing.metric]}</p>
        ) : (
          <label>
            Показатель
            <select name="metric" value={metric} onChange={(e) => set(e.target.value)}>
              {Object.entries(metrics).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Название
          <input name="title" required maxLength={100} defaultValue={editing?.title} />
        </label>
        {!editing && strength && (
          <>
            <label>
              Упражнение
              <select name="exercise_id" required>
                <option value="">Выберите упражнение</option>
                {catalog.data?.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.title}
                  </option>
                ))}
              </select>
            </label>
            {catalog.isError && (
              <button type="button" onClick={() => void catalog.refetch()}>
                Загрузить упражнения
              </button>
            )}
            <label>
              {metric === 'working_kg' ? 'Число повторений' : 'Вес, кг'}
              <input
                name="condition_value"
                required
                type="number"
                step={metric === 'working_kg' ? 1 : 0.01}
                min={0}
              />
            </label>
          </>
        )}
        <div className={s.pair}>
          {!editing && (
            <label>
              Сейчас
              <input
                key={metric}
                name="baseline"
                type="number"
                step="0.01"
                min={0}
                required
                readOnly={total}
                defaultValue={total ? 0 : undefined}
              />
            </label>
          )}
          <label>
            Цель
            <input
              name="target"
              required
              defaultValue={editing?.target}
              type="number"
              min="0.01"
              step="0.01"
            />
          </label>
        </div>
        {!editing && (
          <label>
            Начало
            <DateInput name="started_on" defaultValue={today} required />
          </label>
        )}
        <label>
          Срок
          <DateInput name="deadline" required defaultValue={editing?.deadline} />
        </label>
        {failure}
        <button className={s.cta} disabled={save.isPending}>
          Сохранить цель
        </button>
        {editing && (
          <button
            type="button"
            onClick={() => {
              edit(null);
              go(10);
            }}
          >
            Отменить
          </button>
        )}
      </form>
    );
  if (goals.isError || (page === 11 && versions.isError))
    return (
      <button onClick={() => void client.invalidateQueries({ queryKey: key })}>
        Повторить загрузку целей
      </button>
    );
  if (!goals.data) return <p role="status">Загружаем записи…</p>;
  if (!goals.data.length) return <p>Пока нет целей. Выберите показатель и срок.</p>;
  if (page === 11)
    return (
      <>
        <select aria-label="Цель" value={id} onChange={(e) => select(e.target.value)}>
          {goals.data.map(({ goal: g }) => (
            <option key={g.goal_id} value={g.goal_id}>
              {g.title}
            </option>
          ))}
        </select>
        {versions.data?.map((g) => (
          <div className={s.row} key={g.version}>
            <span>
              Версия {g.version} · {g.title}
              {g.archived ? ' · В архиве' : ''}
            </span>
            <b>
              {Number(g.target).toLocaleString('ru-RU')} · до {dayLabel(g.deadline)}
            </b>
          </div>
        ))}
      </>
    );
  return (
    <>
      {failure}
      {goals.data.map(({ goal: g, current, unit, percent, status: state, measured_on }) => (
        <section key={g.goal_id}>
          <h3>{g.title}</h3>
          <small>
            {metrics[g.metric]}
            {g.condition_value != null
              ? ' при ' + g.condition_value + (g.metric === 'working_kg' ? ' повт.' : ' кг')
              : ''}{' '}
            ·{' '}
            {Number(g.target) > Number(g.baseline)
              ? 'Рост'
              : Number(g.target) < Number(g.baseline)
                ? 'Снижение'
                : 'Поддержание'}{' '}
            · {status[state]} · до {dayLabel(g.deadline)}
          </small>
          <strong>
            {current == null ? '—' : Number(current).toLocaleString('ru-RU')} из{' '}
            {Number(g.target).toLocaleString('ru-RU')} {units[unit] ?? unit}
          </strong>
          {percent != null && (
            <>
              <progress
                aria-label={g.title}
                value={Math.min(100, Math.max(0, percent))}
                max={100}
              />
              <p>{percent.toLocaleString('ru-RU', { maximumFractionDigits: 2 })} % от пути</p>
            </>
          )}
          <p>
            Начало · {Number(g.baseline).toLocaleString('ru-RU')} на {dayLabel(g.started_on)}
            {measured_on ? ' · Данные на ' + dayLabel(measured_on) : ''}
          </p>
          <button
            onClick={() => {
              select(g.goal_id);
              go(11);
            }}
          >
            История цели
          </button>
          {!g.archived && (
            <>
              <button
                onClick={() => {
                  edit(g);
                  go(9);
                }}
              >
                Изменить
              </button>
              <button
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({
                    item: g,
                    body: {
                      title: g.title,
                      target: g.target,
                      deadline: g.deadline,
                      version: g.version,
                      archived: true,
                    },
                  })
                }
              >
                В архив
              </button>
            </>
          )}
        </section>
      ))}
      <button
        className={s.cta}
        onClick={() => {
          edit(null);
          go(9);
        }}
      >
        Новая цель
      </button>
    </>
  );
}
