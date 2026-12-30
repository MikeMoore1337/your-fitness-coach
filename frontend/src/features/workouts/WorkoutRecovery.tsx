import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api/client';
import type {
  WorkoutRecoveryApply,
  WorkoutRecoveryPreview,
  WorkoutRecoveryRequest,
  WorkoutScheduleItem,
  ApiSchemas,
} from '../../shared/api/types';
import { dateInputValue, formatCalendarDate } from '../../shared/dateTime';
import { workoutStatusLabel } from '../../shared/statusLabels';
import { Badge, Button, CloseIcon, Field, IconButton, Select } from '../../shared/ui/common';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { DateInput, TimeInput } from '../../shared/ui/PickerInput';
import { useModalA11y } from '../../shared/ui/useModalA11y';

type RecoveryAction = WorkoutRecoveryRequest['action'] | 'swap';
type SwapRequest = ApiSchemas['WorkoutScheduleSwapRequest'];
type SwapPreview = ApiSchemas['WorkoutScheduleSwapPreviewResponse'];
type SwapApply = ApiSchemas['WorkoutScheduleSwapApplyResponse'];
type PreviewRequest =
  | { kind: 'recovery'; request: WorkoutRecoveryRequest; session: number }
  | { kind: 'swap'; request: SwapRequest; session: number };
type SchedulePreview =
  | {
      kind: 'recovery';
      request: WorkoutRecoveryRequest;
      result: WorkoutRecoveryPreview;
      session: number;
    }
  | { kind: 'swap'; request: SwapRequest; result: SwapPreview; session: number };

function formatDate(value: string): string {
  return formatCalendarDate(value, {
    day: 'numeric',
    month: 'short',
    weekday: 'short',
  });
}

function scheduleText(item: WorkoutScheduleItem): string {
  return `${formatDate(item.scheduled_date)}${item.scheduled_time ? ` в ${item.scheduled_time.slice(0, 5)}` : ''}`;
}

export function WorkoutRecovery({
  workout,
  timeZone,
  open: controlledOpen,
  onOpenChange,
  hideTrigger = false,
  fullWidth = false,
  triggerLabel,
  onApplied,
}: {
  workout: WorkoutScheduleItem;
  timeZone?: string | null;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  hideTrigger?: boolean;
  fullWidth?: boolean;
  triggerLabel?: string;
  onApplied?: () => void;
}) {
  const { toast } = useFeedback();
  const queryClient = useQueryClient();
  const titleId = useId();
  const descriptionId = useId();
  const minDate = dateInputValue(new Date(), timeZone || 'UTC');
  const [internalOpen, setInternalOpen] = useState(false);
  const [action, setAction] = useState<RecoveryAction>('move');
  const [scheduledDate, setScheduledDate] = useState(() =>
    workout.scheduled_date < minDate ? minDate : workout.scheduled_date,
  );
  const [scheduledTime, setScheduledTime] = useState(workout.scheduled_time?.slice(0, 5) ?? '');
  const [preview, setPreview] = useState<SchedulePreview | null>(null);
  const [otherId, setOtherId] = useState('');
  const session = useRef(0);
  useEffect(
    () => () => {
      session.current += 1;
    },
    [],
  );
  const [error, setError] = useState<string | null>(null);
  const isOpen = controlledOpen ?? internalOpen;
  const canSwap = workout.status === 'planned' && workout.scheduled_date >= minDate;
  const candidates = useQuery({
    queryKey: ['workout', 'schedule-swap-candidates', workout.id],
    queryFn: () =>
      api<WorkoutScheduleItem[]>(`/api/v1/workouts/${workout.id}/schedule/swap/candidates`),
    enabled: isOpen && action === 'swap' && canSwap,
    staleTime: 0,
    retry: false,
  });
  const selectedOther = candidates.data?.find((item) => String(item.id) === otherId);
  const setOpen = (next: boolean) => {
    session.current += 1;
    if (next) {
      setAction('move');
      setScheduledDate(workout.scheduled_date < minDate ? minDate : workout.scheduled_date);
      setScheduledTime(workout.scheduled_time?.slice(0, 5) ?? '');
      setPreview(null);
      setOtherId('');
      setError(null);
    }
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };
  const panelRef = useModalA11y<HTMLDivElement>(
    isOpen,
    () => setOpen(false),
    '.workout-adaptation-dialog__close',
  );

  const buildRequest = (
    recoveryAction: WorkoutRecoveryRequest['action'],
  ): WorkoutRecoveryRequest => ({
    action: recoveryAction,
    expected_scheduled_date: workout.scheduled_date,
    expected_scheduled_time: workout.scheduled_time ?? null,
    scheduled_date: recoveryAction === 'move' ? scheduledDate : null,
    scheduled_time: recoveryAction === 'move' ? scheduledTime || null : null,
  });

  const previewMutation = useMutation({
    mutationFn: async (input: PreviewRequest): Promise<SchedulePreview> => {
      if (input.kind === 'swap') {
        const result = await api<SwapPreview>(
          `/api/v1/workouts/${workout.id}/schedule/swap/preview`,
          {
            method: 'POST',
            body: input.request,
          },
        );
        return { ...input, result };
      }
      const result = await api<WorkoutRecoveryPreview>(
        `/api/v1/workouts/${workout.id}/recovery/preview`,
        {
          method: 'POST',
          body: input.request,
        },
      );
      if (
        result.workout?.id !== workout.id ||
        result.action !== input.request.action ||
        result.workout.scheduled_date !== input.request.expected_scheduled_date ||
        (result.workout.scheduled_time ?? null) !== (input.request.expected_scheduled_time ?? null)
      ) {
        throw new Error('Проверьте тренировку. Данные предпросмотра не совпадают с выбором.');
      }
      return { ...input, result };
    },
    onSuccess: (result) => {
      if (result.session !== session.current) return;
      setPreview(result);
      setError(null);
    },
    onError: (reason, input) => {
      if (input.session !== session.current) return;
      setPreview(null);
      if (input.kind === 'swap' && reason instanceof ApiError && reason.status === 409) {
        void candidates.refetch();
      }
      setError((reason as Error).message);
    },
  });
  const applyMutation = useMutation({
    mutationFn: async (input: SchedulePreview): Promise<WorkoutRecoveryApply | SwapApply> => {
      if (input.kind === 'swap') {
        return api<SwapApply>(`/api/v1/workouts/${workout.id}/schedule/swap/apply`, {
          method: 'POST',
          body: { ...input.request, preview_token: input.result.preview_token },
        });
      }
      if (input.result.workout.id !== workout.id) throw new Error('Проверьте тренировку ещё раз.');
      const result = await api<WorkoutRecoveryApply>(
        `/api/v1/workouts/${workout.id}/recovery/apply`,
        {
          method: 'POST',
          body: { ...input.request, preview_token: input.result.preview_token },
        },
      );
      if (result.workout?.id !== workout.id)
        throw new Error('Не удалось подтвердить результат. Проверьте расписание.');
      return result;
    },
    onSuccess: async (_result, input) => {
      if (input.session === session.current) {
        setOpen(false);
        setPreview(null);
        setError(null);
        onApplied?.();
        toast(
          input.kind === 'swap'
            ? 'Обмен выполнен. Расписание обновлено'
            : input.request.action === 'move'
              ? 'Тренировка перенесена'
              : 'Тренировка отмечена пропущенной',
        );
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workout'] }),
        queryClient.invalidateQueries({ queryKey: ['progress'] }),
        queryClient.invalidateQueries({ queryKey: ['weekly-check-ins'] }),
        queryClient.invalidateQueries({ queryKey: ['assigned-program'] }),
      ]);
    },
    onError: (reason, input) => {
      if (input.session !== session.current) return;
      if (reason instanceof ApiError && reason.status === 409) {
        setPreview(null);
        if (input.kind === 'swap') void candidates.refetch();
        setError(
          input.kind === 'swap'
            ? 'Расписание уже изменилось. Сформируйте новый предпросмотр перед подтверждением.'
            : 'Расписание уже изменилось. Обновите варианты перед применением.',
        );
        return;
      }
      setError((reason as Error).message);
    },
  });

  const requestPreview = () => {
    setError(null);
    setPreview(null);
    if (action === 'swap') {
      if (selectedOther && !candidates.error && !candidates.isFetching)
        previewMutation.mutate({
          kind: 'swap',
          request: { other_workout_id: selectedOther.id },
          session: session.current,
        });
    } else {
      previewMutation.mutate({
        kind: 'recovery',
        request: buildRequest(action),
        session: session.current,
      });
    }
  };
  const busy = previewMutation.isPending || applyMutation.isPending;
  const recoveryPreview = preview?.kind === 'recovery' ? preview.result : null;
  const swapPreview = preview?.kind === 'swap' ? preview.result : null;
  const swapPreviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!swapPreview || !isOpen) return;
    swapPreviewHeading.current?.focus({ preventScroll: true });
    swapPreviewHeading.current?.scrollIntoView?.({ block: 'start' });
  }, [swapPreview, isOpen]);

  return (
    <>
      {!hideTrigger && (
        <Button
          fullWidth={fullWidth}
          type="button"
          variant="secondary"
          onClick={() => setOpen(true)}
        >
          {triggerLabel ||
            (workout.status === 'missed' ? 'Вернуться к тренировке' : 'Изменить план')}
        </Button>
      )}

      {hideTrigger && (
        <section
          className="today-recovery-card semantic-card semantic-card--action"
          aria-labelledby={`${titleId}-summary`}
        >
          <Badge tone="warning">Нужно решить</Badge>
          <h2 id={`${titleId}-summary`}>Тренировка осталась невыполненной</h2>
          <p>
            {workout.title} · {scheduleText(workout)}. Посмотрите изменения и выберите новый день
            или явно отметьте тренировку пропущенной. Остальные тренировки и программа не изменятся.
          </p>
        </section>
      )}

      {isOpen &&
        createPortal(
          <div
            className="modal app-section--design-v2 workout-recovery-dialog workout-adaptation-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            aria-describedby={descriptionId}
          >
            <button
              className="modal__backdrop"
              type="button"
              aria-label="Закрыть восстановление расписания"
              onClick={() => setOpen(false)}
            />
            <div
              className="modal__panel workout-recovery-dialog__panel workout-adaptation-dialog__panel"
              ref={panelRef}
              tabIndex={-1}
            >
              <header className="workout-recovery-dialog__header workout-adaptation-dialog__header">
                <div>
                  <span className="eyebrow">Сначала — предпросмотр изменений</span>
                  <h2 id={titleId}>{action === 'swap' ? 'Изменить план' : 'Восстановить план'}</h2>
                  <p id={descriptionId}>
                    До подтверждения расписание и история не меняются. После подтверждения
                    применится только выбранное действие.
                  </p>
                </div>
                <IconButton
                  className="workout-recovery-dialog__close workout-adaptation-dialog__close"
                  type="button"
                  aria-label="Закрыть восстановление расписания"
                  onClick={() => setOpen(false)}
                >
                  <CloseIcon />
                </IconButton>
              </header>

              <div className="workout-recovery-dialog__body workout-adaptation-dialog__body">
                <p>
                  <strong>{workout.title}</strong> · {scheduleText(workout)} ·{' '}
                  {workoutStatusLabel(workout.status)}
                </p>
                <Field label="Что сделать с этой тренировкой" labelFor={`${titleId}-action`}>
                  <Select
                    id={`${titleId}-action`}
                    value={action}
                    disabled={busy}
                    onChange={(event) => {
                      setAction(event.target.value as RecoveryAction);
                      setPreview(null);
                      setError(null);
                    }}
                  >
                    <option value="move">Перенести на другой день</option>
                    {canSwap && <option value="swap">Обменять даты двух тренировок</option>}
                    <option value="skip">Отметить как пропущенную</option>
                  </Select>
                </Field>
                {action === 'move' && (
                  <div className="workout-recovery-dialog__date-fields adaptation-choice-grid">
                    <Field label="Новая дата" labelFor={`${titleId}-date`}>
                      <DateInput
                        id={`${titleId}-date`}
                        min={minDate}
                        value={scheduledDate}
                        disabled={busy}
                        onChange={(event) => {
                          setScheduledDate(event.target.value);
                          setPreview(null);
                        }}
                        required
                      />
                    </Field>
                    <Field label="Время" labelFor={`${titleId}-time`}>
                      <TimeInput
                        id={`${titleId}-time`}
                        value={scheduledTime}
                        disabled={busy}
                        onChange={(event) => {
                          setScheduledTime(event.target.value);
                          setPreview(null);
                        }}
                      />
                    </Field>
                  </div>
                )}

                {action === 'swap' && (
                  <>
                    {candidates.isFetching ? (
                      <p role="status">Ищем доступные тренировки…</p>
                    ) : candidates.error ? (
                      <div className="today-inline-state" role="alert">
                        <p>Не удалось загрузить доступные тренировки.</p>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void candidates.refetch()}
                        >
                          Повторить
                        </Button>
                      </div>
                    ) : !candidates.data?.length ? (
                      <p className="today-inline-state">
                        Нет доступной пары. Обмен возможен для двух будущих тренировок без
                        записанных результатов в одной неделе и одном блоке.
                      </p>
                    ) : (
                      <Field
                        label="С какой тренировкой обменять"
                        labelFor={`${titleId}-swap-target`}
                      >
                        <Select
                          id={`${titleId}-swap-target`}
                          value={selectedOther ? otherId : ''}
                          disabled={busy}
                          onChange={(event) => {
                            setOtherId(event.target.value);
                            setPreview(null);
                            setError(null);
                          }}
                        >
                          <option value="">Выберите тренировку</option>
                          {candidates.data.map((item) => (
                            <option key={item.id} value={item.id}>
                              {item.title} · {scheduleText(item)}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    )}
                    {!preview && selectedOther && (
                      <p>Предпросмотр покажет изменение даты и времени обеих тренировок.</p>
                    )}
                  </>
                )}

                {error && (
                  <p className="today-inline-state adaptation-inline-error" role="alert">
                    {error}
                  </p>
                )}

                {recoveryPreview && (
                  <section
                    className="workout-recovery-preview adaptation-preview"
                    aria-live="polite"
                    aria-labelledby={`${titleId}-preview`}
                  >
                    <span className="eyebrow">Предпросмотр</span>
                    <h3 id={`${titleId}-preview`}>
                      {recoveryPreview.status === 'preview'
                        ? 'Что изменится'
                        : 'План остаётся прежним'}
                    </h3>
                    <p>{recoveryPreview.message}</p>
                    {recoveryPreview.changes.map((change) => (
                      <p key={change.kind}>
                        {change.kind === 'moved'
                          ? `${formatDate(change.from_scheduled_date)} → ${change.to_scheduled_date ? formatDate(change.to_scheduled_date) : '—'}`
                          : `Будет отмечена как пропущенная: ${formatDate(change.from_scheduled_date)}`}
                      </p>
                    ))}
                    {recoveryPreview.remaining_workouts.length > 0 && (
                      <div>
                        <strong>Что останется в плане</strong>
                        <ul>
                          {recoveryPreview.remaining_workouts.slice(0, 3).map((item) => (
                            <li key={item.id}>
                              {item.title} · {scheduleText(item)}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </section>
                )}
                {swapPreview && (
                  <section
                    className="workout-recovery-preview adaptation-preview"
                    aria-live="polite"
                    aria-labelledby={`${titleId}-swap-preview`}
                  >
                    <h3 id={`${titleId}-swap-preview`} ref={swapPreviewHeading} tabIndex={-1}>
                      До и после
                    </h3>
                    {swapPreview.before.map((before) => {
                      const after = swapPreview.after.find((item) => item.id === before.id);
                      return after ? (
                        <div className="workout-swap-row" key={before.id}>
                          <strong>{before.title}</strong>
                          <div className="workout-swap-row__dates">
                            <div>
                              <small>Было</small>
                              <strong>{scheduleText(before)}</strong>
                            </div>
                            <div>
                              <small>Будет</small>
                              <strong>{scheduleText(after)}</strong>
                            </div>
                          </div>
                        </div>
                      ) : null;
                    })}
                    {swapPreview.warnings.length > 0 && (
                      <div className="workout-swap-warning">
                        <strong>Оборудование</strong>
                        {swapPreview.warnings.map((warning) => (
                          <p key={warning}>{warning}</p>
                        ))}
                      </div>
                    )}
                    <p>
                      До подтверждения расписание не меняется. Состав и результаты тренировок
                      сохраняются.
                    </p>
                  </section>
                )}
              </div>

              <footer className="workout-recovery-dialog__footer workout-adaptation-dialog__footer">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={applyMutation.isPending}
                  onClick={() => setOpen(false)}
                >
                  Отмена
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={
                    busy ||
                    (action === 'swap' &&
                      (!selectedOther || candidates.isFetching || Boolean(candidates.error)))
                  }
                  onClick={requestPreview}
                >
                  {previewMutation.isPending
                    ? 'Проверяем…'
                    : preview
                      ? 'Обновить варианты'
                      : action === 'swap'
                        ? 'Предпросмотр обмена'
                        : 'Показать изменения'}
                </Button>
                {preview &&
                  (swapPreview ||
                    (recoveryPreview?.status === 'preview' && recoveryPreview.preview_token)) && (
                    <Button
                      type="button"
                      disabled={busy}
                      onClick={() => applyMutation.mutate(preview)}
                    >
                      {applyMutation.isPending
                        ? 'Применяем…'
                        : swapPreview
                          ? 'Подтвердить обмен'
                          : 'Подтвердить'}
                    </Button>
                  )}
              </footer>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
