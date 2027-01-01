import { moveListFocus } from '../../shared/ui/listNavigation';
import { formatCalendarDate } from '../../shared/dateTime';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { ApiSchemas } from '../../shared/api/types';
import { Icon } from '../../shared/ui/Icon';
import { WeekStrip } from '../../shared/ui/WeekStrip';
import { formatNumber, plural } from './progressFormat';
import { fullDate, periodLabel, weightLabel, WeightPlot } from './WeightPlot';
import s from './WeightTimeline.module.css';

type Point = ApiSchemas['BodyMetricPoint'];
type Comparison = ApiSchemas['ProgressComparison'];

function Averages({ data }: { data: Comparison }) {
  const {
    previous,
    current,
    metrics: { weight_kg: weight },
  } = data;
  const count = (r: Comparison['current']) => r.measurement_days.weight_kg ?? 0;
  const side = (label: string, r: Comparison['current'], value: number | null | undefined) => (
    <div>
      <small>
        {label} · {periodLabel(r)}
      </small>
      <b>{value == null ? 'Нет замеров' : formatNumber(value, 2) + ' кг'}</b>
      <small>
        {count(r)} из {r.days} {plural(r.days, 'дня', 'дней', 'дней')}
      </small>
    </div>
  );
  if (!count(previous) && !count(current)) return null;
  return (
    <div className={s.averages}>
      <h3>Средний вес</h3>
      <div className={s.sides}>
        {side('А', previous, weight?.previous)}
        {side('Б', current, weight?.current)}
      </div>
      {weight?.delta != null && count(previous) > 1 && count(current) > 1 && (
        <p>
          Разница средних{' '}
          <b>
            {weight.delta > 0 ? '+' : ''}
            {formatNumber(weight.delta, 2)} кг
          </b>
          {weight.percent != null && ' (' + formatNumber(weight.percent, 2) + ' %)'}
        </p>
      )}
    </div>
  );
}

interface SelectionProps {
  points: Point[];
  selected: string;
  select: (date: string) => void;
}
function Records({
  points,
  selected,
  select,
  host,
  heading,
}: SelectionProps & { host: HTMLDivElement | null; heading: RefObject<HTMLDivElement | null> }) {
  const refocus = useRef(false);
  const trackFocus = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (document.activeElement === button) refocus.current = true;
    };
  }, []);
  const list = useRef<HTMLOListElement>(null);
  const [wide, setWide] = useState(
    () => window.matchMedia?.('(min-width: 800px)').matches ?? false,
  );
  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 800px)');
    if (!media) return;
    const sync = () => setWide(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  const tabDate = (points.find((p) => p.measured_on >= selected) ?? points.at(-1))?.measured_on;
  function reveal() {
    const el = list.current;
    const button = el?.querySelector('button[tabindex="0"]');
    if (!el || !el.clientHeight || !button) return;
    const bounds = el.getBoundingClientRect(),
      item = button.getBoundingClientRect();
    if (item.bottom > bounds.bottom - 4 || item.top < bounds.top + 4)
      el.scrollTop += item.top - bounds.top - bounds.height / 2 + item.height / 2;
  }
  useLayoutEffect(() => {
    if (refocus.current) {
      refocus.current = false;
      const target =
        list.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]') ?? heading.current;
      if (document.activeElement === document.body) target?.focus();
    }
    reveal();
  }, [tabDate, points.length, wide, host, heading]);
  if (!points.length) return null;
  const records = (
    <details className={s.records} open={wide} onToggle={reveal}>
      <summary className="yfc-disclosure-summary">
        Все замеры <span>{points.length}</span>
        <Icon name="chevron-down" size={20} />
      </summary>
      <ol aria-label="Замеры по дате" ref={list}>
        {points.map(({ measured_on: day, value }, i) => (
          <li key={day}>
            <button
              type="button"
              ref={trackFocus}
              aria-pressed={day === selected}
              data-yfc-choice="compact"
              tabIndex={day === tabDate ? 0 : -1}
              onClick={() => select(day)}
              onKeyDown={(event) => moveListFocus(event, list.current, i)}
            >
              <time dateTime={day}>
                {formatCalendarDate(day, { day: '2-digit', month: '2-digit', year: 'numeric' })}
              </time>
              <b>{weightLabel(value)}</b>
              <Icon name="check" size={20} />
            </button>
          </li>
        ))}
      </ol>
      <p>Клавиши со стрелками на графике меняют день, а в списке выбирают соседний замер.</p>
    </details>
  );
  return wide && host ? createPortal(records, host) : records;
}

interface TimelineProps {
  initialDay?: string | null;
  initialRange?: string;
  onSelect?: (day: string) => void;
  today: string;
  host: HTMLDivElement | null;
  data: Comparison | undefined;
  report: ApiSchemas['ProgressReportResponse'] | undefined;
  failed: boolean;
  retry: () => void;
}

export function WeightTimeline({
  initialDay,
  initialRange,
  onSelect,
  today,
  host,
  data,
  report,
  failed,
  retry,
}: TimelineProps) {
  const heading = useRef<HTMLDivElement>(null);
  const range = data?.current;
  const [choice, choose] = useState<{ day: string; gapIn?: string } | null>(() =>
    initialDay ? { day: initialDay, gapIn: initialRange } : null,
  );
  const trend = report?.body.trends.find(
    (t) => t.metric === 'weight_kg' && t.definition_id == null,
  );
  // Use the same calendar keys and one value per date as the comparison service.
  const values = new Map<string, number>();
  if (range)
    for (const { measured_on, value } of trend?.points ?? []) {
      if (measured_on >= range.start && measured_on <= range.end && Number.isFinite(value))
        values.set(measured_on, value);
    }
  const points = Array.from(values, ([measured_on, value]) => ({ measured_on, value })).sort(
    (a, b) => a.measured_on.localeCompare(b.measured_on),
  );
  const period = range && range.start + '/' + range.end;
  // A measurement survives a period change only if the new result still contains it.
  // A selected missing day belongs to the range in which the user chose it.
  const valid =
    choice && (values.has(choice.day) || (choice.gapIn != null && choice.gapIn === period));
  const selected = valid ? choice.day : (points.at(-1)?.measured_on ?? '');
  if (choice && range && report) {
    if (!valid) choose(null);
    else if (choice.gapIn && values.has(choice.day)) choose({ day: choice.day });
  }
  if (!data || !range) return <p role="status">Загружаем записи…</p>;
  const select = (day: string) => {
    onSelect?.(day);
    choose(values.has(day) ? { day } : { day, gapIn: period });
  };
  const value = values.get(selected);
  const previous = points.filter((p) => p.measured_on < selected).at(-1);
  const next = points.find((p) => p.measured_on > selected);
  const count = points.length;
  return (
    <div className={s.timeline}>
      <div className={s.range} ref={heading} tabIndex={-1}>
        <b>Период Б</b> · {periodLabel(range)}
      </div>
      {failed ? (
        <p role="alert">
          Не удалось загрузить замеры.{' '}
          <button type="button" onClick={retry}>
            Повторить
          </button>
        </p>
      ) : !report ? (
        <p role="status">Загружаем замеры…</p>
      ) : (
        <>
          {selected && (
            <div className={s.readout}>
              <div aria-live="polite" aria-atomic="true">
                {value == null ? (
                  <b className={s.missing}>Нет замера</b>
                ) : (
                  <b className={s.value}>
                    {formatNumber(value, 6)} <span>кг</span>
                  </b>
                )}
                <time dateTime={selected}>{fullDate(selected)}</time>
              </div>
              {count > 0 && (
                <div className={s.pager}>
                  <button
                    type="button"
                    aria-label="Предыдущий замер"
                    disabled={!previous}
                    onClick={() => previous && select(previous.measured_on)}
                  >
                    <Icon name="chevron-left" size={20} />
                  </button>
                  <button
                    type="button"
                    aria-label="Следующий замер"
                    disabled={!next}
                    onClick={() => next && select(next.measured_on)}
                  >
                    <Icon name="chevron-right" size={20} />
                  </button>
                </div>
              )}
            </div>
          )}
          <WeightPlot range={range} points={points} selected={selected} select={select} />
          {range.days === 7 && (
            <div className={s.week}>
              <WeekStrip
                mode="picker"
                inline
                title="Дни выбранной недели"
                ariaLabel="Дни выбранной недели"
                anchorDate={range.start}
                rangeStart={range.start}
                today={today}
                selectedDate={selected}
                onSelect={select}
                getDayMeta={(day) => {
                  const kg = values.get(day);
                  return {
                    status: { key: 'neutral', label: kg == null ? 'нет замера' : weightLabel(kg) },
                    marker: kg != null ? <i className={s.marker} /> : null,
                  };
                }}
              />
            </div>
          )}
          {count > 0 && (
            <>
              <p className={s.hint}>
                {count === 1 ? (
                  'Один замер. Для оценки изменений нужны другие даты.'
                ) : (
                  <>
                    <b>
                      {count} {plural(count, 'замер', 'замера', 'замеров')} за {range.days}{' '}
                      {plural(range.days, 'день', 'дня', 'дней')}.
                    </b>{' '}
                    {count < range.days
                      ? 'Разрывы — дни без замеров.'
                      : 'Выберите точку или дату в списке.'}
                  </>
                )}
              </p>
            </>
          )}
          <Records
            host={host}
            heading={heading}
            points={points}
            selected={selected}
            select={select}
          />
          <Averages data={data} />
        </>
      )}
      {data.overlaps && <p>Периоды пересекаются. Общие дни учтены в обоих.</p>}
      {data.previous.days !== range.days && <p>Периоды разной длины. Сравните средние значения.</p>}
    </div>
  );
}
