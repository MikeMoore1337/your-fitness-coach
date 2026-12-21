import type { ApiSchemas, TrainingAnalytics } from '../../shared/api/types';
import { Badge, DisclosureIcon, EmptyState } from '../../shared/ui/common';
import { formatWorkoutSides } from './workoutSideDisplay';
import { weekTypeGenitive, type WeekType } from './weekTypes';
import { formatDate, formatNumber, plural } from './progressFormat';
export function TrainingFacts({ analytics }: { analytics: TrainingAnalytics }) {
  return (
    <dl className="progress-fact-strip" aria-label="Итоги тренировок">
      <div>
        <dt>Рабочих подходов</dt>
        <dd>{analytics.completed_set_count}</dd>
      </div>
      <div>
        <dt>Внешняя нагрузка</dt>
        <dd>
          {analytics.external_load_volume_kg == null
            ? 'Нет данных'
            : `${formatNumber(analytics.external_load_volume_kg, 0)} кг`}
        </dd>
      </div>
      <div>
        <dt>Повторов записано</dt>
        <dd>
          {analytics.reps_total == null ? 'Нет данных' : formatNumber(analytics.reps_total, 0)}
        </dd>
      </div>
    </dl>
  );
}

function SetValue({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <span>
      <small>{label}</small>
      <strong>{value ?? '—'}</strong>
    </span>
  );
}

export function ExerciseHistory({
  analytics,
  weekType,
}: {
  analytics: Pick<
    TrainingAnalytics,
    'exercises' | 'exercise_history_limit' | 'completed_workout_count'
  > &
    Partial<Pick<ApiSchemas['WeekTypeTrainingAnalyticsResponse'], 'unknown_type_workout_count'>>;
  weekType: 'all' | WeekType;
}) {
  if (!analytics.exercises.length) {
    if (weekType !== 'all') {
      return (
        <p className="progress-note">
          {analytics.completed_workout_count > 0
            ? `В тренировках ${weekTypeGenitive[weekType]} типа пока нет записанных рабочих подходов.`
            : analytics.unknown_type_workout_count
              ? `За выбранный период нет подтверждённых тренировок ${weekTypeGenitive[weekType]} типа.`
              : `За выбранный период тренировок ${weekTypeGenitive[weekType]} типа пока нет.`}
        </p>
      );
    }
    return (
      <EmptyState
        title="История упражнений пока пуста"
        text="Завершите тренировку и отметьте рабочие подходы — здесь появится фактическая динамика."
      />
    );
  }
  return (
    <div className="progress-exercises">
      {analytics.exercises.map((exercise) => (
        <details className="progress-exercise" key={exercise.exercise_id}>
          <summary className="yfc-disclosure-summary">
            <span>
              <strong>{exercise.exercise_title}</strong>
              <small>
                {exercise.performed_session_count}{' '}
                {plural(exercise.performed_session_count, 'тренировка', 'тренировки', 'тренировок')}{' '}
                · {exercise.completed_set_count}{' '}
                {plural(
                  exercise.completed_set_count,
                  'рабочий подход',
                  'рабочих подхода',
                  'рабочих подходов',
                )}
              </small>
            </span>
            <span className="progress-exercise__best">
              {exercise.max_external_load_kg == null
                ? exercise.uses_bodyweight_equipment
                  ? 'Собственный вес'
                  : 'Вес не записан'
                : `до ${formatNumber(exercise.max_external_load_kg, 2)} кг`}
            </span>
            <DisclosureIcon />
          </summary>
          <div className="progress-exercise__sessions">
            {exercise.sessions.map((session) => (
              <article className="progress-session" key={session.workout_exercise_id}>
                <header>
                  <div>
                    <strong>{formatDate(session.performed_on, true)}</strong>
                    <small>
                      {session.completed_set_count}{' '}
                      {plural(
                        session.completed_set_count,
                        'рабочий подход',
                        'рабочих подхода',
                        'рабочих подходов',
                      )}
                      {session.external_load_volume_kg == null
                        ? ''
                        : ` · ${formatNumber(session.external_load_volume_kg, 0)} кг внешней нагрузки`}
                    </small>
                  </div>
                  <Badge>Детали тренировки</Badge>
                </header>
                <div
                  className="progress-session__sets"
                  aria-label={`Подходы ${exercise.exercise_title}`}
                >
                  {session.sets.map((set) => (
                    <div
                      className={`progress-set${set.sides ? ' progress-set--sides' : ''}`}
                      key={set.set_number}
                    >
                      <b>{set.set_number}</b>
                      {set.sides ? (
                        <SetValue label="Стороны" value={formatWorkoutSides(set.sides)} />
                      ) : (
                        <>
                          <SetValue
                            label="Вес"
                            value={
                              set.external_load_kg == null
                                ? '—'
                                : `${formatNumber(set.external_load_kg, 2)} кг`
                            }
                          />
                          <SetValue label="Повторы" value={set.reps} />
                          <SetValue label="Повторы в запасе" value={set.rir} />
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </article>
            ))}
            {exercise.history_truncated && (
              <p className="progress-note">
                Показаны последние {analytics.exercise_history_limit} тренировок упражнения.
              </p>
            )}
          </div>
        </details>
      ))}
    </div>
  );
}
