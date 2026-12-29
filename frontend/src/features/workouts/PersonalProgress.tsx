import { DateInput } from '../../shared/ui/PickerInput';
import { useState, useRef, useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppLink } from '../../shared/navigation/router';
import { progressViewPath } from './progressPeriods';
import { sampleCoverage } from './progressFormat';
import { api } from '../../shared/api/client';
import type { ApiSchemas } from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';
import { dateInputValue, detectedTimeZone } from '../../shared/dateTime';
import { SegmentedControl } from '../../shared/ui/common';
import { PersonalGoals } from './PersonalGoals';
import { ProgressPhotos } from './ProgressPhotos';
import s from './PersonalProgress.module.css';

const names =
  'Обзор|Итог недели|Подробный отчёт|Периоды|Вес и замеры|Тренировки|Питание|События|Что изменилось|Новая цель|Мои цели|История цели|Добавить фото|Мои фото|Сравнить фото|Доступ тренера|Удаление и отзыв'.split(
    '|',
  );
const links = [
  [1, 2, 4, 8],
  [2, 4, 5, 6],
  [1, 7, 8],
  [4, 5, 6],
  [3, 5, 6, 7],
  [3, 4, 6, 7],
  [3, 4, 5, 7],
  [8, 3],
  [7, 4, 5],
  [10, 11],
  [9, 11],
  [10, 9],
  [13, 15],
  [12, 14, 15, 16],
  [13, 15],
  [13, 16],
  [13, 15],
];
const tabs = [0, 3, 7, 10, 13].map((n, i) => ({
  value: String(n),
  label: ['Обзор', 'Сравнить', 'События', 'Цели', 'Фото'][i] ?? '',
}));
const base = '/api/v1/workouts/progress/';
type Comparison = ApiSchemas['ProgressComparison'];
const fmt = (n: number | null | undefined, maximumFractionDigits = 2) =>
  n == null ? '—' : n.toLocaleString('ru-RU', { maximumFractionDigits });
const date = (v: string) => v.split('-').reverse().join('.');
const labels: Record<string, string> = {
  weight_kg: 'Средний вес',
  waist_cm: 'Талия',
  chest_cm: 'Грудь',
  thigh_cm: 'Бедро',
  hips_cm: 'Бёдра',
  biceps_cm: 'Бицепс',
  calories: 'Калории',
  protein_g: 'Белок',
  fat_g: 'Жиры',
  carbs_g: 'Углеводы',
  volume_kg: 'Объём',
  volume_kg_workout: 'За тренировку',
  volume_kg_week: 'За 7 дней',
  cardio_minutes: 'Кардио',
  new_personal_records: 'Рекорды',
  completed_workouts: 'Завершено тренировок',
  planned_workouts: 'По плану',
};
function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={s.row}>
      <span>{title}</span>
      <b>{children}</b>
    </div>
  );
}
function useProgress<T>(path: string, enabled = true) {
  return useQuery({
    queryKey: [...queryKeys.progress.summaries, 'personal', path],
    queryFn: () => api<T>(base + path),
    enabled,
    retry: false,
  });
}
function Retry({ reload }: { reload: () => unknown }) {
  return (
    <p role="alert">
      Не удалось загрузить данные. <button onClick={() => void reload()}>Повторить</button>
    </p>
  );
}
function Weight({ range }: { range: Comparison['current'] }) {
  const q = useProgress<ApiSchemas['ProgressReportResponse']>(
    'report?period=custom&date_from=' + range.start + '&date_to=' + range.end,
  );
  const [point, setPoint] = useState('');
  if (q.isError) return <Retry reload={q.refetch} />;
  if (!q.data) return <p role="status">Загружаем записи…</p>;
  const points = q.data.body.trends.find((t) => t.metric === 'weight_kg')?.points ?? [];
  if (!points.length) return <p>За период Б нет замеров веса.</p>;
  const values = new Map(points.map((p) => [p.measured_on, Number(p.value)]));
  const min = Math.max(0, Math.floor(Math.min(...values.values())) - 1);
  const max = Math.max(...values.values());
  return (
    <>
      <small>Вес по дням, кг · период Б</small>
      <div className={s.bars}>
        {Array.from({ length: range.days }, (_, i) => {
          const d = new Date(Date.parse(range.start) + 86400000 * i).toISOString().slice(0, 10);
          const v = values.get(d);
          const text = date(d) + ' · ' + (v == null ? 'нет замера' : fmt(v) + ' кг');
          return (
            <button key={d} title={text} aria-label={text} onClick={() => setPoint(text)}>
              {v == null ? '—' : <i style={{ height: (100 * (v - min)) / (max - min) }} />}
              {d.slice(-2)}
            </button>
          );
        })}
      </div>
      <p aria-live="polite">
        {point || 'Выберите день.'} Шкала от {fmt(min)} кг. Есть {values.size} замеров из{' '}
        {range.days}.
      </p>
    </>
  );
}
const sources = {
  program: 'Программа',
  nutrition: 'Питание',
  adaptation: 'Замена нагрузки',
  goal: 'Цель',
};
const kinds: Record<string, string> = {
  created: 'Создание',
  archived: 'В архиве',
  updated: 'Обновление',
  replaced: 'Замена',
  reduced: 'Подходы',
  removed: 'Удаление',
  calories: 'Калорийность',
  ...labels,
};
function Events({
  range,
  params,
  insights,
}: {
  range: Comparison['current'];
  params: string;
  insights: boolean;
}) {
  const [source, set] = useState('');
  const events = useProgress<ApiSchemas['ProgressEvent'][]>(
    'events?date_from=' +
      range.start +
      '&date_to=' +
      range.end +
      (source ? '&source=' + source : ''),
    !insights,
  );
  const tips = useProgress<ApiSchemas['Insight'][]>('insights' + params, insights);
  const q = insights ? tips : events;
  return (
    <>
      {!insights && (
        <select aria-label="Источник" value={source} onChange={(e) => set(e.target.value)}>
          <option value="">Все события</option>
          {Object.entries(sources).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      )}
      {q.isError ? (
        <Retry reload={() => q.refetch()} />
      ) : !q.data ? (
        <p role="status">Загружаем записи…</p>
      ) : !q.data.length ? (
        <p>
          {insights ? 'Недостаточно данных для объяснения динамики.' : 'За эти дни событий нет.'}
        </p>
      ) : insights ? (
        tips.data?.map((t) => (
          <section key={t.metric}>
            <b>{labels[t.metric]}</b>
            <p>{t.text}</p>
            {t.limitations.map((l) => (
              <p key={l}>{l}</p>
            ))}
            {t.events.map((e) => (
              <small key={e.day + e.object_id + e.kind}>
                {date(e.day)} · {kinds[e.kind] ?? 'Изменение программы'}{' '}
              </small>
            ))}
          </section>
        ))
      ) : (
        events.data?.map((e, i) => (
          <Row key={i} title={date(e.day) + ' · ' + sources[e.source]}>
            {kinds[e.kind] ?? 'Версия программы'} {e.before != null ? String(e.before) + ' → ' : ''}
            {e.after}
          </Row>
        ))
      )}
    </>
  );
}
export function periodPreset(today: string, preset: string) {
  const end = Date.parse(today);
  const shift = (day: number, n: number) => new Date(day + n * 86400000).toISOString().slice(0, 10);
  if (preset === 'month') {
    const month = Date.parse(today.slice(0, 7) + '-01');
    const last = shift(month, -1);
    return [last.slice(0, 7) + '-01', last, shift(month, 0), today];
  }
  const n = preset === 'week' ? new Date(end).getUTCDay() || 7 : Number(preset);
  const lag = preset === 'week' ? 7 : n;
  return [shift(end, 1 - n - lag), shift(end, -lag), shift(end, 1 - n), today];
}
function Summary({
  today,
  page,
  data,
  go,
  params,
  choose,
}: {
  today: string;
  page: number;
  data: Comparison;
  go: (n: number) => void;
  params: string;
  choose: (dates: string) => void;
}) {
  const { previous: a, current: b, metrics: m } = data;
  const [draft, setDraft] = useState([a.start, a.end, b.start, b.end]);
  const [error, setError] = useState('');
  const cta = (n: number, text = names[n]) => (
    <button className={s.cta} onClick={() => go(n)}>
      {text}
    </button>
  );
  if (page === 3)
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if ((draft[0] ?? '') > (draft[1] ?? '') || (draft[2] ?? '') > (draft[3] ?? ''))
            return setError('Проверьте начало и конец каждого периода.');
          choose(
            '?' +
              new URLSearchParams({
                previous_from: draft[0] ?? '',
                previous_to: draft[1] ?? '',
                current_from: draft[2] ?? '',
                current_to: draft[3] ?? '',
              }).toString(),
          );
        }}
      >
        <p>Выберите две пары дат включительно.</p>
        <label>
          Быстрый выбор
          <select
            value=""
            onChange={(e) => {
              setDraft(periodPreset(today, e.target.value));
              setError('');
            }}
          >
            <option value="" disabled>
              Периоды
            </option>
            <option value="week">Эта неделя и те же дни прошлой</option>
            <option value="month">Этот месяц и предыдущий</option>
            {[7, 30, 90].map((n) => (
              <option key={n} value={n}>
                Последние {n} дней и предыдущие {n}
              </option>
            ))}
          </select>
        </label>
        {[0, 2].map((n) => (
          <div key={n}>
            <b>Период {n ? 'Б' : 'А'}</b>
            <div className={s.pair}>
              {[n, n + 1].map((i) => (
                <label key={i}>
                  {i % 2 ? 'По' : 'С'}
                  <DateInput
                    required
                    value={draft[i]}
                    onChange={(e) => setDraft(draft.map((d, j) => (j === i ? e.target.value : d)))}
                  />
                </label>
              ))}
            </div>
          </div>
        ))}
        {error && <p role="alert">{error}</p>}
        <button className={s.cta}>Сравнить</button>
      </form>
    );
  const rows = (...keys: string[]) =>
    keys.map((k) => {
      const v = m[k];
      const body = k === 'weight_kg' || k.endsWith('_cm');
      const average = body || k === 'calories' || k.endsWith('_g');
      const precision = k.endsWith('_g') ? 3 : 2;
      const samples = (range: Comparison['current']) =>
        sampleCoverage(
          body ? (range.measurement_days[k] ?? 0) : range.nutrition_samples[k],
          range.days,
        );
      const unit =
        k.endsWith('kg') || k.startsWith('volume')
          ? ' кг'
          : k.endsWith('_cm')
            ? ' см'
            : k.endsWith('_g')
              ? ' г'
              : k === 'calories'
                ? ' ккал'
                : k === 'cardio_minutes'
                  ? ' мин'
                  : '';
      return (
        <Row key={k} title={labels[k] ?? 'Замер'}>
          {fmt(v?.previous, precision)}
          {average && v?.previous != null && v.current == null && unit} →{' '}
          {fmt(v?.current, precision)}
          {(!average || v?.current != null) && unit}
          {page > 0 && v?.delta != null && (
            <small>
              {' '}
              · {v.delta > 0 ? '+' : ''}
              {fmt(v.delta, precision)}
              {unit}
              {v.percent != null ? ' (' + fmt(v.percent) + ' %)' : ''}
            </small>
          )}
          {average && (
            <small className={s.samples}>
              В среднем · А — {samples(a)} · Б — {samples(b)}
            </small>
          )}
        </Row>
      );
    });
  const coverage = (
    <p>
      Подтверждённые дни питания · А — {a.nutrition_days}, Б — {b.nutrition_days}. Пропуски не
      считаем нулями.
    </p>
  );
  const action = data.next_action;
  const exercises = new Map(
    [...a.exercises, ...b.exercises].map((e) => [e.exercise_id, e.exercise_title]),
  );
  const facts = (r: typeof a, id: number) => r.exercises.find((e) => e.exercise_id === id);
  const frequency = (r: typeof a, n?: number | null) => (n == null ? '—' : fmt((n * 7) / r.days));
  return (
    <>
      <small>
        А · {date(a.start)} – {date(a.end)} · Б · {date(b.start)} – {date(b.end)}
      </small>
      {data.overlaps && <p>Периоды пересекаются. Общие дни учтены в обоих.</p>}
      {a.days !== b.days && <p>Периоды разной длины. Сравните средние значения.</p>}
      {page === 0 && (
        <>
          <strong>
            {m.completed_workouts?.current == null
              ? 'Нет тренировок'
              : fmt(m.completed_workouts?.current) + ' из ' + fmt(m.planned_workouts?.current)}
          </strong>
          <p>
            {m.completed_workouts?.current != null && 'Завершено тренировок за неделю. '}
            {m.completed_workouts?.previous == null
              ? 'За те же дни прошлой недели нет данных о тренировках.'
              : 'За те же дни прошлой недели завершено тренировок — ' +
                fmt(m.completed_workouts.previous) +
                '.'}
          </p>
          {rows('weight_kg', 'waist_cm')}
          {cta(1)}
        </>
      )}
      {(page === 1 || page === 2) && (
        <>
          {rows(
            'weight_kg',
            ...(page === 2 ? ['waist_cm'] : []),
            'planned_workouts',
            'completed_workouts',
            'volume_kg',
            ...(page === 2 ? ['cardio_minutes', 'new_personal_records'] : []),
            'calories',
            ...(page === 2 ? ['protein_g', 'fat_g', 'carbs_g'] : []),
          )}
          {coverage}
          {action && (
            <p>
              Следующий шаг ·{' '}
              <AppLink
                to={
                  {
                    today: '/app?section=today',
                    nutrition: '/app?section=nutrition',
                    body: progressViewPath(window.location.search, 'body'),
                    weekly_review: progressViewPath(window.location.search, 'wellbeing'),
                    progress: '/app?section=progress',
                  }[action.target]
                }
              >
                {
                  {
                    workout: 'Сверьтесь с планом тренировки',
                    nutrition: 'Запишите питание',
                    measurement: 'Добавьте замер',
                    weekly_review: 'Подведите итоги недели',
                    none: '',
                  }[action.kind]
                }
              </AppLink>
            </p>
          )}
          <AppLink to={progressViewPath(window.location.search, 'body')}>Дневник замеров</AppLink>
          {page === 1 ? cta(2, 'Посмотреть подробности') : cta(7, 'События недели')}
        </>
      )}
      {page === 4 && (
        <>
          {rows('weight_kg')}
          {m.weight_kg?.delta != null && (
            <strong>
              {m.weight_kg.delta > 0 ? '+' : ''}
              {fmt(m.weight_kg.delta)} кг
            </strong>
          )}
          <Weight range={b} />
          {rows('waist_cm', ...Object.keys(m).filter((k) => k.endsWith('_cm') && k !== 'waist_cm'))}
          {cta(7, 'События за период')}
        </>
      )}
      {page === 5 && (
        <>
          {rows(
            'planned_workouts',
            'completed_workouts',
            'volume_kg',
            'volume_kg_workout',
            'volume_kg_week',
            'cardio_minutes',
            'new_personal_records',
          )}
          <Row title="Тренировок за 7 дней">
            {frequency(a, m.completed_workouts?.previous)} →{' '}
            {frequency(b, m.completed_workouts?.current)}
          </Row>
          {Array.from(exercises, ([id, title]) => (
            <Row key={id} title={title + ' · максимальный вес'}>
              {fmt(facts(a, id)?.max_external_load_kg)} → {fmt(facts(b, id)?.max_external_load_kg)}{' '}
              кг
              <small>
                {' '}
                · Всего повторений {fmt(facts(a, id)?.reps_total)} → {fmt(facts(b, id)?.reps_total)}{' '}
                · Подходов {fmt(facts(a, id)?.completed_set_count)} →{' '}
                {fmt(facts(b, id)?.completed_set_count)}
              </small>
            </Row>
          ))}
          <p>
            Максимальный вес может относиться к разному числу повторений. После замены упражнения
            учитываются отдельно. Подходов с весом — {a.volume_sets} и {b.volume_sets}.
          </p>
        </>
      )}
      {page === 6 && (
        <>
          {rows('calories', 'protein_g', 'fat_g', 'carbs_g')}
          {coverage}
          <p>
            Дней с выполненной целью по белку — {a.target_met_days.protein_g} из{' '}
            {a.evaluated_days.protein_g} и {b.target_met_days.protein_g} из{' '}
            {b.evaluated_days.protein_g}. Дней в пределах цели по калориям —{' '}
            {a.target_met_days.calories} из {a.evaluated_days.calories} и{' '}
            {b.target_met_days.calories} из {b.evaluated_days.calories}.
          </p>
          {cta(7, 'Изменения калорийности')}
        </>
      )}
      {page >= 7 && (
        <>
          <Events range={b} params={params} insights={page === 8} />
          {page === 7 ? cta(8, 'Посмотреть динамику') : cta(5, 'Сверить тренировки')}
        </>
      )}
    </>
  );
}
export function PersonalProgress({
  timeZone,
  details,
}: {
  timeZone?: string | null;
  details: () => void;
}) {
  const [page, set] = useState(0);
  const [params, change] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const group = page < 3 ? 0 : page < 7 ? 3 : page < 9 ? 7 : page < 12 ? 10 : 13;
  const q = useProgress<Comparison>('comparison' + params, page < 9);
  const today = dateInputValue(new Date(), timeZone || detectedTimeZone());
  function go(n: number) {
    if (n < 3) change('');
    set(n);
  }
  useEffect(() => {
    if (page) heading.current?.focus();
  }, [page]);
  return (
    <section className={s.progress}>
      <div className={s.tabs}>
        <SegmentedControl
          ariaLabel="Личный прогресс"
          options={tabs}
          value={String(group)}
          onChange={(v) => go(Number(v))}
        />
      </div>
      <div className={s.layout}>
        <article>
          <em>Личный прогресс</em>
          <h2 tabIndex={-1} ref={heading}>
            {page ? names[page] : 'Неделя в цифрах'}
          </h2>
          {page >= 12 ? (
            <ProgressPhotos page={page} go={go} today={today} />
          ) : page >= 9 ? (
            <PersonalGoals page={page} go={go} today={today} />
          ) : q.isError ? (
            <>
              <Retry reload={q.refetch} />
              {params && (
                <button
                  onClick={() => {
                    change('');
                    go(3);
                  }}
                >
                  Изменить даты
                </button>
              )}
            </>
          ) : q.data ? (
            <Summary
              today={today}
              key={page}
              page={page}
              params={params}
              data={q.data}
              go={go}
              choose={(v) => {
                change(v);
                go(4);
              }}
            />
          ) : (
            <p role="status">Загружаем записи…</p>
          )}
        </article>
        <aside>
          <em>Перейти</em>
          {links[page]?.map((n) => (
            <button key={n} onClick={() => go(n)}>
              {names[n]}
            </button>
          ))}
          <button onClick={details}>Все показатели</button>
        </aside>
      </div>
    </section>
  );
}
