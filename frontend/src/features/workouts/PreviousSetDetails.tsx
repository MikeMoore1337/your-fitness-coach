import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type { ExerciseHistory } from '../../shared/api/types';
import { formatCalendarDate } from '../../shared/dateTime';
import { Button } from '../../shared/ui/common';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import '../cardio/FastEntry.css';

export function PreviousSetDetails({
  title,
  result,
  position,
  total,
  exerciseId,
  edit,
  repeat,
  disabled,
  format,
}: {
  edit: () => void;
  title: string;
  result: string;
  position: number;
  total: number;
  exerciseId: number;
  repeat: () => void;
  disabled: boolean;
  format: (reps?: number | null, weight?: number | null) => string | null;
}) {
  const [step, setStep] = useState<'set' | 'history' | 'all' | null>(null);
  const close = () => setStep(null);
  const panel = useModalA11y<HTMLDivElement>(step !== null, close, '#previous-set-title');
  const history = useQuery({
    queryKey: ['workout', 'exercise-history', exerciseId],
    queryFn: () => api<ExerciseHistory>('/api/v1/programs/exercises/' + exerciseId + '/history'),
    enabled: step === 'history' || step === 'all',
    retry: false,
    staleTime: 60000,
  });
  const sessions = history.data?.recent_sessions ?? [];
  const last = sessions[0]?.sets.find(
    (s) => s.pr_eligible && (s.reps != null || s.load_kg != null),
  );
  return (
    <>
      <button
        type="button"
        className="active-workout-sides__history-value previous-set-result"
        aria-label={'Действия с предыдущим подходом, ' + result}
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => setStep('set')}
      >
        {result}
      </button>
      {step &&
        createPortal(
          <div
            className="fast-entry-overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) close();
            }}
          >
            <div
              className="fast-entry-panel"
              ref={panel}
              role="dialog"
              aria-modal="true"
              aria-labelledby="previous-set-title"
            >
              <header aria-live="polite">
                <span>{step === 'set' ? 'Подход ' + position + ' из ' + total : title}</span>
                <h2 id="previous-set-title" tabIndex={-1}>
                  {step === 'set' ? title : 'История упражнения'}
                </h2>
                {step === 'set' ? (
                  <p>Прошлый подход · {result}</p>
                ) : history.isLoading ? (
                  <p>Загружаем историю…</p>
                ) : history.isError ? (
                  <p role="alert">Не удалось загрузить историю</p>
                ) : last ? (
                  <p>Последний раз · {format(last.reps, last.load_kg)}</p>
                ) : (
                  <p>Нет рабочего подхода</p>
                )}
              </header>
              {step === 'set' ? (
                <>
                  <Button
                    disabled={disabled}
                    type="button"
                    onClick={() => {
                      close();
                      repeat();
                    }}
                  >
                    Записать {result}
                  </Button>
                  <Button variant="secondary" type="button" onClick={() => setStep('history')}>
                    История упражнения
                  </Button>
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => {
                      close();
                      requestAnimationFrame(edit);
                    }}
                  >
                    Изменить значения
                  </Button>
                </>
              ) : (
                <>
                  {history.isError ? (
                    <Button type="button" onClick={() => void history.refetch()}>
                      Повторить
                    </Button>
                  ) : step === 'history' && sessions.length > 0 ? (
                    <Button type="button" onClick={() => setStep('all')}>
                      Открыть все подходы
                    </Button>
                  ) : step === 'all' ? (
                    sessions.map((session) => (
                      <section key={session.workout_exercise_id}>
                        <strong>
                          {formatCalendarDate(session.workout.performed_on, {
                            day: 'numeric',
                            month: 'long',
                            year: 'numeric',
                          })}
                        </strong>
                        {session.sets.map((set) => (
                          <p key={set.set_number}>
                            Подход {set.set_number} ·{' '}
                            {format(set.reps, set.load_kg) ?? 'Нет данных'}
                          </p>
                        ))}
                      </section>
                    ))
                  ) : null}
                  <Button
                    variant="secondary"
                    type="button"
                    onClick={() => setStep(step === 'history' ? 'set' : 'history')}
                  >
                    Назад
                  </Button>
                </>
              )}
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
