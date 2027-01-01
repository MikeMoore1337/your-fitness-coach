import { HistoricalSet, movementTitle, SetFacts } from './HistoricalSet';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { ApiSchemas, TrainerClientProgressSummary } from '../../shared/api/types';
import { Icon } from '../../shared/ui/Icon';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import { LIVE_DATA_REFETCH_INTERVAL_MS } from '../../shared/sync';
import s from './WeeklyWork.module.css';

type Work = ApiSchemas['WeeklyWork'];
type Session = ApiSchemas['SessionWork'];
const localDay = (date: string) => new Date(date + 'T12:00:00');
const short = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' });
const period = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const count = (value: number, plan: number | null) =>
  plan == null ? value : `${value} из ${plan}`;

function WorkoutDetail({ session, close }: { session: Session; close: () => void }) {
  const groups = new Map<number, Session['sets']>();
  session.sets.forEach((entry, index) => {
    const key = entry.workout_exercise_id ?? -index - 1;
    const rows = groups.get(key) ?? [];
    rows.push(entry);
    groups.set(key, rows);
  });
  const panel = useModalA11y<HTMLDivElement>(true, close);
  return createPortal(
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="performed-title">
      <button type="button" className="modal__backdrop" aria-label="Закрыть" onClick={close} />
      <div className="modal__panel card" ref={panel} tabIndex={-1}>
        <h3 className="modal__title" id="performed-title">
          {session.title}
        </h3>
        <p>{period.format(localDay(session.day))}</p>
        {session.status === 'skipped' ? (
          <p>Тренировка пропущена.</p>
        ) : session.sets.length === 0 ? (
          <p>Нет выполненных подходов.</p>
        ) : (
          <>
            <p>Считаем отмеченные подходы, включая разминку. Пропуски не входят в итог.</p>
            <ol className={s.sets} aria-label="Выполненные подходы">
              {Array.from(groups, ([id, entries]) => (
                <li key={id}>
                  <b>{movementTitle(entries[0]!)}</b>
                  {entries.map((entry, index) => (
                    <div key={entry.set_id ?? index}>
                      <SetFacts entry={entry} />
                      {entry.set_id &&
                        entry.workout_exercise_id &&
                        entry.exercise_id &&
                        entry.set_number && (
                          <HistoricalSet
                            setId={entry.set_id}
                            label={'Запись подхода ' + entry.set_number}
                          />
                        )}
                    </div>
                  ))}
                </li>
              ))}
            </ol>
          </>
        )}
        <button type="button" className="secondary" onClick={close}>
          К итогу недели
        </button>
      </div>
    </div>,
    document.body,
  );
}

export function WeeklyWork({ work, onOpen }: { work: Work; onOpen?: (id: number) => void }) {
  const [selected, setSelected] = useState<number>();
  const current = work.sessions.find((session) => session.workout_id === selected);
  if (!work.sessions.length && !work.planned_workouts) return <p>За эту неделю тренировок нет.</p>;
  const early = work.sessions.filter((session) => session.unfinished_sets > 0).length;
  const skipped = work.sessions.filter((session) => session.status === 'skipped').length;
  return (
    <div className={s.work}>
      <dl className={s.rows}>
        <div>
          <dt>Завершено тренировок</dt>
          <dd>{count(work.completed_workouts, work.planned_workouts)}</dd>
        </div>
        <div>
          <dt>Выполнено подходов</dt>
          <dd>{count(work.performed_sets, work.additional_sets ? null : work.planned_sets)}</dd>
        </div>
        <div>
          <dt>Выполнено повторений</dt>
          <dd>{work.repetitions ?? '—'}</dd>
        </div>
      </dl>
      {early > 0 && (
        <p>
          {work.sessions.length === 1
            ? 'Тренировка завершена досрочно.'
            : `Досрочно завершено тренировок — ${early}.`}{' '}
          {work.unfinished_sets === 1
            ? 'В одном подходе нет отметки о выполнении.'
            : `В ${work.unfinished_sets} подходах нет отметки о выполнении.`}
        </p>
      )}
      {skipped > 0 && (
        <p>
          {work.sessions.length === 1
            ? 'Тренировка пропущена.'
            : `Пропущено тренировок — ${skipped}.`}
        </p>
      )}
      {work.planned_sets == null && work.sessions.length > 0 && (
        <p>Нет полного плана подходов. Показаны фактические данные.</p>
      )}
      {work.additional_sets > 0 && (
        <p>
          {work.planned_sets != null && (
            <>
              По плану выполнено {work.performed_sets - work.additional_sets} из {work.planned_sets}
              .{' '}
            </>
          )}
          Дополнительно — {work.additional_sets}.
        </p>
      )}
      {work.warmup_sets > 0 && <p>В том числе разминочных подходов — {work.warmup_sets}.</p>}
      {work.partial_repetitions && <p>Повторения указаны только для части подходов.</p>}
      {work.sessions.map((session) => (
        <button
          className={s.open}
          type="button"
          key={session.workout_id}
          onClick={() => (onOpen ?? setSelected)(session.workout_id)}
        >
          <span>
            {short.format(localDay(session.day))} · {session.title}
          </span>
          <Icon name="disclosure-closed" size={16} />
        </button>
      ))}
      {current && <WorkoutDetail session={current} close={() => setSelected(undefined)} />}
    </div>
  );
}

export function CoachWeeklyWork({
  clientId,
  onOpen,
  adherence,
}: {
  adherence?: TrainerClientProgressSummary['adherence']['workouts'];
  clientId: number;
  onOpen: (id: number) => void;
}) {
  const query = useQuery({
    queryKey: ['coach', 'client', clientId, 'weekly-work'],
    queryFn: ({ signal }) => api<Work>(`/api/v1/coach/clients/${clientId}/weekly-work`, { signal }),
    refetchOnMount: 'always',
    refetchInterval: LIVE_DATA_REFETCH_INTERVAL_MS,
    gcTime: 0,
    retry: false,
  });
  const work = query.data;
  return (
    <section className={s.report} aria-label="Неделя в цифрах">
      <h3>Неделя в цифрах</h3>
      {query.isError ? (
        <div role="alert">
          Не удалось загрузить итог недели.{' '}
          <button type="button" className="secondary" onClick={() => void query.refetch()}>
            Повторить
          </button>
        </div>
      ) : !work || !query.isFetchedAfterMount ? (
        <p role="status">Загружаем итог недели…</p>
      ) : (
        <>
          <p>{period.formatRange(localDay(work.start), localDay(work.end))}</p>
          <WeeklyWork work={work} onOpen={onOpen} />
          {adherence?.status === 'available' && adherence.percent != null && (
            <div className={s.history}>
              <strong>За 30 дней</strong>
              <br />
              Завершено тренировок по плану — {adherence.achieved} из {adherence.evaluated} (
              {Math.round(adherence.percent)}%).
            </div>
          )}
        </>
      )}
    </section>
  );
}
