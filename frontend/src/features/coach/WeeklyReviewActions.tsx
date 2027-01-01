import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { components } from '../../shared/api/schema';
import { useQueryClient, useMutation, useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api/client';
import type { CoachCheckInReviewItem } from '../../shared/api/types';
import { formatCalendarDate, formatTimeZoneLabel } from '../../shared/dateTime';
import { queryKeys } from '../../shared/queryKeys';
import { Button } from '../../shared/ui/common';
import { Icon } from '../../shared/ui/Icon';

type Recipient = Pick<
  CoachCheckInReviewItem,
  | 'client_id'
  | 'client_name'
  | 'check_in_id'
  | 'week_start'
  | 'week_end'
  | 'relationship_id'
  | 'reviewed_at'
  | 'shared_feedback'
>;
type Props = {
  recipient: Recipient;
  zone: string;
  busy: boolean;
  previous?: ReactNode;
  note: ReactNode;
  children: ReactNode;
  onCancelNote: () => void;
};

function day(value: string) {
  return formatCalendarDate(value, { day: 'numeric', month: 'short', year: 'numeric' });
}

// Only identifiers and already published feedback enter this composer. Private fields stay in their owner.
export function WeeklyReviewActions({
  recipient: r,
  previous,
  zone,
  busy,
  note,
  children,
  onCancelNote,
}: Props) {
  const [mode, setMode] = useState<'note' | 'reply' | null>(null);
  const [message, setMessage] = useState('');
  const [task, setTask] = useState(false);
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [rir, setRir] = useState(false);
  const [target, setTarget] = useState<components['schemas']['AssignmentTarget'] | null>(null);
  const options = useQuery({
    queryKey: ['assignment-targets', r.relationship_id, r.client_id, r.check_in_id],
    queryFn: ({ signal }) =>
      api<components['schemas']['AssignmentTarget'][]>(
        `/api/v1/coach/check-ins/${r.check_in_id}/assignment-targets?client_id=${r.client_id}&relationship_id=${r.relationship_id}`,
        { signal },
      ),
    enabled: rir && mode === 'reply',
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const [preview, setPreview] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Recipient['shared_feedback']>(null);
  const shared = r.shared_feedback ?? saved;
  const [version, setVersion] = useState<string | null | undefined>();
  const cache = useQueryClient();
  const gate = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const controls = useRef<HTMLDivElement>(null);
  const changed = version !== undefined && version !== (r.reviewed_at ?? null);
  useLayoutEffect(() => {
    if (mode) {
      panel.current?.focus({ preventScroll: true });
      if (preview) panel.current?.scrollIntoView?.({ block: 'center' });
    }
  }, [mode, preview]);
  useLayoutEffect(() => {
    if (error)
      panel.current
        ?.querySelector<HTMLElement>('[role=alert]')
        ?.scrollIntoView?.({ block: 'center' });
  }, [error]);
  function close(index: number) {
    setMode(null);
    setPreview(false);
    setError('');
    controls.current?.querySelectorAll('button')[index]?.focus();
  }
  function removeTask() {
    setTask(false);
    setRir(false);
    setTarget(null);
    setTitle('');
    setDue('');
  }
  const send = useMutation({
    retry: false,
    mutationFn: async () => {
      if (!r.relationship_id || !preview || changed) throw new Error();
      const result = await api<CoachCheckInReviewItem>(
        `/api/v1/coach/check-ins/${r.check_in_id}/review`,
        {
          method: 'POST',
          body: {
            client_id: r.client_id,
            publish_to_relationship_id: r.relationship_id,
            expected_relationship_id: r.relationship_id,
            expected_reviewed_at: version ?? null,
            response: message.trim(),
            ...(task && {
              ...(target &&
                rir && {
                  target_workout_exercise_id: target.id,
                  target_exercise_id: target.exercise_id,
                }),
              follow_up_title: title.trim(),
              follow_up_due_at: due,
              follow_up_timezone: zone,
            }),
          },
        },
      );
      if (
        result.check_in_id !== r.check_in_id ||
        result.client_id !== r.client_id ||
        result.relationship_id !== r.relationship_id ||
        !result.shared_feedback
      )
        throw new Error();
      return result.shared_feedback;
    },
    onSuccess: async (row) => {
      setSaved(row);
      setMessage('');
      removeTask();
      close(0);
      await Promise.all(
        [
          queryKeys.trainer.checkInReviews('pending'),
          queryKeys.trainer.checkInReviews('reviewed'),
          queryKeys.trainer.attention,
          queryKeys.trainer.inbox,
          queryKeys.trainer.clientReviewWorkspace(r.client_id),
        ].map((queryKey) => cache.invalidateQueries({ queryKey })),
      );
    },
    onError: (err) => {
      setPreview(false);
      if (err instanceof ApiError && [403, 404].includes(err.status)) {
        setMessage('');
        removeTask();
        setMode(null);
        void cache.resetQueries({ queryKey: queryKeys.trainer.clientReviewWorkspace(r.client_id) });
        void cache.resetQueries({ queryKey: queryKeys.trainer.checkInReviews('pending') });
        setError('Доступ к анкете закрыт');
      } else if (err instanceof ApiError && err.status === 409) {
        setError('Итог изменился. Обновите данные и проверьте ответ.');
        void cache.invalidateQueries({
          queryKey: queryKeys.trainer.clientReviewWorkspace(r.client_id),
        });
        void cache.invalidateQueries({ queryKey: queryKeys.trainer.checkInReviews('pending') });
      } else
        setError(
          err instanceof ApiError && err.status === 422
            ? 'Проверьте задание и срок.'
            : 'Не удалось подтвердить отправку. Черновик сохранён.',
        );
    },
    onSettled: () => {
      gate.current = false;
    },
  });
  const pending = busy || send.isPending;
  const reply = mode === 'reply' && !shared;
  if (r.relationship_id === undefined)
    return (
      <>
        {note}
        {children}
      </>
    );
  if (!r.relationship_id)
    return (
      <>
        <p role="status">Для отправки ответа нужен действующий доступ.</p>
        {note}
        {children}
      </>
    );
  return (
    <>
      {!preview && previous}
      {!preview && (
        <div ref={controls} className="weekly-review-actions">
          <Button
            variant="secondary"
            type="button"
            disabled={pending}
            aria-controls={id}
            data-yfc-choice="compact"
            aria-pressed={mode === 'note'}
            aria-expanded={mode === 'note'}
            onClick={() => setMode(mode === 'note' ? null : 'note')}
          >
            <Icon name="account-security" size={20} />
            Заметка только мне
          </Button>
          {!shared && (
            <Button
              variant="secondary"
              type="button"
              disabled={pending}
              aria-controls={id}
              data-yfc-choice="compact"
              aria-pressed={reply}
              aria-expanded={reply}
              onClick={() => {
                setMode(reply ? null : 'reply');
                if (version === undefined || (!message && !task)) setVersion(r.reviewed_at ?? null);
              }}
            >
              <Icon name="edit" size={20} />
              Ответить клиенту
            </Button>
          )}
        </div>
      )}
      <div id={id} ref={panel} tabIndex={-1} className="coach-review-card__form">
        {mode === 'note' && (
          <>
            {note}
            <Button
              variant="ghost"
              type="button"
              disabled={pending}
              onClick={() => {
                onCancelNote();
                close(0);
              }}
            >
              Отменить
            </Button>
          </>
        )}
        {shared && mode !== 'note' && (
          <div role="status">
            <h4>Ответ сохранён</h4>
            <p className="coach-weekly-check-in__note">{shared.response}</p>
            {shared.task_title && (
              <p>
                {shared.task_title} ·{' '}
                {shared.due_at &&
                  new Date(shared.due_at).toLocaleString('ru-RU', { timeZone: zone })}{' '}
                · {formatTimeZoneLabel(zone)}
              </p>
            )}
            <small>Статус доставки уведомления пока неизвестен.</small>
          </div>
        )}
        {reply &&
          (preview ? (
            <>
              <h4>Клиент получит</h4>
              <strong>
                {r.client_name} · Клиент №{r.client_id}
              </strong>
              <span>
                {day(r.week_start)} – {day(r.week_end)}
              </span>
              <p className="coach-weekly-check-in__note">{message.trim()}</p>
              {task && (
                <div className="client-note">
                  <strong>{title.trim()}</strong>
                  {target && (
                    <p>
                      Проверить запас · {target.title} · {day(target.scheduled_date)}
                    </p>
                  )}
                  <p>
                    {day(due.slice(0, 10))} · {due.slice(11)} · {formatTimeZoneLabel(zone)}
                  </p>
                </div>
              )}
              <small>После отправки итог будет отмечен проверенным.</small>
              <Button
                type="button"
                disabled={pending || changed}
                onClick={() => {
                  if (!gate.current) {
                    gate.current = true;
                    send.mutate();
                  }
                }}
              >
                {send.isPending ? 'Отправляем…' : 'Отправить клиенту'}
                <Icon name="arrow-right" size={20} />
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={pending}
                onClick={() => setPreview(false)}
              >
                Изменить
              </Button>
            </>
          ) : (
            <>
              <label className="field">
                Клиент получит этот ответ
                <textarea
                  className="ui-input"
                  value={message}
                  rows={3}
                  maxLength={2000}
                  onChange={(e) => setMessage(e.target.value)}
                />
              </label>
              {task ? (
                <>
                  <label className="field">
                    Задание клиенту
                    <textarea
                      rows={2}
                      className="ui-input"
                      value={title}
                      maxLength={240}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    Срок · {formatTimeZoneLabel(zone)}
                    <input
                      type="datetime-local"
                      className="ui-input"
                      value={due}
                      onChange={(e) => setDue(e.target.value)}
                    />
                  </label>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={rir}
                      onChange={(e) => {
                        setRir(e.target.checked);
                        setTarget(null);
                      }}
                    />
                    Сверить запас в последнем рабочем подходе
                  </label>
                  {rir && (
                    <label className="field">
                      Упражнение из плана
                      <select
                        className="ui-input"
                        value={target?.id ?? ''}
                        onChange={(e) =>
                          setTarget(
                            options.data?.find((row) => row.id === Number(e.target.value)) ?? null,
                          )
                        }
                      >
                        <option value="">
                          {options.isPending
                            ? 'Загружаем…'
                            : options.isError
                              ? 'План недоступен'
                              : options.data?.length
                                ? 'Выберите упражнение'
                                : 'Нет подходящих упражнений'}
                        </option>
                        {!options.isError &&
                          options.data?.map((row) => (
                            <option key={row.id} value={row.id}>
                              {row.title} · {day(row.scheduled_date)} · {row.workout_title} · №
                              {row.position}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  <Button type="button" variant="ghost" onClick={removeTask}>
                    Убрать задание
                  </Button>
                </>
              ) : (
                <Button type="button" variant="secondary" onClick={() => setTask(true)}>
                  <Icon name="plus" size={20} />
                  Добавить задание
                </Button>
              )}
              <Button
                type="button"
                disabled={pending || !message.trim() || changed}
                onClick={() => {
                  if (task && (!title.trim() || !due)) {
                    setError('Укажите задание и срок вместе');
                    return;
                  }
                  if (
                    rir &&
                    (!target ||
                      options.isError ||
                      !options.data?.some(
                        (row) => row.id === target.id && row.exercise_id === target.exercise_id,
                      ))
                  ) {
                    setError('Выберите упражнение из плана');
                    return;
                  }
                  setError('');
                  setPreview(true);
                }}
              >
                Проверить ответ
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setMessage('');
                  setVersion(undefined);
                  removeTask();
                  close(1);
                }}
              >
                Отменить
              </Button>
            </>
          ))}
        {changed && reply && (
          <>
            <p role="alert">Итог обновлён. Черновик остался в форме.</p>
            <Button
              type="button"
              disabled={pending}
              variant="secondary"
              onClick={() => {
                setVersion(r.reviewed_at ?? null);
                setPreview(false);
              }}
            >
              Вернуться к черновику
            </Button>
          </>
        )}
        {error && mode !== 'note' && <p role="alert">{error}</p>}
        {!reply && children}
      </div>
    </>
  );
}
