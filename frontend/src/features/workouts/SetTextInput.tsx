import { observeAssistance } from '../../shared/analytics/assistance';
import './SetTextInput.css';
import { useRef, useState } from 'react';
import { Button, DisclosureIcon, Input, Select } from '../../shared/ui/common';
import type { Workout } from '../../shared/api/types';
import type { ActiveWorkoutSetValues } from './activeWorkoutQueue';
import { parseSetText, type ParsedSet } from './parseSetText';

type Exercise = Workout['exercises'][number];
type Row = ParsedSet & { id: number; version: number };
export function SetTextInput({
  exercise,
  save,
  startRest,
  blocked,
}: {
  exercise: Exercise;
  save: (id: number, version: number, values: ActiveWorkoutSetValues) => Promise<boolean>;
  startRest: (id: number, seconds: number) => void;
  blocked: boolean;
}) {
  const [text, setText] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [rest, setRest] = useState('');
  const [review, setReview] = useState(false);
  const [clarify, setClarify] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const corrected = useRef(false);
  const inFlight = useRef(false);
  const [duration, setDuration] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const available = exercise.sets.filter(
    (s) =>
      !s.is_completed &&
      s.actual_reps == null &&
      s.hold_seconds == null &&
      s.actual_weight == null &&
      s.rir == null &&
      s.reached_failure == null &&
      !s.planned_group_id &&
      (!s.execution_mode || s.execution_mode === 'bilateral'),
  );
  function parse() {
    setError('');
    try {
      const preview = parseSetText(text, exercise.exercise_title);
      if (preview.durationSeconds != null) {
        if (!available.length) throw Error('Нет свободного подхода для удержания.');
        setDuration(preview.durationSeconds);
        preview.rows = [{ kind: 'working', weight: '', reps: '' }];
      }
      if (preview.rows.length > available.length)
        throw Error(
          'Свободных подходов: ' +
            available.length +
            '. Сократите запись или проверьте тренировку.',
        );
      setRows(
        preview.rows.map((r, j) => ({
          ...r,
          id: available[j]!.id,
          version: available[j]!.version ?? 1,
        })),
      );
      corrected.current = false;
      observeAssistance('sets', 'preview');
      setRest(String(preview.rest ?? exercise.rest_seconds));
      setClarify(preview.clarify);
    } catch (e) {
      observeAssistance('sets', 'error');
      setError((e as Error).message);
    }
  }
  function update(id: number, patch: Partial<ParsedSet>) {
    corrected.current = true;
    setRows(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    setReview(false);
  }
  const invalid =
    rows.some((r) =>
      duration !== null
        ? !Number.isInteger(duration) || duration < 1 || duration > 3600
        : !/^\d{1,3}$/.test(r.reps) ||
          Number(r.reps) < 1 ||
          (r.weight !== '' && !/^\d{1,4}([.,]\d{1,2})?$/.test(r.weight)),
    ) ||
    !/^\d{1,4}$/.test(rest) ||
    Number(rest) > 3600;
  const stale = rows.some(
    (r) => !available.some((s) => s.id === r.id && (s.version ?? 1) === r.version),
  );
  function close() {
    setDuration(null);
    setText('');
    setRows([]);
    setError('');
    setReview(false);
    setOpen(false);
  }
  async function commit() {
    if (inFlight.current || invalid || blocked || stale || clarify || !review || !rows.length)
      return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    try {
      for (const row of rows) {
        const ok = await save(row.id, row.version, {
          ...(duration !== null ? { hold_seconds: duration } : {}),
          actual_reps: duration !== null ? null : Number(row.reps),
          actual_weight: row.weight === '' ? null : Number(row.weight.replace(',', '.')),
          set_kind: row.kind,
          is_completed: true,
          rir: null,
          reached_failure: null,
        });
        if (!ok) throw Error();
        setRows((current) => current.filter((r) => r.id !== row.id));
      }
      const last = rows[rows.length - 1];
      if (last?.kind === 'working' && Number(rest) > 0) startRest(last.id, Number(rest));
      observeAssistance('sets', corrected.current ? 'corrected' : 'confirmed');
      close();
    } catch {
      setError('Синхронизация не завершена. Проверьте уже отмеченные подходы перед повтором.');
      setReview(false);
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  if (!open)
    return (
      <Button
        type="button"
        variant="ghost"
        className="set-text-trigger"
        disabled={!available.length}
        title={available.length ? undefined : 'Нет свободных подходов'}
        onClick={() => setOpen(true)}
      >
        Ввести текстом
      </Button>
    );
  return (
    <section className="stack set-text" aria-label="Ввод подходов текстом">
      <strong>{exercise.exercise_title}</strong>
      {!rows.length ? (
        <>
          <label className="field">
            <span>Ваша запись</span>
            <textarea
              className="ui-textarea"
              maxLength={600}
              rows={3}
              value={text}
              placeholder="80 кг на 10, 10, 9, 8. Отдых две минуты"
              onChange={(e) => {
                setDuration(null);
                setError('');
                setText(e.target.value);
              }}
            />
          </label>

          <Button type="button" onClick={parse} disabled={!text.trim()}>
            Разобрать запись
          </Button>
        </>
      ) : (
        <>
          <p>{review ? 'Сохранить подходы?' : 'Проверьте подходы'}</p>
          {clarify && (
            <div className="stack">
              <p>Уточните упражнение и единицы. Для гантелей проверьте, как учитывается вес.</p>
              <Button type="button" variant="secondary" onClick={() => setClarify(false)}>
                Подтверждаю упражнение и вес в кг
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setRest('');
                  setClarify(false);
                  setRows([]);
                }}
              >
                Ввести заново
              </Button>
            </div>
          )}
          {rows.map((r, i) => (
            <div key={r.id} className="set-text__row">
              <strong aria-label={'Подход ' + (i + 1)}>
                {exercise.sets.find((s) => s.id === r.id)?.set_number ?? i + 1}
              </strong>
              {duration !== null ? (
                <div>
                  <p role="status">Удержание — {duration} с</p>
                  {!review && (
                    <label className="field">
                      <span>Длительность, с</span>
                      <Input
                        inputMode="numeric"
                        value={duration || ''}
                        onChange={(e) => {
                          if (/^\d{0,4}$/.test(e.target.value)) {
                            corrected.current = true;
                            setDuration(Number(e.target.value));
                          }
                        }}
                      />
                    </label>
                  )}
                </div>
              ) : review ? (
                <span>
                  {r.kind === 'working' ? 'Рабочий' : 'Разминочный'} ·{' '}
                  {r.weight ? r.weight + ' кг' : 'Без веса'} · {r.reps} повт.
                </span>
              ) : (
                <>
                  <div className="set-text__numbers">
                    <label className="field">
                      <span>Вес, кг</span>
                      <Input
                        inputMode="decimal"
                        value={r.weight}
                        onChange={(e) => update(r.id, { weight: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Повторы</span>
                      <Input
                        inputMode="numeric"
                        value={r.reps}
                        onChange={(e) => update(r.id, { reps: e.target.value })}
                      />
                    </label>
                  </div>
                  <details className="set-text__edit">
                    <summary className="yfc-disclosure-summary">
                      Правка
                      <DisclosureIcon />
                    </summary>
                    <Select
                      aria-label="Тип подхода"
                      value={r.kind}
                      onChange={(e) =>
                        update(r.id, { kind: e.target.value === 'warmup' ? 'warmup' : 'working' })
                      }
                    >
                      <option value="working">Рабочий</option>
                      <option value="warmup">Разминочный</option>
                    </Select>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        corrected.current = true;
                        if (rows.length === 1) observeAssistance('sets', 'cancelled');
                        setRows(rows.filter((x) => x.id !== r.id));
                      }}
                    >
                      Убрать подход
                    </Button>
                  </details>
                </>
              )}
            </div>
          ))}
          <label className="field">
            <span>Отдых после последнего рабочего подхода, с</span>
            <Input
              inputMode="numeric"
              disabled={review}
              value={rest}
              onChange={(e) => {
                corrected.current = true;
                setRest(e.target.value);
              }}
            />
          </label>
          {invalid && (
            <p role="alert">
              {duration !== null
                ? 'Проверьте длительность от 1 до 3600 секунд и отдых.'
                : 'Проверьте значения веса, повторов и отдыха.'}
            </p>
          )}
          {stale && !busy && (
            <p role="alert">Подходы изменились. Проверьте тренировку и разберите запись снова.</p>
          )}
          {review ? (
            <Button
              type="button"
              disabled={invalid || blocked || busy || stale || clarify}
              onClick={() => void commit()}
            >
              {busy ? 'Сохраняем…' : 'Сохранить подходы'}
            </Button>
          ) : (
            <Button
              type="button"
              disabled={invalid || blocked || clarify || stale}
              onClick={() => setReview(true)}
            >
              Проверить
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => (review ? setReview(false) : setRows([]))}
          >
            {review ? 'Изменить' : 'К записи'}
          </Button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <Button
        type="button"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          if (rows.length) observeAssistance('sets', 'cancelled');
          close();
        }}
      >
        Отменить
      </Button>
    </section>
  );
}
