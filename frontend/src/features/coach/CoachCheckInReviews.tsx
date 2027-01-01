import { coachCheckInPath } from './coachDestination';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api/client';
import type {
  CoachCheckInReviewItem,
  CoachCheckInReviewListResponse,
} from '../../shared/api/types';
import { formatCalendarDate, formatTimeZoneLabel } from '../../shared/dateTime';
import { queryKeys } from '../../shared/queryKeys';
import { AppLink } from '../../shared/navigation/router';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import { Badge, Button, Card, EmptyState, ErrorState, LoadingState } from '../../shared/ui/common';

type Draft = {
  publish?: boolean;
  response: string;
  followUpTitle: string;
  followUpDueAt: string;
};

function draftKey(item: CoachCheckInReviewItem) {
  return [item.client_id, item.relationship_id, item.check_in_id].join(':');
}

function draftFor(): Draft {
  return { response: '', followUpTitle: '', followUpDueAt: '' };
}

function summaryFacts(item: CoachCheckInReviewItem): string[] {
  const training = item.summary?.training;
  const completed =
    training && typeof training === 'object' && 'completed_workouts' in training
      ? training.completed_workouts
      : null;
  return [
    completed != null ? `Завершено тренировок: ${String(completed)}` : null,
    item.training_load != null ? `Нагрузка: ${item.training_load}/5` : null,
    item.recovery != null ? `Восстановление: ${item.recovery}/5` : null,
    item.adherence_difficulty != null
      ? `Сложность соблюдения плана: ${item.adherence_difficulty}/5`
      : null,
  ].filter((value): value is string => value != null);
}

export function CoachCheckInReviews({ timezone = 'Europe/Moscow' }: { timezone?: string | null }) {
  const zone = timezone || 'Europe/Moscow';
  const queryClient = useQueryClient();
  const { toast } = useFeedback();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [history, setHistory] = useState(false);
  const scope = history ? 'reviewed' : 'pending';
  const reviews = useQuery<CoachCheckInReviewListResponse>({
    queryKey: queryKeys.trainer.checkInReviews(scope),
    queryFn: ({ signal }) =>
      api<CoachCheckInReviewListResponse>(
        '/api/v1/coach/check-ins/review?status=' + scope + '&limit=50',
        { signal },
      ),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    retry: false,
  });
  const reviewMutation = useMutation({
    mutationFn: ({ item, draft }: { item: CoachCheckInReviewItem; draft: Draft }) => {
      if (Boolean(draft.followUpTitle.trim()) !== Boolean(draft.followUpDueAt))
        throw new Error('Укажите задание и срок вместе');
      if (draft.publish && !item.relationship_id) throw new Error('Обновите список клиентов');
      const followUp =
        draft.followUpTitle.trim() && draft.followUpDueAt
          ? {
              follow_up_title: draft.followUpTitle.trim(),
              follow_up_due_at: draft.followUpDueAt,
              follow_up_timezone: zone,
            }
          : {};
      return api<CoachCheckInReviewItem>(`/api/v1/coach/check-ins/${item.check_in_id}/review`, {
        method: 'POST',
        body: {
          client_id: item.client_id,
          ...(draft.response.trim() && { response: draft.response.trim() }),
          ...followUp,
          ...(draft.publish ? { publish_to_relationship_id: item.relationship_id } : {}),
        },
      });
    },
    onSuccess: async (_, { item, draft }) => {
      setDrafts((current) => ({ ...current, [draftKey(item)]: draftFor() }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.checkInReviews('pending') }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.checkInReviews('reviewed') }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.attention }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.inbox }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.trainer.clientReviewWorkspace(item.client_id),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.trainer.tasks }),
      ]);
      toast(draft.publish ? 'Отправлено клиенту' : 'Итог отмечен как проверенный');
    },
    onError: (error, { item }) => {
      if (error instanceof ApiError && [403, 404].includes(error.status)) {
        setDrafts((current) => ({ ...current, [draftKey(item)]: draftFor() }));
        void queryClient.resetQueries({ queryKey: queryKeys.trainer.checkInReviews(scope) });
      }
      toast(error instanceof Error ? error.message : 'Не удалось сохранить', 'error');
    },
  });

  const items = reviews.data?.items ?? [];
  const pendingLabel = useMemo(
    () => (reviews.data?.total ? `Без ответа: ${reviews.data.total}` : 'Новых итогов нет'),
    [reviews.data?.total],
  );

  return (
    <section className="coach-review-workspace" data-testid="coach-check-in-reviews">
      <Card
        className="coach-review-workspace__intro"
        collapsible={false}
        title="Проверка недельных итогов"
        description="Проверьте итог недели. Можно оставить личную запись или отправить ответ клиенту."
        actions={
          <Badge
            tone={
              reviews.isError || reviews.isFetching
                ? 'neutral'
                : items.length
                  ? 'warning'
                  : 'success'
            }
          >
            {reviews.isError || !reviews.isFetchedAfterMount || reviews.isFetching || !reviews.data
              ? '—'
              : history
                ? 'Проверено: ' + reviews.data.total
                : pendingLabel}
          </Badge>
        }
      >
        <Button type="button" variant="secondary" onClick={() => setHistory((v) => !v)}>
          {history ? 'К новым итогам' : 'Проверенные итоги'}
        </Button>
        {reviews.isPending || !reviews.isFetchedAfterMount ? (
          <LoadingState label="Загружаем итоги клиентов…" />
        ) : reviews.error ? (
          <ErrorState
            message="Не удалось загрузить итоги клиентов."
            retry={() => void reviews.refetch()}
          />
        ) : !items.length ? (
          <EmptyState
            title="Очередь проверки пуста"
            text="Новые недельные итоги появятся здесь после отправки клиентом."
          />
        ) : (
          <div className="coach-review-list">
            {items.map((item) => {
              const draft = drafts[draftKey(item)] ?? draftFor();
              const facts = summaryFacts(item);
              return (
                <article className="coach-review-card" key={item.check_in_id}>
                  <header className="coach-review-card__header">
                    <div>
                      <span className="eyebrow">
                        Недельный итог ·{' '}
                        {formatCalendarDate(item.week_start, {
                          day: 'numeric',
                          month: 'long',
                          year: 'numeric',
                        })}
                      </span>
                      <h3>{item.client_name}</h3>
                      <p>
                        Отправлен{' '}
                        {formatCalendarDate(item.submitted_on, { day: 'numeric', month: 'long' })} ·{' '}
                        <AppLink to={coachCheckInPath(item.client_id, item.check_in_id)}>
                          открыть профиль клиента
                        </AppLink>
                      </p>
                    </div>
                    <Badge tone={history ? 'success' : 'warning'}>
                      {history ? 'Проверено' : 'Ожидает проверки'}
                    </Badge>
                  </header>
                  <div className="coach-review-card__facts">
                    {facts.map((fact) => (
                      <span key={fact}>{fact}</span>
                    ))}
                    {!facts.length && <span>Количественных фактов за период нет</span>}
                  </div>
                  {item.note && (
                    <blockquote className="coach-review-card__note">«{item.note}»</blockquote>
                  )}
                  {history ? (
                    <div>
                      <p>
                        {item.shared_feedback?.response ||
                          item.review_response ||
                          'Итог проверен без ответа'}
                      </p>
                      {item.shared_feedback?.task_title && (
                        <p>
                          {item.shared_feedback.task_title} ·{' '}
                          {item.shared_feedback.completed_at ? 'Выполнено' : 'Назначено'}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="coach-review-card__form">
                      {item.relationship_id && (
                        <label className="checkbox-row">
                          <input
                            type="checkbox"
                            checked={Boolean(draft.publish)}
                            disabled={Boolean(
                              draft.response || draft.followUpTitle || draft.followUpDueAt,
                            )}
                            onChange={(event) => {
                              const publish = event.target.checked;
                              setDrafts((current) => ({
                                ...current,
                                [draftKey(item)]: { ...draftFor(), publish },
                              }));
                            }}
                          />
                          Отправить ответ и задание клиенту
                        </label>
                      )}
                      <p>
                        {draft.publish
                          ? 'Этот текст увидит клиент.'
                          : 'Запись и задача останутся у тренера. Выберите получателя до заполнения полей.'}
                      </p>
                      <label className="field">
                        <span>Ответ тренера</span>
                        <textarea
                          className="ui-input"
                          maxLength={2000}
                          onChange={(event) =>
                            setDrafts((current) => ({
                              ...current,
                              [draftKey(item)]: { ...draft, response: event.target.value },
                            }))
                          }
                          placeholder="Коротко зафиксируйте следующий шаг…"
                          rows={3}
                          value={draft.response}
                        />
                      </label>
                      <div className="coach-review-card__follow-up">
                        <label className="field">
                          <span>
                            {draft.publish ? 'Задание клиенту' : 'Последующая задача, если нужна'}
                          </span>
                          <input
                            className="ui-input"
                            maxLength={240}
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [draftKey(item)]: { ...draft, followUpTitle: event.target.value },
                              }))
                            }
                            placeholder="Например, записать нагрузку"
                            value={draft.followUpTitle}
                          />
                        </label>
                        <label className="field">
                          <span>Срок · {formatTimeZoneLabel(zone)}</span>
                          <input
                            className="ui-input"
                            onChange={(event) =>
                              setDrafts((current) => ({
                                ...current,
                                [draftKey(item)]: { ...draft, followUpDueAt: event.target.value },
                              }))
                            }
                            type="datetime-local"
                            value={draft.followUpDueAt}
                          />
                        </label>
                      </div>
                      <Button
                        disabled={
                          reviews.isFetching ||
                          reviewMutation.isPending ||
                          (draft.publish && !draft.response.trim() && !draft.followUpTitle.trim())
                        }
                        onClick={() => reviewMutation.mutate({ item, draft })}
                        type="button"
                      >
                        {reviewMutation.isPending
                          ? 'Сохраняем…'
                          : draft.publish
                            ? 'Отправить и отметить проверенным'
                            : 'Отметить проверенным'}
                      </Button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </Card>
    </section>
  );
}
