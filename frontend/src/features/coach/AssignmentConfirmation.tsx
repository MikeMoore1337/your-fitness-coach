import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ProgramTemplate } from '../../shared/api/types';
import { glassProps } from '../../shared/ui/Glass';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import { assignmentSummary } from './programAssignment';

export function AssignmentConfirmation({
  template,
  count,
  changed,
  children,
  onCancel,
  onConfirm,
}: {
  template: ProgramTemplate;
  count: number;
  changed: boolean;
  children: ReactNode[];
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const panel = useModalA11y<HTMLDivElement>(true, onCancel);
  return createPortal(
    <div
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="assign-title"
      aria-describedby="assign-summary"
    >
      <button type="button" className="modal__backdrop" aria-label="Закрыть" onClick={onCancel} />
      <div
        {...glassProps('tinted')}
        ref={panel}
        className="modal__panel card coach-assignment-confirm"
        tabIndex={-1}
      >
        <h3 id="assign-title" className="modal__title">
          Назначить один шаблон клиентам?
        </h3>
        <p>
          «{template.title}» · {template.default_duration_weeks} нед.
        </p>
        <p id="assign-summary" role="status">
          {changed
            ? 'Список изменился. Вернитесь к выбору клиентов.'
            : assignmentSummary(children.length, count)}
        </p>
        <ul className="coach-program-operations__results">{children}</ul>
        <div className="modal__actions toolbar wrap">
          <button type="button" className="secondary" onClick={onCancel}>
            Отмена
          </button>
          <button type="button" disabled={changed || !count} onClick={onConfirm}>
            Назначить {count}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
