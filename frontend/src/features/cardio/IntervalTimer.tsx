import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { CardioSession, CardioSessionCreate } from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';
import { dateTimeInputValue } from '../../shared/dateTime';
import { Button, Field, Input } from '../../shared/ui/common';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { productEventSurface, trackProductEvent } from '../../shared/analytics/productEvents';

type Run = {
  id: string;
  scheduled: string;
  stages: number[];
  accumulated: number;
  since: number | null;
  finished: boolean;
};

function restore(key: string): Run | null {
  try {
    const value: Run | null = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (
      value &&
      typeof value.id === 'string' &&
      typeof value.scheduled === 'string' &&
      Array.isArray(value.stages) &&
      value.stages.length === 6 &&
      value.stages.every((n) => Number.isInteger(n) && n >= 1 && n <= 3600) &&
      Number.isFinite(value.accumulated) &&
      value.accumulated >= 0 &&
      (value.since === null || Number.isFinite(value.since)) &&
      typeof value.finished === 'boolean'
    )
      return value;
  } catch {
    return null;
  }
  return null;
}

// The monotonic clock survives wall-clock corrections during a run.
const clock = () => performance.timeOrigin + performance.now();

export function intervalFacts(stages: number[], elapsedMs: number) {
  let remaining = Math.max(0, Math.floor(elapsedMs / 1000));
  const actual: number[] = [];
  for (const seconds of stages) {
    if (remaining <= 0) break;
    actual.push(Math.min(seconds, remaining));
    remaining -= seconds;
  }
  return actual;
}

export function IntervalTimer({
  userId,
  timeZone,
  requestId,
}: {
  userId: number;
  timeZone: string;
  requestId: () => string;
}) {
  const key = 'yfc:cardio:interval:v1:' + userId;
  const [run, setRun] = useState(() => restore(key));
  const [open, setOpen] = useState(Boolean(run));
  const [work, setWork] = useState('30');
  const [rest, setRest] = useState('15');
  const [warning, setWarning] = useState(false);
  const [now, setNow] = useState(clock);
  const { toast } = useFeedback();
  const client = useQueryClient();
  function persist(next: Run | null) {
    try {
      if (next) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
      setWarning(false);
    } catch {
      setWarning(true);
    }
    setRun(next);
    setNow(clock());
  }
  useEffect(() => {
    if (!run || run.since === null) return;
    const update = () => setNow(clock());
    const handle = window.setInterval(update, 250);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(handle);
      document.removeEventListener('visibilitychange', update);
    };
  }, [run]);
  const save = useMutation({
    mutationFn: (body: CardioSessionCreate) =>
      api<CardioSession>('/api/v1/workouts/cardio', { method: 'POST', body }),
    onSuccess: async () => {
      persist(null);
      setOpen(false);
      trackProductEvent({ name: 'cardio_logged', surface: productEventSurface() });
      toast('Интервалы записаны');
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.cardio.all }),
        client.invalidateQueries({ queryKey: queryKeys.progress.summaries }),
      ]);
    },
  });
  if (!open)
    return (
      <Button type="button" variant="secondary" onClick={() => setOpen(true)}>
        Интервальное кардио
      </Button>
    );
  const valid = [work, rest].every(
    (v) => Number.isInteger(Number(v)) && Number(v) > 0 && Number(v) <= 3600,
  );
  function cancel() {
    persist(null);
    setOpen(false);
    save.reset();
  }
  function start() {
    const stages = Array.from({ length: 6 }, (_, i) => Number(i % 2 ? rest : work));
    const since = clock();
    persist({
      stages,
      since,
      scheduled: dateTimeInputValue(new Date(), timeZone),
      id: requestId(),
      accumulated: 0,
      finished: false,
    });
  }
  const elapsedAt = (time: number) =>
    run ? run.accumulated + (run.since === null ? 0 : Math.max(0, time - run.since)) : 0;
  const elapsed = elapsedAt(now);
  const total = run?.stages.reduce((a, b) => a + b, 0) ?? 0;
  const seconds = Math.min(total, Math.floor(elapsed / 1000));
  const done = run && (run.finished || seconds === total);
  let remaining = seconds,
    index = 0;
  while (run && index < run.stages.length && remaining >= (run.stages[index] ?? 0)) {
    remaining -= run.stages[index] ?? 0;
    index++;
  }
  function finish() {
    if (!run) return;
    const accumulated = Math.min(total * 1000, elapsedAt(clock()));
    const interval_seconds = intervalFacts(run.stages, accumulated);
    if (!interval_seconds.length) return;
    persist({ ...run, since: null, accumulated, finished: true });
    save.mutate({
      client_request_id: run.id,
      scheduled_at: run.scheduled,
      activity_type: 'running',
      status: 'completed',
      duration_minutes: Math.floor(accumulated / 60000),
      interval_seconds,
    });
  }
  return (
    <section className="cardio-form" aria-label="Интервальное кардио">
      <span className="eyebrow">Бег · 3 круга</span>
      <h3 aria-live="polite">
        {!run
          ? 'Интервальное кардио'
          : done
            ? 'Интервалы завершены'
            : (run.since === null ? 'Пауза' : index % 2 ? 'Отдых' : 'Работа') +
              ' · ' +
              (Math.floor(index / 2) + 1) +
              ' из 3'}
      </h3>
      {!run ? (
        <>
          <div className="cardio-form__core">
            <Field label="Работа, с" labelFor="interval-work">
              <Input
                type="number"
                id="interval-work"
                min={1}
                max={3600}
                value={work}
                onChange={(e) => setWork(e.target.value)}
              />
            </Field>
            <Field label="Отдых, с" labelFor="interval-rest">
              <Input
                type="number"
                id="interval-rest"
                min={1}
                max={3600}
                value={rest}
                onChange={(e) => setRest(e.target.value)}
              />
            </Field>
          </div>
          <p>
            {valid
              ? 'В журнал попадёт только выполненное время без пауз.'
              : 'Укажите целые секунды от 1 до 3600.'}
          </p>
        </>
      ) : (
        <>
          <strong className="cardio-interval-time">
            {done ? 'Выполнено · ' + seconds : (run.stages[index] ?? 0) - remaining} с
          </strong>
          <progress aria-label="Выполнено секунд" max={total} value={seconds} />
        </>
      )}
      {warning && <p role="alert">Таймер недоступен после перезагрузки.</p>}
      {save.isError && <p role="alert">Не удалось подтвердить запись. Повторите сохранение.</p>}
      <div className="cardio-form__actions">
        {!run ? (
          <Button type="button" disabled={!valid} onClick={start}>
            Начать
          </Button>
        ) : (
          <>
            {!done && (
              <Button
                type="button"
                onClick={() =>
                  persist({
                    ...run,
                    accumulated: elapsedAt(clock()),
                    since: run.since === null ? clock() : null,
                  })
                }
              >
                {run.since === null ? 'Продолжить' : 'Пауза'}
              </Button>
            )}
            <Button type="button" disabled={!seconds || save.isPending} onClick={finish}>
              {done ? 'Сохранить' : 'Завершить'}
            </Button>
          </>
        )}
        <Button type="button" variant="secondary" disabled={save.isPending} onClick={cancel}>
          Отмена
        </Button>
      </div>
    </section>
  );
}
