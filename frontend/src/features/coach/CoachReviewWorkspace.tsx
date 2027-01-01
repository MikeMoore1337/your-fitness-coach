import { PreviousAssignment } from './PreviousAssignment';
import { WeeklyReviewActions } from './WeeklyReviewActions';
import { observeAssistance } from '../../shared/analytics/assistance';
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { AppLink } from '../../shared/navigation/router';
import { api, ApiError } from '../../shared/api/client';
import type {
  CoachCheckInReviewItem,
  CoachReviewWorkspace,
  CoachTask,
} from '../../shared/api/types';
import { queryKeys } from '../../shared/queryKeys';
import { formatTimeZoneLabel } from '../../shared/dateTime';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import {
  Badge,
  Button,
  Card,
  DisclosureIcon,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../shared/ui/common';

function randomKey(prefix: string): string {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random()}`;
  return `${prefix}-${id}`;
}

function dateLabel(value: string | null | undefined): string {
  if (!value) return 'Нет данных';
  return new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function dateTimeLabel(value: string): string {
  return new Date(value).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function valueLabel(value: number | null | undefined, suffix = ''): string {
  return value == null ? 'Нет данных' : `${value}${suffix}`;
}

function countLabel(value?: number | null, total?: number | null) {
  if (value == null && total == null) return 'Нет данных';
  return `${value ?? '—'}/${total ?? '—'}`;
}

function WeeklyFacts({ data }: { data: CoachReviewWorkspace }) {
  const { training_actuals: training, nutrition } = data;
  const samples = nutrition.sample_days;
  return (
    <div className="client-review-facts" data-testid="weekly-report-facts">
      <span>
        Занятия<strong>{countLabel(training.completed_workouts, training.planned_workouts)}</strong>
      </span>
      <span>
        Подходы<strong>{countLabel(training.performed_sets, training.planned_sets)}</strong>
      </span>
      {(training.warmup_sets ?? 0) > 0 && (
        <span className="client-review-facts__row">
          В том числе разминочных — {training.warmup_sets}
        </span>
      )}
      {(training.additional_sets ?? 0) > 0 && (
        <span className="client-review-facts__row">
          В том числе дополнительных — {training.additional_sets}
        </span>
      )}
      <span>
        Нагрузка<strong>{valueLabel(training.training_load, ' из 5')}</strong>
      </span>
      <span>
        Восстановление<strong>{valueLabel(training.recovery, ' из 5')}</strong>
      </span>
      {samples && (
        <div
          className="client-review-facts__row client-review-facts__nutrition"
          role="group"
          aria-label="Дни с записями о питании"
        >
          <span>
            Ккал<strong>{countLabel(samples.calories, nutrition.eligible_days)} дн.</strong>
          </span>
          <span>
            Белок<strong>{countLabel(samples.protein_g, nutrition.eligible_days)} дн.</strong>
          </span>
          <span>
            Жиры<strong>{countLabel(samples.fat_g, nutrition.eligible_days)} дн.</strong>
          </span>
          <span>
            Углеводы<strong>{countLabel(samples.carbs_g, nutrition.eligible_days)} дн.</strong>
          </span>
        </div>
      )}
    </div>
  );
}

export function weeklyDraft(data: CoachReviewWorkspace) {
  const { completed_workouts: done, planned_workouts: planned } = data.training_actuals;
  const days = data.nutrition.observed_days;
  const logged = data.nutrition.logged_days;
  const names = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
  const missing = data.nutrition.missing_weekdays?.map((day) => names[day]);
  const delta = data.measurements.weight_change_kg;
  return [
    done == null
      ? 'Нет данных о завершённых тренировках.'
      : 'За неделю завершено тренировок: ' + done + '.',
    planned == null ? 'План тренировок не указан.' : 'По плану: ' + planned + '.',
    days != null
      ? 'Дней с записями питания: ' + days + '.'
      : logged == null
        ? 'Нет данных о питании.'
        : 'Дней с полными данными о питании: ' + logged + '.',
    missing?.length ? 'Без записей: ' + missing.join(', ') + '.' : '',
    data.training_actuals.volume_kg == null
      ? ''
      : 'Объём тренировок — ' + data.training_actuals.volume_kg + ' кг.',
    data.progression_facts.new_personal_records
      ? 'Новых личных рекордов — ' + data.progression_facts.new_personal_records + '.'
      : '',
    delta == null
      ? ''
      : delta === 0
        ? 'Вес не изменился.'
        : (delta < 0 ? 'Вес снизился на ' : 'Вес увеличился на ') +
          String(Math.abs(delta)).replace('.', ',') +
          ' кг.',
    missing?.length
      ? 'Давайте уточним питание за эти дни.'
      : !missing && (logged == null || logged < 7)
        ? 'Давайте уточним, за какие дни не хватает записей о питании.'
        : '',
  ]
    .filter(Boolean)
    .join(' ');
}

function statusLabel(state: CoachReviewWorkspace['state']): string {
  return state === 'available'
    ? 'Данные собраны'
    : state === 'partial'
      ? 'Часть данных недоступна'
      : 'Данных пока нет';
}

function taskStateLabel(task: CoachTask): string {
  return task.state === 'completed' ? 'Подтверждено' : 'Открыто';
}

function FactGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="coach-review-workspace__group">
      <h3>{title}</h3>
      <dl>{children}</dl>
    </section>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function CoachReviewWorkspace({
  clientId,
  checkInId,
  timezone,
  enabled = true,
}: {
  clientId: number;
  checkInId?: number;
  timezone?: string | null;
  enabled?: boolean;
}) {
  const workspace = useQuery<CoachReviewWorkspace>({
    queryKey: [...queryKeys.trainer.clientReviewWorkspace(clientId), checkInId ?? 'latest'],
    queryFn: ({ signal }) =>
      api<CoachReviewWorkspace>(
        `/api/v1/coach/clients/${clientId}/review-workspace${checkInId ? `?check_in_id=${checkInId}` : ''}`,
        { signal },
      ),
    enabled,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    staleTime: 0,
    retry: false,
  });

  if (!enabled) return null;
  if (workspace.isPending || !workspace.isFetchedAfterMount)
    return <LoadingState label="Собираем рабочее место проверки…" />;
  const data = workspace.data;
  if (
    workspace.error ||
    !data ||
    data.client_id !== clientId ||
    (checkInId && data.current_check_in?.id !== checkInId)
  ) {
    return (
      <>
        <ErrorState
          message={
            checkInId
              ? 'Анкета недоступна. Вернитесь к списку и выберите другую.'
              : 'Рабочее место проверки временно недоступно. Остальные данные клиента продолжают работать.'
          }
          retry={() => void workspace.refetch()}
        />
        <AppLink to="/coach">К событиям</AppLink>
      </>
    );
  }
  return (
    <ReviewContent
      key={`${data.actions.relationship_id}:${clientId}:${checkInId ?? 'latest'}:${data.current_check_in?.id ?? 'none'}`}
      data={data}
      workspace={workspace}
      checkInId={checkInId}
      timezone={timezone || 'Europe/Moscow'}
    />
  );
}

function ReviewContent({
  data,
  workspace,
  checkInId,
  timezone,
}: {
  data: CoachReviewWorkspace;
  workspace: Pick<UseQueryResult<CoachReviewWorkspace>, 'refetch' | 'isFetching'>;
  checkInId?: number;
  timezone: string;
}) {
  const clientId = data.client_id;
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const queryClient = useQueryClient();
  const { toast } = useFeedback();
  const [draft, setDraft] = useState<{ text: string; reviewedAt: string | null } | null>(null);
  const response = draft?.text ?? data.actions.review_response ?? '';
  const [followUpTitle, setFollowUpTitle] = useState('');
  const [followUpDueAt, setFollowUpDueAt] = useState('');
  const followUpTitleRef = useRef<HTMLInputElement>(null);
  const followUpDueRef = useRef<HTMLInputElement>(null);
  const followUpErrorId = useId();
  const [followUpError, setFollowUpError] = useState<{
    field: 'title' | 'due';
    message: string;
  } | null>(null);
  const showFollowUpError = (field: 'title' | 'due', message: string) => {
    setFollowUpError({ field, message });
    const input = field === 'title' ? followUpTitleRef.current : followUpDueRef.current;
    const details = input?.closest('details');
    if (details) details.open = true;
    input?.focus();
  };
  const [proposalReason, setProposalReason] = useState('');
  const [proposalDueAt, setProposalDueAt] = useState('');
  const [nextReviewDueAt, setNextReviewDueAt] = useState('');

  const generated = useRef<{ client: number; checkIn: number | undefined; text: string } | null>(
    null,
  );
  const editVersion = useRef(0);
  const currentId = data.current_check_in?.id;
  const setResponse = (text: string) => {
    editVersion.current++;
    setDraft({ text, reviewedAt: draft ? draft.reviewedAt : (data.actions.reviewed_at ?? null) });
  };
  const submitting = useRef(false);
  const reviewMutation = useMutation({
    onSettled: () => {
      submitting.current = false;
    },
    mutationFn: async ({
      task,
      noteOnly,
    }: {
      task: { title: string; dueAt: string } | null;
      noteOnly: boolean;
    }) => {
      const updated = await workspace.refetch();
      if (
        !active.current ||
        updated.error ||
        !updated.data ||
        updated.data.client_id !== clientId ||
        updated.data.current_check_in?.id !== currentId ||
        updated.data.actions.relationship_id !== data.actions.relationship_id ||
        updated.data.selected_check_in_note !== data.selected_check_in_note ||
        weeklyDraft(updated.data) !== weeklyDraft(data)
      ) {
        throw new Error('Доступ или данные недели изменились. Проверьте итог ещё раз.');
      }
      const checkIn = updated.data.current_check_in;
      if (!checkIn) throw new Error('Нет недельного итога для проверки');
      const result = await api<CoachCheckInReviewItem>(
        `/api/v1/coach/check-ins/${checkIn.id}/review`,
        {
          method: 'POST',
          body: {
            client_id: clientId,
            ...(data.actions.relationship_id && {
              expected_relationship_id: data.actions.relationship_id,
            }),
            ...(noteOnly && { save_note_only: true }),
            ...(draft && {
              response: draft.text.trim() || null,
              expected_reviewed_at: draft.reviewedAt,
            }),
            ...(task && {
              follow_up_title: task.title,
              follow_up_due_at: task.dueAt,
              follow_up_timezone: timezone,
            }),
          },
        },
      );
      if (
        task &&
        (result.follow_up?.client_id !== clientId ||
          result.follow_up.source_kind !== 'weekly_check_in' ||
          result.follow_up.source_id !== checkIn.id)
      ) {
        throw new Error('Не удалось подтвердить создание задачи. Проверьте список задач.');
      }
    },
    onSuccess: async (_, { noteOnly }) => {
      if (generated.current?.client === clientId && generated.current.checkIn === currentId) {
        observeAssistance(
          'report',
          generated.current.text === response ? 'confirmed' : 'corrected',
        );
        generated.current = null;
      }
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.trainer.clientReviewWorkspace(clientId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.checkInReviews('pending') }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.checkInReviews('reviewed') }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.attention }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.inbox }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.tasks }),
      ]);
      if (active.current) {
        setDraft(null);
        if (!noteOnly) {
          setFollowUpTitle('');
          setFollowUpDueAt('');
          setFollowUpError(null);
        }
        toast(noteOnly ? 'Заметка сохранена' : 'Проверка недельного итога сохранена');
      }
    },
    onError: (error, { task }) => {
      if (!active.current) return;
      if (task && error instanceof ApiError && error.status === 422) {
        showFollowUpError('due', 'Проверьте дату и время задачи в выбранном часовом поясе.');
        return;
      }
      if (error instanceof ApiError && error.status === 409) void workspace.refetch();
      if (error instanceof ApiError && [403, 404].includes(error.status)) {
        void queryClient.resetQueries({
          queryKey: queryKeys.trainer.clientReviewWorkspace(clientId),
        });
      }
      toast(error instanceof Error ? error.message : 'Не удалось сохранить проверку', 'error');
    },
  });

  const submitReview = (skipTask = false, noteOnly = false) => {
    if (submitting.current) return;
    const title = followUpTitle.trim();
    const invalidDate = followUpDueRef.current?.validity.valid === false;
    if (!skipTask && !title && (followUpTitle || followUpDueAt || invalidDate)) {
      showFollowUpError('title', 'Укажите, что проверить позже.');
    } else if (!skipTask && (invalidDate || (title && !followUpDueAt))) {
      showFollowUpError('due', 'Укажите дату и время задачи.');
    } else {
      submitting.current = true;
      reviewMutation.mutate({
        task: !skipTask && title ? { title, dueAt: followUpDueAt } : null,
        noteOnly,
      });
    }
  };

  const taskMutation = useMutation({
    mutationFn: ({
      kind,
      title,
      dueAt,
      reason,
      sourceKind,
      sourceId,
    }: {
      kind: CoachTask['kind'];
      title: string;
      dueAt: string;
      reason: string;
      sourceKind: CoachTask['source_kind'];
      sourceId: number;
    }) =>
      api<CoachTask>('/api/v1/coach/tasks', {
        method: 'POST',
        headers: { 'Idempotency-Key': randomKey('review-workspace') },
        body: {
          client_id: clientId,
          title,
          due_at: dueAt,
          timezone,
          kind,
          source_kind: sourceKind,
          source_id: sourceId,
          reason,
        },
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.trainer.clientReviewWorkspace(clientId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.tasks }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.inbox }),
      ]);
      toast('Действие тренера зафиксировано');
    },
    onError: (error) =>
      toast(error instanceof Error ? error.message : 'Не удалось зафиксировать действие', 'error'),
  });

  const confirmMutation = useMutation({
    mutationFn: (taskId: number) =>
      api<CoachTask>(`/api/v1/coach/tasks/${taskId}/state`, {
        method: 'PATCH',
        body: { state: 'completed' },
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.trainer.clientReviewWorkspace(clientId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.tasks }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.inbox }),
      ]);
      toast('Предложение отмечено подтверждённым');
    },
    onError: (error) =>
      toast(error instanceof Error ? error.message : 'Не удалось подтвердить предложение', 'error'),
  });

  const current = data.current_check_in;
  const previous = data.previous_check_in;
  const meaningfulChanges = data.meaningful_changes ?? [];
  const privateNotes = data.private_notes ?? [];
  const programProposals = data.actions.program_proposals ?? [];
  const nextReviews = data.actions.next_reviews ?? [];
  const actionPending =
    workspace.isFetching ||
    reviewMutation.isPending ||
    taskMutation.isPending ||
    confirmMutation.isPending;

  return (
    <section
      className="coach-review-workspace coach-review-workspace--client"
      data-testid="coach-review-workspace"
      data-focused={!!checkInId}
    >
      <Card
        className="coach-review-workspace__intro"
        collapsible={false}
        title={checkInId ? 'Недельный отчёт' : 'Рабочее место проверки'}
        description={checkInId ? undefined : 'Итоги, факты и решения тренера'}
        actions={
          <Badge tone={data.state === 'available' ? 'success' : 'warning'}>
            {statusLabel(data.state)}
          </Badge>
        }
      >
        <div className="coach-review-workspace__check-ins">
          <span>Предыдущий итог: {previous ? dateLabel(previous.submitted_on) : 'нет'}</span>
          {checkInId && current ? (
            <span>
              Выбранная неделя{' '}
              {new Intl.DateTimeFormat('ru-RU', {
                day: 'numeric',
                month: 'short',
                year: 'numeric',
              }).formatRange(
                new Date(current.week_start + 'T12:00:00'),
                new Date(current.week_end + 'T12:00:00'),
              )}
            </span>
          ) : (
            <span>Текущий итог: {current ? dateLabel(current.submitted_on) : 'нет'}</span>
          )}
          {checkInId &&
            current?.period_start &&
            current.period_end &&
            (current.period_start !== current.week_start ||
              current.period_end !== current.week_end) && (
              <span>
                Данные за период {dateLabel(current.period_start)} — {dateLabel(current.period_end)}
              </span>
            )}
          <span>
            {data.actions.review_status === 'reviewed'
              ? 'Проверен'
              : current
                ? 'Ожидает проверки'
                : 'Нет итога'}
          </span>
        </div>

        {checkInId && data.selected_check_in_note && (
          <div className="client-note">
            <strong>Комментарий клиента</strong>
            <p className="coach-weekly-check-in__note">{data.selected_check_in_note}</p>
          </div>
        )}
        {checkInId && current && <WeeklyFacts data={data} />}
        {current ? (
          <div className="coach-review-workspace__action-form">
            <WeeklyReviewActions
              previous={
                checkInId &&
                current &&
                data.actions.relationship_id && (
                  <PreviousAssignment
                    clientId={clientId}
                    checkInId={current.id}
                    relationshipId={data.actions.relationship_id}
                  />
                )
              }
              recipient={{
                client_id: clientId,
                client_name: data.client_name,
                check_in_id: current.id,
                week_start: current.week_start,
                week_end: current.week_end,
                relationship_id: data.actions.relationship_id,
                reviewed_at: data.actions.reviewed_at,
                shared_feedback: data.actions.shared_feedback,
              }}
              zone={timezone}
              busy={actionPending}
              onCancelNote={() => {
                if (generated.current) observeAssistance('report', 'cancelled');
                generated.current = null;
                editVersion.current++;
                setDraft(null);
              }}
              note={
                <>
                  {!response && (
                    <Button
                      variant="secondary"
                      type="button"
                      disabled={actionPending}
                      onClick={async () => {
                        const version = editVersion.current;
                        const result = await workspace.refetch();
                        if (!active.current || version !== editVersion.current) return;
                        const facts = result.data;
                        if (
                          result.error ||
                          !facts ||
                          facts.client_id !== clientId ||
                          facts.current_check_in?.id !== current.id
                        ) {
                          setDraft(null);
                          toast('Недельный итог изменился или доступ отозван', 'error');
                          return;
                        }
                        generated.current = {
                          client: clientId,
                          checkIn: currentId,
                          text: weeklyDraft(facts),
                        };
                        observeAssistance('report', 'preview');
                        setResponse(weeklyDraft(facts));
                      }}
                    >
                      Подготовить черновик
                    </Button>
                  )}
                  <label className="field">
                    <span>Эту запись видите только вы</span>
                    <textarea
                      className="ui-input"
                      maxLength={2000}
                      readOnly={reviewMutation.isPending}
                      onChange={(event) => setResponse(event.target.value)}
                      placeholder="Зафиксируйте следующий шаг…"
                      rows={3}
                      value={response}
                    />
                  </label>
                  {draft && !data.actions.relationship_id && (
                    <Button
                      disabled={reviewMutation.isPending}
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        if (
                          generated.current?.client === clientId &&
                          generated.current.checkIn === currentId
                        )
                          observeAssistance('report', 'cancelled');
                        generated.current = null;
                        editVersion.current++;
                        setDraft(null);
                      }}
                    >
                      Отклонить черновик
                    </Button>
                  )}
                  {draft && draft.reviewedAt !== (data.actions.reviewed_at ?? null) && (
                    <p role="alert">
                      Проверка обновлена. Ваш черновик остался в поле. Чтобы увидеть сохранённый
                      текст, отмените изменения.
                    </p>
                  )}
                  {data.actions.relationship_id && (
                    <>
                      <small>{draft ? 'Черновик' : response ? 'Сохранено' : ''}</small>
                      <Button
                        type="button"
                        disabled={!draft || actionPending}
                        onClick={() => submitReview(true, true)}
                      >
                        Сохранить заметку
                      </Button>
                    </>
                  )}
                </>
              }
            >
              <details open={data.actions.relationship_id === undefined || undefined}>
                <summary className="yfc-disclosure-summary">
                  Задача для меня
                  <DisclosureIcon />
                </summary>
                {data.actions.follow_up && !followUpTitle && !followUpDueAt && !followUpError ? (
                  <p>Задача к этому итогу уже создана. {data.actions.follow_up.title}</p>
                ) : (
                  <div className="coach-review-card__follow-up">
                    <label className="field">
                      <span>Что проверить позже (необязательно)</span>
                      <input
                        className="ui-input"
                        maxLength={240}
                        ref={followUpTitleRef}
                        readOnly={reviewMutation.isPending}
                        aria-invalid={followUpError?.field === 'title' || undefined}
                        aria-describedby={
                          followUpError?.field === 'title' ? followUpErrorId : undefined
                        }
                        onChange={(event) => {
                          setFollowUpTitle(event.target.value);
                          setFollowUpError(null);
                        }}
                        placeholder="Например, проверить следующую тренировку"
                        value={followUpTitle}
                      />
                    </label>
                    <label className="field">
                      <span>Срок · {formatTimeZoneLabel(timezone)}</span>
                      <input
                        className="ui-input"
                        ref={followUpDueRef}
                        readOnly={reviewMutation.isPending}
                        aria-invalid={followUpError?.field === 'due' || undefined}
                        aria-describedby={
                          followUpError?.field === 'due' ? followUpErrorId : undefined
                        }
                        onChange={(event) => {
                          setFollowUpDueAt(event.target.value);
                          setFollowUpError(null);
                        }}
                        type="datetime-local"
                        value={followUpDueAt}
                      />
                    </label>
                  </div>
                )}
                {followUpError && (
                  <>
                    <p id={followUpErrorId} className="coach-review-card__task-error" role="alert">
                      {followUpError.message}
                    </p>
                    <Button
                      disabled={actionPending}
                      variant="secondary"
                      type="button"
                      onClick={() => submitReview(true)}
                    >
                      Продолжить без задачи
                    </Button>
                  </>
                )}
              </details>
              <Button disabled={actionPending} onClick={() => submitReview()} type="button">
                {reviewMutation.isPending ? 'Сохраняем…' : 'Отметить итог проверенным'}
              </Button>
            </WeeklyReviewActions>
          </div>
        ) : (
          <EmptyState
            title="Недельного итога для проверки нет"
            text="Факты появятся после отправки клиентом."
          />
        )}
        <details open={!checkInId || undefined} className="client-review-more">
          <summary className="yfc-disclosure-summary">
            Факты, изменения и задачи
            <DisclosureIcon />
          </summary>
          <div className="coach-review-workspace__groups">
            <FactGroup title="Тренировочные факты">
              <Fact
                label="Завершено"
                value={valueLabel(data.training_actuals.completed_workouts, ' тренировок')}
              />
              <Fact
                label="План"
                value={valueLabel(data.training_actuals.planned_workouts, ' тренировок')}
              />
              <Fact
                label="Соблюдение плана"
                value={valueLabel(data.training_actuals.adherence_percent, '%')}
              />
              <Fact
                label="Нагрузка / восстановление"
                value={`${valueLabel(data.training_actuals.training_load, '/5')} · ${valueLabel(data.training_actuals.recovery, '/5')}`}
              />
            </FactGroup>
            <FactGroup title="Прогрессия">
              <Fact
                label="Объём"
                value={valueLabel(data.progression_facts.training_volume_kg, ' кг')}
              />
              <Fact
                label="Новые личные рекорды"
                value={valueLabel(data.progression_facts.new_personal_records)}
              />
            </FactGroup>
            <FactGroup title="Питание">
              <Fact label="Дни с дневником" value={valueLabel(data.nutrition.logged_days)} />
              <Fact label="Полные дни" value={valueLabel(data.nutrition.complete_days)} />
              <Fact
                label="Калории"
                value={`${valueLabel(data.nutrition.average_calories, ' ккал')} / цель ${valueLabel(data.nutrition.target_calories, ' ккал')}`}
              />
              <Fact
                label="Белок"
                value={`${valueLabel(data.nutrition.average_protein_g, ' г')} / цель ${valueLabel(data.nutrition.target_protein_g, ' г')}`}
              />
            </FactGroup>
            <FactGroup title="Замеры">
              <Fact label="Вес" value={valueLabel(data.measurements.weight_kg, ' кг')} />
              <Fact
                label="Изменение веса"
                value={valueLabel(data.measurements.weight_change_kg, ' кг')}
              />
              <Fact label="Талия" value={valueLabel(data.measurements.waist_cm, ' см')} />
              <Fact
                label="Последний замер"
                value={dateLabel(data.measurements.latest_measured_on)}
              />
            </FactGroup>
          </div>

          <section
            className="coach-review-workspace__changes"
            aria-labelledby="coach-review-workspace-changes-title"
          >
            <div className="coach-os-section-heading">
              <div>
                <span className="eyebrow">Сравнение с предыдущим итогом</span>
                <h3 id="coach-review-workspace-changes-title">Значимые изменения</h3>
              </div>
              <Badge>{meaningfulChanges.length}</Badge>
            </div>
            {!meaningfulChanges.length ? (
              <p className="muted">Сопоставимых изменений пока нет.</p>
            ) : (
              <div className="coach-review-workspace__change-list">
                {meaningfulChanges.map((change) => (
                  <div key={change.key}>
                    <span>{change.label}</span>
                    <strong>
                      {valueLabel(change.previous)} → {valueLabel(change.current)}
                    </strong>
                    <small>
                      {change.reason} · недельный итог · {dateLabel(change.occurred_at)}
                    </small>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="coach-review-workspace__program" aria-label="Текущая программа">
            <span className="eyebrow">Текущая программа</span>
            {data.current_program ? (
              <p>
                <strong>{data.current_program.title}</strong> ·{' '}
                {data.current_program.workouts_completed}/{data.current_program.workouts_total}{' '}
                тренировок · ревизия {data.current_program.current_revision_number}
              </p>
            ) : (
              <p className="muted">Активной программы нет.</p>
            )}
          </section>

          {privateNotes.length > 0 && (
            <section
              className="coach-review-workspace__private-notes"
              aria-label="Приватные заметки тренера"
            >
              <div className="coach-os-section-heading">
                <div>
                  <span className="eyebrow">Только для тренера</span>
                  <h3>Приватные заметки</h3>
                </div>
                <Badge tone="neutral">Не видны клиенту</Badge>
              </div>
              {privateNotes.map((note) => (
                <blockquote key={note.session_id}>
                  <p>{note.text}</p>
                  <footer>{dateTimeLabel(note.starts_at_utc)}</footer>
                </blockquote>
              ))}
            </section>
          )}

          <section
            className="coach-review-workspace__actions"
            aria-labelledby="coach-review-workspace-actions-title"
          >
            <div className="coach-os-section-heading">
              <div>
                <span className="eyebrow">Ручные действия</span>
                <h3 id="coach-review-workspace-actions-title">Ответ и следующий шаг</h3>
              </div>
            </div>

            <div className="coach-review-workspace__task-actions">
              <div className="coach-review-workspace__task-card">
                <h4>Предложение изменения программы</h4>
                <label className="field">
                  <span>Основание предложения</span>
                  <textarea
                    className="ui-input"
                    maxLength={240}
                    onChange={(event) => setProposalReason(event.target.value)}
                    placeholder="Что нужно обсудить или изменить?"
                    rows={2}
                    value={proposalReason}
                  />
                </label>
                <label className="field">
                  <span>Срок предложения</span>
                  <input
                    className="ui-input"
                    onChange={(event) => setProposalDueAt(event.target.value)}
                    type="datetime-local"
                    value={proposalDueAt}
                  />
                </label>
                <Button
                  disabled={actionPending || !proposalDueAt || !proposalReason.trim()}
                  onClick={() =>
                    taskMutation.mutate({
                      kind: 'update_program',
                      title: 'Подготовить изменение программы',
                      dueAt: proposalDueAt,
                      reason: proposalReason.trim(),
                      sourceKind: data.current_program ? 'program' : 'client',
                      sourceId: data.current_program?.id ?? clientId,
                    })
                  }
                  type="button"
                  variant="secondary"
                >
                  Зафиксировать предложение
                </Button>
              </div>
              <div className="coach-review-workspace__task-card">
                <h4>Следующая проверка</h4>
                <label className="field">
                  <span>Дата следующей проверки</span>
                  <input
                    className="ui-input"
                    onChange={(event) => setNextReviewDueAt(event.target.value)}
                    type="datetime-local"
                    value={nextReviewDueAt}
                  />
                </label>
                <Button
                  disabled={actionPending || !nextReviewDueAt}
                  onClick={() =>
                    taskMutation.mutate({
                      kind: 'schedule_follow_up',
                      title: 'Провести следующую проверку клиента',
                      dueAt: nextReviewDueAt,
                      reason:
                        'Следующая проверка запланирована тренером из рабочего места проверки.',
                      sourceKind: 'client',
                      sourceId: clientId,
                    })
                  }
                  type="button"
                  variant="secondary"
                >
                  Запланировать проверку
                </Button>
              </div>
            </div>

            {(programProposals.length > 0 || nextReviews.length > 0) && (
              <div className="coach-review-workspace__action-history">
                <h4>История действий</h4>
                {[...programProposals, ...nextReviews].map((task) => (
                  <div className="coach-review-workspace__history-row" key={task.id}>
                    <div>
                      <strong>{task.title}</strong>
                      <span>
                        {task.reason || 'Без дополнительного описания'} · до{' '}
                        {dateTimeLabel(task.due_at)}
                      </span>
                    </div>
                    {task.kind === 'update_program' && task.state === 'open' ? (
                      <Button
                        disabled={actionPending}
                        onClick={() => confirmMutation.mutate(task.id)}
                        type="button"
                        variant="secondary"
                      >
                        Подтвердить
                      </Button>
                    ) : (
                      <Badge tone={task.state === 'completed' ? 'success' : 'neutral'}>
                        {taskStateLabel(task)}
                      </Badge>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </details>
      </Card>
    </section>
  );
}
