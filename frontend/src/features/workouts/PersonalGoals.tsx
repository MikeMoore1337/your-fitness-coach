import { DisclosureIcon } from '../../shared/ui/common';
import { HistoricalSet } from './HistoricalSet';
import { DateInput } from '../../shared/ui/PickerInput';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, getUserFacingErrorMessage } from '../../shared/api/client';
import type { ApiSchemas, Exercise } from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';
import s from './PersonalProgress.module.css';
const numberLabel = (value: string | number) => Number(value).toLocaleString('ru-RU');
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
  editing,
  selected,
  select,
  onEdit,
  onChange,
}: {
  page: number;
  go: (n: number) => void;
  today: string;
  editing: Goal | null;
  selected: string;
  select: (id: string) => void;
  onEdit: (goal: Goal) => void;
  onChange: () => void;
}) {
  const client = useQueryClient();
  const [metric, set] = useState('weight_kg');
  const [exercise, setExercise] = useState('');
  const [condition, setCondition] = useState('');
  const [started, setStarted] = useState(today);
  const [baseline, setBaseline] = useState('');
  const [baselineId, setBaselineId] = useState<number>();
  function resetBaseline() {
    setBaseline('');
    setBaselineId(undefined);
  }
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
  const suggestion = useQuery({
    queryKey: [...key, 'baseline', metric, exercise, condition, started],
    queryFn: ({ signal }) =>
      api<ApiSchemas['StrengthResult'] | null>(
        url +
          '/strength-baseline?' +
          new URLSearchParams({
            metric,
            exercise_id: exercise,
            condition_value: condition,
            started_on: started,
          }),
        { signal },
      ),
    enabled: page === 9 && !editing && strength && !!exercise && !!condition && !!started,
    retry: false,
  });
  const initial = suggestion.data;
  const save = useMutation({
    mutationFn: ({ item, body }: { item: Goal | null; body: unknown }) =>
      api<Goal>(item ? url + '/' + item.goal_id : url, { method: item ? 'PUT' : 'POST', body }),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.progress.summaries }),
  });
  const failure = save.isError && (
    <p role="alert">{getUserFacingErrorMessage(save.error, 'Не удалось сохранить цель.')}</p>
  );
  if (page === 9)
    return (
      <form
        onChange={onChange}
        onSubmit={(e) => {
          e.preventDefault();
          if (save.isPending) return;
          save.mutate(
            {
              item: editing,
              body: {
                ...Object.fromEntries(new FormData(e.currentTarget)),
                ...(editing
                  ? { version: editing.version }
                  : strength && baselineId
                    ? { baseline_set_id: baselineId }
                    : {}),
              },
            },
            {
              onSuccess: (saved) => {
                select(saved.goal_id);
                go(10);
              },
            },
          );
        }}
      >
        {editing ? (
          <p>{metrics[editing.metric]}</p>
        ) : (
          <label>
            Показатель
            <select
              name="metric"
              value={metric}
              onChange={(e) => {
                set(e.target.value);
                setExercise('');
                setCondition('');
                resetBaseline();
              }}
            >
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
              <select
                name="exercise_id"
                required
                value={exercise}
                onChange={(e) => {
                  setExercise(e.target.value);
                  resetBaseline();
                }}
              >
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
                value={condition}
                onChange={(e) => {
                  setCondition(e.target.value);
                  resetBaseline();
                }}
                required
                type="number"
                step={metric === 'working_kg' ? 1 : 0.01}
                min={metric === 'working_kg' ? 1 : 0}
              />
            </label>
            {initial ? (
              <p>
                {dayLabel(initial.day)} · {initial.workout_title} · подход {initial.set_number}
                <button
                  type="button"
                  onClick={() => {
                    setBaseline(String(initial.value));
                    setBaselineId(initial.set_id);
                    onChange();
                  }}
                >
                  Взять из истории · {numberLabel(initial.value)}{' '}
                  {metric === 'working_kg' ? 'кг' : 'повт.'}
                </button>
              </p>
            ) : suggestion.isError ? (
              <p role="alert">Не удалось проверить историю. Введите значение вручную.</p>
            ) : initial === null ? (
              <p>К дате начала цели подходящих записей нет. Введите значение вручную.</p>
            ) : null}
            {baselineId && (
              <small>Начальное значение взято из истории. Его можно изменить вручную.</small>
            )}
          </>
        )}
        <div className={s.pair}>
          {!editing && (
            <label>
              {strength ? (metric === 'working_kg' ? 'Начало, кг' : 'Начало, повт.') : 'Сейчас'}
              <input
                key={metric}
                name="baseline"
                type="number"
                step="0.01"
                min={0}
                required
                readOnly={total}
                value={total ? '0' : baseline}
                onChange={(e) => {
                  setBaseline(e.target.value);
                  setBaselineId(undefined);
                }}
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
            <DateInput
              name="started_on"
              value={started}
              max={today}
              required
              onChange={(e) => {
                setStarted(e.target.value);
                if (baselineId) resetBaseline();
              }}
            />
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
          <button type="button" disabled={save.isPending} onClick={() => go(10)}>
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
      {goals.data.map(
        ({
          goal: g,
          current,
          unit,
          percent,
          status: state,
          measured_on,
          exercise_title,
          credited_set,
        }) => (
          <section key={g.goal_id}>
            <h3>{g.title}</h3>
            {g.metric === 'working_kg' || g.metric === 'reps' ? (
              <>
                <p>
                  {credited_set?.exercise_title || exercise_title || 'Упражнение недоступно'} ·{' '}
                  {status[state]}
                </p>
                <small>
                  {g.metric === 'working_kg' ? 'Лучший рабочий вес' : 'Больше всего повторений'}
                  {g.condition_value != null &&
                    (g.metric === 'working_kg'
                      ? ' · ровно ' + numberLabel(g.condition_value) + ' повт.'
                      : ' · вес ровно ' + numberLabel(g.condition_value) + ' кг')}
                  <br />
                  {dayLabel(g.started_on)} – {dayLabel(g.deadline)}
                </small>
              </>
            ) : (
              <small>
                {metrics[g.metric]} ·{' '}
                {Number(g.target) > Number(g.baseline)
                  ? 'Рост'
                  : Number(g.target) < Number(g.baseline)
                    ? 'Снижение'
                    : 'Поддержание'}{' '}
                · {status[state]} · до {dayLabel(g.deadline)}
              </small>
            )}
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
              Начало · {numberLabel(g.baseline)} {units[unit]} на {dayLabel(g.started_on)}
              {g.exercise_id != null
                ? g.baseline_set_id
                  ? ' · из истории'
                  : ' · указано при создании'
                : measured_on
                  ? ' · Данные на ' + dayLabel(measured_on)
                  : ''}
            </p>
            {g.exercise_id != null && (
              <>
                {credited_set ? (
                  <HistoricalSet
                    setId={credited_set.set_id}
                    label={
                      'В зачёте · ' +
                      dayLabel(credited_set.day) +
                      ' · подход ' +
                      credited_set.set_number
                    }
                  />
                ) : (
                  <p>
                    {current == null
                      ? 'За эти даты нет подхода по условию цели.'
                      : 'Источник результата недоступен.'}
                  </p>
                )}
                {g.baseline_set_id && (
                  <HistoricalSet setId={g.baseline_set_id} label="Начальный подход" />
                )}
                <details className={s.rule}>
                  <summary className="yfc-disclosure-summary">
                    Как считается результат
                    <DisclosureIcon />
                  </summary>
                  <p>
                    Учитываем рабочие подходы на обе стороны одновременно в завершённых тренировках
                    за указанные даты. Разминка и подходы по сторонам не входят в зачёт.
                  </p>
                  {g.condition_value != null && (
                    <p>
                      {g.metric === 'working_kg'
                        ? 'Вес сравниваем только при точном числе повторений. При другом числе повторений подход не засчитывается.'
                        : 'Сравниваем число повторений только с весом ' +
                          numberLabel(g.condition_value) +
                          ' кг.'}{' '}
                      Цель достигнута, когда лучший результат не ниже цели.
                    </p>
                  )}
                </details>
              </>
            )}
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
                <button onClick={() => onEdit(g)}>Изменить</button>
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
        ),
      )}
      <button className={s.cta} onClick={() => go(9)}>
        Новая цель
      </button>
    </>
  );
}
