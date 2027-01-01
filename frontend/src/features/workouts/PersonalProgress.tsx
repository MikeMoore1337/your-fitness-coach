import { WeeklyWork } from './WeeklyWork';
import {
  comparisonContext,
  comparisonPath,
  personalLocation,
} from '../../shared/navigation/comparisonRoute';
import { comparisonQuery, datesFor, PeriodForm, WeightPeriods } from './ComparisonPeriods';
import { WeightTimeline } from './WeightTimeline';
export { periodPreset } from './ComparisonPeriods';
import { useState, useRef, useEffect, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppLink, useNavigation } from '../../shared/navigation/router';
import { progressPath, progressViewPath, weeklyNutritionPath } from './progressPeriods';
import { sampleCoverage } from './progressFormat';
import { api } from '../../shared/api/client';
import type { ApiSchemas } from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';
import { dateInputValue, detectedTimeZone } from '../../shared/dateTime';
import { SegmentedControl } from '../../shared/ui/common';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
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
const sources = {
  program: 'Программа',
  nutrition: 'Питание',
  adaptation: 'Замена нагрузки',
  goal: 'Цель',
};
const kinds: Record<string, string> = {
  ...labels,
  created: 'Цель создана',
  archived: 'Цель в архиве',
  updated: 'Цель изменена',
  replaced: 'Замена упражнения',
  reduced: 'Меньше подходов',
  removed: 'Упражнение убрано',
  calories: 'Калорийность',
  assigned: 'Программа назначена',
  program_archived: 'Программа в архиве',
  plan_updated: 'План изменён',
  block_created: 'Блок добавлен',
  block_updated: 'Блок изменён',
  block_status_changed: 'Статус блока изменён',
  program_lifecycle: 'Статус программы изменён',
  program_restarted: 'Программа начата заново',
};
const eventUnits: Record<string, string> = {
  kg: 'кг',
  g: 'г',
  kcal: 'ккал',
  cm: 'см',
  reps: 'повт.',
  sets: 'подх.',
  min: 'мин',
  weeks: 'нед.',
  sessions: 'трен.',
};
function EventDetail({ event: e }: { event: ApiSchemas['ProgressEvent'] }) {
  const unit = e.unit ? eventUnits[e.unit] : undefined;
  const value = (v: string | number) =>
    unit && Number.isFinite(Number(v)) ? fmt(Number(v), 3) + ' ' + unit : String(v);
  // Older program and goal events used the revision number as "after".
  const changes =
    e.source === 'program' || (e.source === 'goal' && !unit)
      ? []
      : [e.before, e.after].filter((v): v is number | string => v != null).map(value);
  return (
    <>
      {kinds[e.kind] ?? (e.source === 'program' ? 'Программа изменена' : 'Изменение')}
      {e.title && (
        <small className={s.samples}>
          {e.previous_title && e.previous_title + ' → '}
          {e.title}
        </small>
      )}
      {changes.length > 0 && <small className={s.samples}>{changes.join(' → ')}</small>}
    </>
  );
}
function Events({
  range,
  params,
  insights,
}: {
  range: Comparison['current'];
  params: string;
  insights: boolean;
}) {
  const { search, navigate } = useNavigation();
  const source = comparisonContext(search).get('event_source') ?? '';
  function setSource(next: string) {
    const query = new URLSearchParams(search);
    if (next) query.set('event_source', next);
    else query.delete('event_source');
    navigate('/app?' + query.toString(), false, undefined, { preserveScroll: true });
  }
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
        <select aria-label="Источник" value={source} onChange={(e) => setSource(e.target.value)}>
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
          {insights
            ? 'Недостаточно данных для объяснения динамики.'
            : source
              ? 'За период Б таких событий нет. Выберите другой источник или измените даты.'
              : 'За период Б событий нет. Попробуйте выбрать другие даты.'}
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
          <Row
            key={i}
            title={
              date(e.day) +
              ' · ' +
              sources[e.source] +
              (e.version != null ? ' · версия ' + e.version : '')
            }
          >
            <EventDetail event={e} />
          </Row>
        ))
      )}
    </>
  );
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
  go: (n: number, eventSource?: string) => void;
  params: string;
  choose: (dates: string) => void;
}) {
  const { previous: a, current: b, metrics: m } = data;
  const cta = (n: number, text = names[n], eventSource?: string) => (
    <button className={s.cta} onClick={() => go(n, eventSource)}>
      {text}
    </button>
  );
  if (page === 3) return <PeriodForm data={data} today={today} choose={choose} />;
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
  if (page === 4)
    return (
      <>
        {rows('waist_cm', ...Object.keys(m).filter((k) => k.endsWith('_cm') && k !== 'waist_cm'))}
        {cta(7, 'События за период')}
      </>
    );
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
        А · {date(a.start)} – {date(a.end)}
        {page === 0 && data.weekly_work ? <br /> : ' · '}Б · {date(b.start)} – {date(b.end)}
      </small>
      {data.overlaps && <p>Периоды пересекаются. Общие дни учтены в обоих.</p>}
      {a.days !== b.days && <p>Периоды разной длины. Сравните средние значения.</p>}
      {page === 0 && (
        <>
          {data.weekly_work ? (
            <WeeklyWork work={data.weekly_work} />
          ) : (
            <strong>
              {m.completed_workouts?.current == null
                ? 'Нет тренировок'
                : fmt(m.completed_workouts?.current) + ' из ' + fmt(m.planned_workouts?.current)}
            </strong>
          )}
          <p>
            {!data.weekly_work &&
              m.completed_workouts?.current != null &&
              'Завершено тренировок за неделю. '}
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
                    nutrition: weeklyNutritionPath(action.diary_date),
                    body: progressViewPath(window.location.search, 'body'),
                    weekly_review: progressViewPath(window.location.search, 'wellbeing'),
                    progress: '/app?section=progress',
                  }[action.target]
                }
              >
                {
                  {
                    workout: 'Сверьтесь с планом тренировки',
                    nutrition: action.diary_date ? 'Запишите питание' : 'Выберите день',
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
          {cta(7, 'Изменения калорийности', 'nutrition')}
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
  details: (path: string) => void;
}) {
  const { search, navigate } = useNavigation();
  const location = personalLocation(search);
  const [destination, set] = useState<number | ApiSchemas['GoalRecord']>(location.page);
  const initialDates = new URLSearchParams(location.query);
  const point = useRef(location.point);
  const position = useRef(location.position);
  const page = typeof destination === 'number' ? destination : 9;
  const editing = typeof destination === 'number' ? null : destination;
  const [selectedGoal, selectGoal] = useState('');
  const [goalDirty, setGoalDirty] = useState(false);
  const { confirm } = useFeedback();
  useEffect(() => {
    if (!goalDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [goalDirty]);
  const params = location.query;
  const eventSource = comparisonContext(search).get('event_source') ?? '';
  function change(query: string) {
    point.current = null;
    set(4);
    navigate(comparisonPath(4, query, null, undefined, eventSource), false, undefined, {
      preserveScroll: true,
    });
  }
  useEffect(() => {
    const restore = () => {
      const entry = personalLocation(window.location.search);
      point.current = entry.point;
      position.current = entry.position;
      set(entry.page);
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, []);
  const heading = useRef<HTMLHeadingElement>(null);
  const group = page < 3 ? 0 : page < 7 ? 3 : page < 9 ? 7 : page < 12 ? 10 : 13;
  const q = useProgress<Comparison>('comparison' + params, page < 9);
  const [listHost, setListHost] = useState<HTMLDivElement | null>(null);
  const range = page === 4 ? q.data?.current : undefined;
  const report = useProgress<ApiSchemas['ProgressReportResponse']>(
    range ? 'report?period=custom&date_from=' + range.start + '&date_to=' + range.end : 'report',
    Boolean(range),
  );
  const today = dateInputValue(new Date(), timeZone || detectedTimeZone());
  const reportReady = Boolean(report.data || report.isError);
  useEffect(() => {
    if (!q.data || !position.current || (page === 4 && !reportReady)) return;
    const frame = requestAnimationFrame(() => {
      window.scrollTo({ top: position.current, behavior: 'instant' });
      position.current = 0;
    });
    return () => cancelAnimationFrame(frame);
  }, [q.data, page, reportReady]);
  function go(n: number, source = eventSource) {
    if (n < 9 || location.page) {
      navigate(
        comparisonPath(n, n < 3 ? '' : params, point.current, undefined, source),
        false,
        undefined,
        {
          preserveScroll: true,
        },
      );
    }
    if (n < 9 || n > 11) selectGoal('');
    setGoalDirty(false);
    set(n);
  }
  async function leavePage(next: () => void) {
    if (
      goalDirty &&
      !(await confirm({
        title: 'Выйти из формы?',
        message: 'Изменения цели не сохранятся.',
        confirmText: 'Выйти без сохранения',
      }))
    )
      return;
    setGoalDirty(false);
    next();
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
          onChange={(v) => void leavePage(() => go(Number(v)))}
        />
      </div>
      <div className={s.layout}>
        <article>
          <em>Личный прогресс</em>
          <h2 tabIndex={-1} ref={heading}>
            {editing ? 'Изменение цели' : page ? names[page] : 'Неделя в цифрах'}
          </h2>
          {page === 4 && (
            <>
              <WeightPeriods today={today} data={q.data} query={params} choose={change} />
              {!q.isError && (
                <WeightTimeline
                  today={today}
                  data={q.data}
                  host={listHost}
                  initialDay={location.point}
                  initialRange={
                    initialDates.get('current_from') + '/' + initialDates.get('current_to')
                  }
                  onSelect={(day) => {
                    point.current = day;
                    if (params)
                      navigate(
                        comparisonPath(page, params, day, undefined, eventSource),
                        true,
                        undefined,
                        {
                          preserveScroll: true,
                        },
                      );
                  }}
                  report={report.data}
                  failed={report.isError}
                  retry={() => void report.refetch()}
                />
              )}
            </>
          )}
          {page >= 12 ? (
            <ProgressPhotos page={page} go={go} today={today} />
          ) : page >= 9 ? (
            <PersonalGoals
              key={page === 9 ? 'form' : 'goals'}
              page={page}
              go={go}
              today={today}
              selected={selectedGoal}
              select={selectGoal}
              editing={editing}
              onEdit={set}
              onChange={() => setGoalDirty(true)}
            />
          ) : q.isError ? (
            <>
              <Retry reload={q.refetch} />
              {params && (
                <button
                  onClick={() => {
                    navigate(comparisonPath(3, ''), true);
                    set(3);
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
              choose={change}
            />
          ) : page === 4 ? null : (
            <p role="status">Загружаем записи…</p>
          )}
        </article>
        <div>
          <div ref={setListHost} />
          <aside>
            <em>Перейти</em>
            {links[page]?.map((n) => (
              <button key={n} onClick={() => void leavePage(() => go(n))}>
                {names[n]}
              </button>
            ))}
            <button
              disabled={page < 9 && !q.data}
              onClick={() =>
                void leavePage(() => {
                  const query = q.data && page >= 3 ? comparisonQuery(datesFor(q.data)) : params;
                  const from = comparisonPath(
                    page,
                    query,
                    point.current,
                    window.scrollY,
                    eventSource,
                  );
                  navigate(from, true, undefined, { preserveScroll: true });
                  const current = q.data?.current;
                  details(
                    progressPath(
                      from.slice(from.indexOf('?')),
                      current
                        ? { kind: 'custom', dateFrom: current.start, dateTo: current.end }
                        : { kind: 'preset', days: 30 },
                    ),
                  );
                })
              }
            >
              Все показатели
            </button>
          </aside>
        </div>
      </div>
    </section>
  );
}
