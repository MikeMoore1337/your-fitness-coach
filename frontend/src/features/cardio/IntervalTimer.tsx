import { snapshotTemplate, intervalFacts } from './intervalStages';
import { INTERVAL_STORAGE_PREFIX, LEGACY_INTERVAL_PREFIX } from '../../shared/userScopedStorage';
import { getApiRuntime } from '../../shared/runtime/runtime';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api/client';
import type { CardioSession, CardioSessionCreate } from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';
import { dateTimeInputValue } from '../../shared/dateTime';
import { Button } from '../../shared/ui/common';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { productEventSurface, trackProductEvent } from '../../shared/analytics/productEvents';

import { IntervalSetup, activities, stageLabels, duration, type Template } from './IntervalSetup';
import './IntervalTimer.css';

type Run = {
  id: string;
  scheduled: string;
  stages: number[];
  kinds?: ReturnType<typeof snapshotTemplate>['kinds'];
  activity_type?: Template['activity_type'];
  sound?: boolean;
  vibrate?: boolean;
  accumulated: number;
  since: number | null;
  finished: boolean;
};

function decode(raw: string | null): Run | null {
  try {
    const value: Run | null = JSON.parse(raw ?? 'null');
    if (
      value &&
      typeof value.id === 'string' &&
      typeof value.scheduled === 'string' &&
      Array.isArray(value.stages) &&
      (value.kinds === undefined
        ? value.stages.length === 6
        : Array.isArray(value.kinds) &&
          value.kinds.length === value.stages.length &&
          value.kinds.length > 0 &&
          value.kinds.length <= 100 &&
          value.kinds.every((k) => Object.hasOwn(stageLabels, k)) &&
          Object.hasOwn(activities, value.activity_type ?? '')) &&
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

export function IntervalTimer({
  userId,
  timeZone,
  requestId,
}: {
  userId: number;
  timeZone: string;
  requestId: () => string;
}) {
  const runtime = getApiRuntime();
  const key =
    (runtime.kind === 'demo' ? 'fit-demo:' + runtime.sessionToken + ':' : '') +
    INTERVAL_STORAGE_PREFIX +
    userId;
  const legacy = LEGACY_INTERVAL_PREFIX + userId;
  const storage = () => (runtime.kind === 'demo' ? sessionStorage : localStorage);
  function readCurrent() {
    return (
      decode(storage().getItem(key)) ??
      (runtime.kind === 'demo' ? null : decode(sessionStorage.getItem(legacy)))
    );
  }
  function restore() {
    try {
      return readCurrent();
    } catch {
      return null;
    }
  }
  const [run, setRun] = useState(restore);
  // The in-memory timer can advance even when storage rejects a write.
  const storedRun = useRef(run);
  const [open, setOpen] = useState(Boolean(run));
  const audio = useRef<AudioContext | null>(null);
  const lastStage = useRef<number | null>(null);
  const [restored, setRestored] = useState(Boolean(run));
  useEffect(
    () => () => {
      void audio.current?.close();
    },
    [],
  );
  const [conflict, setConflict] = useState(false);
  const [warning, setWarning] = useState(false);
  const [now, setNow] = useState(clock);
  const { toast } = useFeedback();
  const client = useQueryClient();
  async function persist(next: Run | null, expected = storedRun.current) {
    function write() {
      const current = readCurrent();
      if (JSON.stringify(current) !== JSON.stringify(expected)) {
        storedRun.current = current;
        setRun(current);
        setConflict(true);
        return false;
      }
      if (next) storage().setItem(key, JSON.stringify(next));
      else storage().removeItem(key);
      storedRun.current = next;
      if (runtime.kind !== 'demo') sessionStorage.removeItem(legacy);
      setConflict(false);
      setWarning(false);
      setRun(next);
      return true;
    }
    try {
      return navigator.locks ? await navigator.locks.request(key, write) : write();
    } catch {
      setWarning(true);
      setRun(next);
      return true;
    }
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
      if (await persist(null)) setOpen(false);
      trackProductEvent({ name: 'cardio_logged', surface: productEventSurface() });
      toast('Интервалы записаны');
      await Promise.all([
        client.invalidateQueries({ queryKey: queryKeys.cardio.all }),
        client.invalidateQueries({ queryKey: queryKeys.progress.summaries }),
      ]);
    },
  });
  async function cancel() {
    if (!(await persist(null))) return;
    setOpen(false);
    save.reset();
  }
  function start(plan: Template, sound: boolean, vibrate: boolean) {
    setOpen(true);
    setRestored(false);
    lastStage.current = 0;
    if (sound && window.AudioContext) {
      try {
        audio.current ??= new AudioContext();
        void audio.current.resume().catch(() => toast('Звук недоступен'));
      } catch {
        toast('Звук недоступен');
      }
    }
    const since = clock();
    persist({
      ...snapshotTemplate(plan),
      sound,
      vibrate,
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
  const kinds =
    run?.kinds ?? run?.stages.map((_, i) => (i % 2 ? ('rest' as const) : ('work' as const))) ?? [];
  const stage = kinds[index];
  useEffect(() => {
    const previous = lastStage.current;
    lastStage.current = index;
    if (!run || run.since === null || previous === null || previous === index || document.hidden)
      return;
    if (run.vibrate) navigator.vibrate?.(150);
    const context = audio.current;
    if (run.sound && context?.state === 'running') {
      const tone = context.createOscillator(),
        gain = context.createGain();
      gain.gain.value = 0.07;
      tone.connect(gain);
      gain.connect(context.destination);
      tone.start();
      tone.stop(context.currentTime + 0.18);
    }
  }, [run, index]);
  async function finish() {
    if (!run) return;
    const accumulated = Math.min(total * 1000, elapsedAt(clock()));
    const interval_seconds = intervalFacts(run.stages, accumulated);
    if (!interval_seconds.length) return;
    if (!done) {
      await persist({ ...run, since: null, accumulated, finished: true });
      return;
    }
    save.mutate({
      interval_kinds: run.kinds?.slice(0, interval_seconds.length),
      client_request_id: run.id,
      scheduled_at: run.scheduled,
      activity_type: run.activity_type ?? 'running',
      status: 'completed',
      duration_minutes: Math.floor(accumulated / 60000),
      interval_seconds,
    });
  }
  if (!run) return <IntervalSetup {...{ open, setOpen, start, userId, requestId }} />;
  const activityLabel = run.activity_type ? activities[run.activity_type] : activities.running;
  const rounds = kinds.filter((k) => k === 'work').length;
  const round = kinds.slice(0, index + 1).filter((k) => k === 'work').length;
  const next = kinds[index + 1];
  const facts = intervalFacts(run.stages, seconds * 1000);
  return (
    <section className="cardio-form interval-panel" aria-label="Интервальное кардио">
      <span className="eyebrow">{activityLabel}</span>
      {restored && !done && <p>Черновик занятия восстановлен</p>}
      <h3 aria-live="polite">
        {done
          ? 'Итог занятия'
          : (run.since === null ? 'Пауза' : stage ? stageLabels[stage] : '') +
            (stage === 'rest' || stage === 'work' ? ' · ' + round + ' из ' + rounds : '')}
      </h3>
      <article>
        <output aria-live="off">
          {duration(done ? seconds : (run.stages[index] ?? 0) - remaining)}
        </output>
        {done ? (
          <>
            {Object.entries(stageLabels).map(([k, label]) => {
              const sum = facts.reduce((n, t, i) => n + (kinds[i] === k ? t : 0), 0);
              return sum ? (
                <p key={k}>
                  {label} · {sum} с
                </p>
              ) : null;
            })}
            <p>
              Время без пауз. Начато кругов —{' '}
              {kinds.slice(0, facts.length).filter((k) => k === 'work').length}.
            </p>
          </>
        ) : (
          <>
            <progress aria-label="Прогресс занятия" max={total} value={seconds} />
            {next && (
              <p>
                Далее — {stageLabels[next].toLowerCase()} · {run.stages[index + 1]} с
              </p>
            )}
            <b>Осталось {duration(total - seconds)}</b>
          </>
        )}
      </article>
      {conflict && (
        <p role="alert">Таймер изменён в другой вкладке. Проверьте текущее состояние.</p>
      )}
      {warning && <p role="alert">Таймер недоступен после перезагрузки.</p>}
      {save.isError && (
        <p role="alert">
          {save.error instanceof ApiError && save.error.status === 409
            ? 'Уже сохранены другие интервалы. Проверьте историю кардио перед отменой черновика.'
            : 'Не удалось подтвердить запись. Повторите сохранение.'}
        </p>
      )}
      <div className="cardio-form__actions">
        {!done && (
          <Button
            type="button"
            onClick={() => {
              setRestored(false);
              if (run.sound && run.since === null && window.AudioContext) {
                audio.current ??= new AudioContext();
                void audio.current.resume().catch(() => toast('Звук недоступен'));
              }
              return persist({
                ...run,
                accumulated: elapsedAt(clock()),
                since: run.since === null ? clock() : null,
              });
            }}
          >
            {run.since === null ? 'Продолжить' : 'Пауза'}
          </Button>
        )}
        <Button
          type="button"
          variant={done ? 'primary' : 'secondary'}
          disabled={!seconds || save.isPending}
          onClick={finish}
        >
          {done ? 'Сохранить' : 'Завершить'}
        </Button>

        <Button type="button" variant="secondary" disabled={save.isPending} onClick={cancel}>
          {done ? 'Не сохранять' : 'Отмена'}
        </Button>
      </div>
    </section>
  );
}
