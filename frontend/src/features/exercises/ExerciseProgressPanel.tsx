import type { ExerciseHistory } from '../../shared/api/types';
import { formatCalendarDate } from '../../shared/dateTime';
import { AppLink } from '../../shared/navigation/router';
import { DisclosureIcon, ErrorState, LoadingState } from '../../shared/ui/common';
import { formatWorkoutSides } from '../workouts/workoutSideDisplay';

const eventLabels: Record<ExerciseHistory['progression_events'][number]['event_kind'], string> = {
  confirm: 'Подтверждено',
  adjust: 'Скорректировано',
  reject: 'Отклонено',
};

const reasonLabels: Record<string, string> = {
  top_range_repeated: 'верх диапазона повторён',
  full_rir_coverage: 'RIR записан для всех подходов',
  conservative_without_rir: 'сохранено консервативное правило без полного RIR',
  below_range_two_sessions: 'две сессии ниже диапазона',
  need_one_more_stable_session: 'нужна ещё одна стабильная сессия',
  too_few_comparable_sessions: 'сопоставимых сессий пока мало',
  missing_configured_increment: 'в правиле не задан шаг нагрузки',
};

function formatLoad(value: number | null, unit = 'кг'): string {
  return value == null
    ? 'Нет данных'
    : `${value.toLocaleString('ru-RU', { maximumFractionDigits: 6, useGrouping: false })} ${unit}`;
}

function sessionDate(value: string) {
  return formatCalendarDate(value, { day: 'numeric', month: 'long', year: 'numeric' });
}

function workoutLink(workoutId: number): string {
  return `/app?section=progress&workout_id=${workoutId}`;
}

function setLabel(
  set: ExerciseHistory['recent_sessions'][number]['sets'][number],
  loadUnit: string,
): string {
  if (set.sides)
    return `${formatWorkoutSides(set.sides)}${set.is_completed === false ? ' · подход не завершён' : ''}`;
  const reps = set.reps == null ? 'повторы не записаны' : `${set.reps} повт.`;
  const load = set.load_kg == null ? 'внешний вес не записан' : `${set.load_kg} ${loadUnit}`;
  return `${reps} × ${load}${set.pr_eligible ? '' : ' · вспомогательный подход'}`;
}

function eventReason(event: ExerciseHistory['progression_events'][number]): string {
  const reasons = (event.reason_codes ?? []).map(
    (reason) => reasonLabels[reason] ?? 'сохранённая причина',
  );
  return reasons.length ? reasons.join(', ') : 'сохранённое правило программы';
}

function RecentResults({ data, unit }: { data: ExerciseHistory; unit: string }) {
  const latest = data.last_performed;
  if (!latest)
    return (
      <>
        <h3>Пока нет рабочих подходов</h3>
        <p>Когда вы запишете подходы в тренировке, здесь появятся даты и результаты.</p>
      </>
    );
  const sessions = data.recent_sessions.map(({ workout, sets, max_authoritative_load_kg }) => {
    const working = sets.filter(
      (set) => set.pr_eligible && set.is_completed !== false && !set.sides,
    );
    const loads = working.flatMap((set) => (set.load_kg == null ? [] : [set.load_kg]));
    return { workout, working, loads, maximum: max_authoritative_load_kg ?? null };
  });
  const last = sessions.find((session) => session.workout.workout_id === latest.workout_id);
  const points = sessions
    .filter((session) => session.maximum !== null)
    .sort((a, b) => a.workout.performed_on.localeCompare(b.workout.performed_on))
    .slice(-4);
  const peak = Math.max(0, ...points.map((point) => point.maximum ?? 0));
  const best = data.best_authoritative_load;
  return (
    <div className="exercise-recent">
      <h3>Последняя тренировка · {sessionDate(latest.performed_on)}</h3>
      {last?.working.length ? (
        <dl>
          <div>
            <dt>Рабочий вес</dt>
            <dd>
              {last.loads.length
                ? last.working
                    .map((set) => (set.load_kg == null ? '—' : formatLoad(set.load_kg, unit)))
                    .join(' · ')
                : 'Не записан'}
            </dd>
          </div>
          <div>
            <dt>Повторы по подходам</dt>
            <dd>{last.working.map((set) => set.reps ?? '—').join(' · ')}</dd>
          </div>
        </dl>
      ) : (
        <p>Записи по подходам доступны в подробностях тренировки.</p>
      )}
      {best && (
        <p className="exercise-recent__best">
          Лучший записанный вес · {sessionDate(best.workout.performed_on)}{' '}
          <strong>{formatLoad(best.value_kg, unit)}</strong>
        </p>
      )}
      {points.length > 1 && peak > 0 && (
        <figure>
          <figcaption>Наибольший вес за занятие, {unit}</figcaption>
          <div className="exercise-recent__plot">
            {points.map((point) => (
              <div key={point.workout.workout_id}>
                <strong>{point.maximum?.toLocaleString('ru-RU')}</strong>
                <span aria-hidden="true" style={{ height: (92 * (point.maximum ?? 0)) / peak }} />
                <time dateTime={point.workout.performed_on}>
                  {point.workout.performed_on.slice(5).split('-').reverse().join('.')}
                </time>
              </div>
            ))}
          </div>
        </figure>
      )}
      {last?.working.length ? (
        <details className="card-disclosure">
          <summary className="yfc-disclosure-summary">
            <strong>Рабочие подходы</strong>
            <DisclosureIcon />
          </summary>
          <ol>
            {last.working.map((set) => (
              <li key={set.set_number} value={set.set_number}>
                {setLabel(set, unit)}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      {!last?.loads.length && <p>Для сравнения веса пока нет данных.</p>}
    </div>
  );
}

export function ExerciseProgressPanel({
  data,
  error,
  isLoading,
}: {
  data: ExerciseHistory | undefined;
  error: Error | null;
  isLoading: boolean;
}) {
  const unit = data?.load_unit === 'kg' ? 'кг' : 'единицы нагрузки';
  const summary = isLoading
    ? 'Загружаем историю…'
    : error
      ? 'Историю пока не удалось загрузить'
      : data?.last_performed
        ? `Последний раз · ${sessionDate(data.last_performed.performed_on)}`
        : 'Завершённых подходов пока нет';

  if (isLoading) return <LoadingState />;
  if (error) return <ErrorState message={error.message} />;
  return (
    <section className="exercise-progress" aria-labelledby="exercise-progress-title">
      {data && <RecentResults data={data} unit={unit} />}
      <details className="card-disclosure">
        <summary className="yfc-disclosure-summary">
          <span>
            <strong id="exercise-progress-title">Подробности результата</strong>
            <small>{summary}</small>
          </span>
          <DisclosureIcon />
        </summary>
        <div className="exercise-progress__body">
          {data && (
            <>
              <div className="exercise-progress__metrics" aria-label="Ключевые показатели">
                <div className="metric">
                  <span>Лучший записанный вес</span>
                  <strong>
                    {formatLoad(data.best_authoritative_load?.value_kg ?? null, unit)}
                  </strong>
                  <small>
                    {data.best_authoritative_load
                      ? data.best_authoritative_load.workout.performed_on
                      : 'Только завершённые рабочие подходы'}
                  </small>
                </div>
                <div className="metric">
                  <span>Оценочный 1ПМ</span>
                  <strong>{formatLoad(data.estimated_1rm?.value_kg ?? null, unit)}</strong>
                  <small>
                    {data.estimated_1rm ? 'Оценка по формуле Бжицки' : 'Недостаточно данных'}
                  </small>
                </div>
                <div className="metric">
                  <span>Последний раз</span>
                  <strong>{data.last_performed?.performed_on ?? 'Нет данных'}</strong>
                  {data.last_performed && (
                    <AppLink to={workoutLink(data.last_performed.workout_id)}>
                      Открыть тренировку
                    </AppLink>
                  )}
                </div>
              </div>

              {data.metric_type === 'strength' && (
                <section aria-label="Как рассчитан оценочный 1ПМ">
                  <p className="muted">
                    Оценка по формуле Бжицки для подходов с 1–10 повторениями и внешним весом от 0,5
                    до 500 кг. Результат округляется до 0,5 кг. Масса тела и помощь оборудования не
                    учитываются.
                  </p>
                  {data.estimated_1rm && (
                    <p className="muted">
                      Расчёт по выполненному подходу: {formatLoad(data.estimated_1rm.load_kg, unit)}{' '}
                      × {data.estimated_1rm.reps} повт. ·{' '}
                      <AppLink to={workoutLink(data.estimated_1rm.workout.workout_id)}>
                        {data.estimated_1rm.workout.performed_on}
                      </AppLink>
                      . Оценка зависит от упражнения и усилия.
                    </p>
                  )}
                </section>
              )}

              <section aria-labelledby="exercise-progress-windows">
                <h3 id="exercise-progress-windows">Контекст 7 / 30 / 90 дней</h3>
                <div className="exercise-progress__windows">
                  {data.windows.map((window) => (
                    <article className="exercise-progress__window" key={window.days}>
                      <strong>{window.days} дней</strong>
                      <span>{window.performed_session_count} сессий</span>
                      <span>{window.authoritative_set_count} авторитетных подходов</span>
                      <small>
                        {window.best_authoritative_load_kg == null
                          ? 'Вес не записан'
                          : `Лучший вес: ${formatLoad(window.best_authoritative_load_kg, unit)}`}
                      </small>
                    </article>
                  ))}
                </div>
              </section>

              {!!data.side_records?.length && (
                <section aria-labelledby="exercise-progress-side-records">
                  <h3 id="exercise-progress-side-records">Результаты по сторонам</h3>
                  <div className="exercise-progress__prs">
                    {data.side_records.map((record, index) => (
                      <article
                        className="exercise-progress__pr"
                        key={`${record.execution_mode}-${record.side}-${index}`}
                      >
                        <strong>
                          {record.side === 'left' ? 'Левая' : 'Правая'} ·{' '}
                          {record.execution_mode === 'per_side' ? 'по сторонам' : 'поочерёдно'}
                        </strong>
                        <small>
                          {record.context.verified
                            ? 'Сопоставимый контекст программы'
                            : 'Сопоставимость контекста не подтверждена: данные одной тренировки'}
                        </small>
                        <span>
                          {record.best_authoritative_load
                            ? `Лучший вес: ${formatLoad(record.best_authoritative_load.value_kg, unit)}`
                            : 'Вес не записан'}
                        </span>
                        <span>
                          {record.estimated_1rm_kg == null
                            ? 'Оценочный 1ПМ: недостаточно данных'
                            : `Оценочный 1ПМ: ${formatLoad(record.estimated_1rm_kg, unit)}`}
                        </span>
                        {record.rep_prs.map((pr) => (
                          <span key={pr.range_key}>
                            {pr.range_label}: {pr.best_reps} повт.
                            {pr.best_load_kg == null
                              ? ''
                              : ` · ${formatLoad(pr.best_load_kg, unit)}`}
                          </span>
                        ))}
                        {record.progression.map((point) => (
                          <AppLink
                            key={`${point.workout_id}-${point.performed_on}`}
                            to={workoutLink(point.workout_id)}
                          >
                            {point.performed_on} ·{' '}
                            {point.max_authoritative_load_kg == null
                              ? 'вес не указан'
                              : formatLoad(point.max_authoritative_load_kg, unit)}
                          </AppLink>
                        ))}
                      </article>
                    ))}
                  </div>
                </section>
              )}

              {!!data.rep_prs.length && (
                <section aria-labelledby="exercise-progress-prs">
                  <h3 id="exercise-progress-prs">PR по диапазонам повторений</h3>
                  <div className="exercise-progress__prs">
                    {data.rep_prs.map((pr) => (
                      <article className="exercise-progress__pr" key={pr.range_key}>
                        <strong>{pr.range_label}</strong>
                        <span>Лучший результат: {pr.best_reps} повт.</span>
                        <span>
                          {pr.best_load_kg == null
                            ? 'Внешний вес не записан'
                            : `Лучший вес: ${formatLoad(pr.best_load_kg, unit)}`}
                        </span>
                        <AppLink to={workoutLink(pr.best_reps_workout.workout_id)}>
                          {pr.best_reps_workout.performed_on}
                        </AppLink>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              <section aria-labelledby="exercise-progress-recent">
                <h3 id="exercise-progress-recent">Последние рабочие подходы</h3>
                {data.recent_sessions.length ? (
                  <div className="exercise-progress__sessions">
                    {data.recent_sessions.map((session) => (
                      <article
                        className="exercise-progress__session"
                        key={session.workout.workout_id}
                      >
                        <div>
                          <AppLink to={workoutLink(session.workout.workout_id)}>
                            {session.workout.performed_on} · {session.workout.workout_title}
                          </AppLink>
                          <small>
                            {session.authoritative_set_count} зачтено для рекордов из{' '}
                            {session.completed_set_count} рабочих подходов
                          </small>
                        </div>
                        <ul>
                          {session.sets.map((set) => (
                            <li key={set.set_number}>{setLabel(set, unit)}</li>
                          ))}
                        </ul>
                      </article>
                    ))}
                  </div>
                ) : (
                  <p className="muted">
                    После завершённой тренировки здесь появятся фактические подходы.
                  </p>
                )}
              </section>

              {!!data.progression.length && (
                <section aria-labelledby="exercise-progress-timeline">
                  <h3 id="exercise-progress-timeline">Прогрессия по фактическим сессиям</h3>
                  <ol className="exercise-progress__timeline">
                    {data.progression.map((point) => (
                      <li key={`${point.workout_id}-${point.performed_on}`}>
                        <AppLink to={workoutLink(point.workout_id)}>{point.performed_on}</AppLink>
                        <span>
                          {point.max_authoritative_load_kg == null
                            ? 'Вес не записан'
                            : formatLoad(point.max_authoritative_load_kg, unit)}
                          {point.max_reps == null ? '' : ` · до ${point.max_reps} повт.`}
                        </span>
                      </li>
                    ))}
                  </ol>
                  {data.history_truncated && (
                    <p className="muted">
                      Показана последняя часть истории; факты не дорисовываются.
                    </p>
                  )}
                </section>
              )}

              <section aria-labelledby="exercise-progress-events">
                <h3 id="exercise-progress-events">Связь с предложениями прогрессии</h3>
                {data.progression_events.length ? (
                  <ul className="exercise-progress__events">
                    {data.progression_events.map((event) => (
                      <li key={event.event_id}>
                        <strong>{eventLabels[event.event_kind]}</strong>
                        <span>
                          {event.created_at.slice(0, 10)} · {eventReason(event)}
                          {event.proposed_weight_kg != null &&
                            ` · Предложено: ${formatLoad(event.proposed_weight_kg, unit)}`}
                          {event.adjusted_weight_kg != null &&
                            ` · Скорректировано: ${formatLoad(event.adjusted_weight_kg, unit)}`}
                        </span>
                        {event.target_workout_id && (
                          <AppLink to={workoutLink(event.target_workout_id)}>
                            Открыть связанную тренировку
                          </AppLink>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">Сохранённых подтверждений или корректировок пока нет.</p>
                )}
              </section>
            </>
          )}
        </div>
      </details>
    </section>
  );
}
