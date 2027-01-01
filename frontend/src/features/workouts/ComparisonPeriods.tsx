import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ApiSchemas } from '../../shared/api/types';
import { SegmentedControl } from '../../shared/ui/common';
import { Icon } from '../../shared/ui/Icon';
import { DateInput } from '../../shared/ui/PickerInput';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import { validateCustomProgressRange } from './progressPeriods';
import s from './PersonalProgress.module.css';
import styles from './ComparisonPeriods.module.css';

type Comparison = ApiSchemas['ProgressComparison'];
type Dates = [string, string, string, string];

export function periodPreset(today: string, preset: string): Dates {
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

export function comparisonQuery([previous_from, previous_to, current_from, current_to]: Dates) {
  return (
    '?' + new URLSearchParams({ previous_from, previous_to, current_from, current_to }).toString()
  );
}

export function datesFor({ previous, current }: Comparison): Dates {
  return [previous.start, previous.end, current.start, current.end];
}

interface PeriodProps {
  today: string;
  data: Comparison;
  choose: (query: string) => void;
}

export function PeriodForm({
  today,
  data,
  choose,
  inDialog = false,
}: PeriodProps & { inDialog?: boolean }) {
  const [draft, setDraft] = useState(() => datesFor(data));
  const [error, setError] = useState('');
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const message =
          validateCustomProgressRange(draft[0], draft[1], today) ??
          validateCustomProgressRange(draft[2], draft[3], today);
        if (message) {
          setError(message);
          return;
        }
        choose(comparisonQuery(draft));
      }}
    >
      {!inDialog && (
        <>
          <p>Выберите две пары дат включительно.</p>
          <label>
            Быстрый выбор
            <select
              value=""
              onChange={(event) => {
                setDraft(periodPreset(today, event.target.value));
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
        </>
      )}
      {[0, 2].map((n) => (
        <fieldset key={n} className={styles.range}>
          <legend>Период {n ? 'Б' : 'А'}</legend>
          <div className={s.pair}>
            {[n, n + 1].map((i) => (
              <label key={i}>
                {i % 2 ? 'По' : 'С'}
                <DateInput
                  required
                  max={today}
                  value={draft[i]}
                  onChange={(event) => {
                    const next: Dates = [...draft];
                    next[i] = event.target.value;
                    setDraft(next);
                    setError('');
                  }}
                />
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {inDialog && <p>Обе даты входят в период. График покажет замеры периода Б.</p>}
      {error && <p role="alert">{error}</p>}
      <button className={s.cta} type="submit">
        Сравнить
      </button>
    </form>
  );
}

const days = ['7', '30', '90'];
const options = [
  ...days.map((value) => ({ value, label: value + ' дней' })),
  { value: 'custom', label: 'Свой' },
];

export function WeightPeriods({
  today,
  data,
  query,
  choose,
}: Omit<PeriodProps, 'data'> & { data: Comparison | undefined; query: string }) {
  const [opened, open] = useState(false);
  const title = useId();
  const close = () => open(false);
  const panel = useModalA11y<HTMLDivElement>(opened, close);
  const applied = data ? comparisonQuery(datesFor(data)) : query;
  const value = days.find((n) => comparisonQuery(periodPreset(today, n)) === applied);
  return (
    <>
      <div className={styles.periods}>
        <SegmentedControl
          ariaLabel="Период сравнения"
          options={
            data ? options : options.map((item) => ({ ...item, disabled: item.value === 'custom' }))
          }
          value={value ?? 'custom'}
          onChange={(next) => {
            if (next === 'custom') open(Boolean(data));
            else choose(comparisonQuery(periodPreset(today, next)));
          }}
        />
      </div>
      {opened &&
        data &&
        createPortal(
          <div className={s.progress + ' ' + styles.overlay}>
            <div
              ref={panel}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-labelledby={title}
              className={styles.dialog}
            >
              <div className={s.pair}>
                <h2 id={title}>Свои периоды</h2>
                <button type="button" onClick={close} aria-label="Закрыть">
                  <Icon name="close" size={20} />
                </button>
              </div>
              <PeriodForm
                data={data}
                today={today}
                inDialog
                choose={(query) => {
                  close();
                  choose(query);
                }}
              />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
