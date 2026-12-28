import { useId, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Workout } from '../../shared/api/types';
import { Icon } from '../../shared/ui/Icon';
import { useModalA11y } from '../../shared/ui/useModalA11y';

type Exercise = Workout['exercises'][number];

export function WorkoutSheet({
  title,
  open = true,
  inline = false,
  children,
  onClose,
}: {
  title: string;
  open?: boolean;
  inline?: boolean;
  children: ReactNode;
  onClose: () => void;
}) {
  const titleId = useId();
  const panel = useModalA11y<HTMLDivElement>(open, onClose, '.workout-sheet__close');
  const sheet = (
    <div
      className="workout-sheet"
      hidden={!open}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="workout-sheet__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        ref={panel}
        tabIndex={-1}
      >
        <header>
          <h2 id={titleId}>{title}</h2>
          <button
            type="button"
            className="workout-sheet__close"
            aria-label="Закрыть"
            onClick={onClose}
          >
            <Icon name="close" size={20} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
  return inline ? sheet : createPortal(sheet, document.body);
}

export function ExerciseOverview({
  exercises,
  currentId,
  isDone,
  select,
}: {
  exercises: Exercise[];
  currentId: number;
  isDone: (set: Exercise['sets'][number]) => boolean;
  select: (id: number) => void;
}) {
  return (
    <ol className="workout-overview">
      {exercises.map((item, index) => {
        const current = item.id === currentId;
        const count = item.sets.filter(isDone).length;
        return (
          <li key={item.id}>
            <button
              type="button"
              aria-current={current ? 'true' : undefined}
              onClick={() => select(item.id)}
            >
              <span>{index + 1}</span>
              <span>
                {item.exercise_title}
                {current && <small>Сейчас</small>}
              </span>
              <span className="workout-segments" aria-hidden="true">
                {item.sets.map((set) => (
                  <span key={set.id}>
                    <i style={{ width: isDone(set) ? '100%' : '0%' }} />
                  </span>
                ))}
              </span>
              <strong>
                {count} / {item.sets.length}
              </strong>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function setTarget(exercise: Exercise, set: Exercise['sets'][number]) {
  const segment = exercise.prescription?.segments.find(
    (item) => item.position === (set.planned_position ?? set.set_number),
  );
  const weight = segment?.load_target?.kind === 'absolute' ? segment.load_target.value : null;
  const reps =
    segment?.rep_target?.kind === 'exact' ? segment.rep_target.value : exercise.prescribed_reps;
  const load = weight != null ? `${weight.toLocaleString('ru-RU')} кг` : '';
  if (!reps) return load || 'Не задан';
  return load ? `${load} × ${reps}` : `${reps} повторений`;
}

// Keep the original program positions for history, per-set targets and mutations.
export function currentFirst<T extends { id: number }>(items: T[], current?: number) {
  const entries = items.map((item, index) => ({ item, index }));
  const position = entries.findIndex((entry) => entry.item.id === current);
  if (position > 0) entries.unshift(...entries.splice(position, 1));
  return entries;
}
