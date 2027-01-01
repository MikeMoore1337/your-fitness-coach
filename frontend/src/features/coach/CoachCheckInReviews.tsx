import { WeeklyReviewActions } from './WeeklyReviewActions';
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
import {
  Badge,
  Button,
  Card,
  DisclosureIcon,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../shared/ui/common';

type Draft = {
  version?: string | null;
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
    mutationFn: ({
      item,
      draft,
      noteOnly,
    }: {
      item: CoachCheckInReviewItem;
      draft: Draft;
      noteOnly?: boolean;
    }) => {
      if (!noteOnly && Boolean(draft.followUpTitle.trim()) !== Boolean(draft.followUpDueAt))
        throw new Error('Укажите задание и срок вместе');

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
          ...(draft.version !== undefined && {
            response: draft.response.trim() || null,
            expected_reviewed_at: draft.version,
          }),
          ...(item.relationship_id && { expected_relationship_id: item.relationship_id }),
          ...(noteOnly ? { save_note_only: true } : followUp),
        },
      });
    },
    onSuccess: async (result, { item, noteOnly, draft }) => {
      setDrafts((current) =>
        noteOnly
          ? {
              ...current,
              [draftKey(item)]: {
                ...draft,
                response: result.review_response ?? '',
                version: undefined,
              },
            }
          : Object.fromEntries(Object.entries(current).filter(([key]) => key !== draftKey(item))),
      );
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
      toast(noteOnly ? 'Заметка сохранена' : 'Итог отмечен как проверенный');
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
              const draft = drafts[draftKey(item)] ?? {
                ...draftFor(),
                response: item.review_response ?? '',
              };
              const facts = summaryFacts(item);
              return (
                <article className="coach-review-card" key={draftKey(item)}>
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
                      <p>{item.shared_feedback?.response || 'Итог проверен без ответа'}</p>
                      {item.review_response && (
                        <details>
                          <summary className="yfc-disclosure-summary">
                            Заметка только мне
                            <DisclosureIcon />
                          </summary>
                          <p>{item.review_response}</p>
                        </details>
                      )}
                      {item.shared_feedback?.task_title && (
                        <p>
                          {item.shared_feedback.task_title} ·{' '}
                          {item.shared_feedback.completed_at ? 'Выполнено' : 'Назначено'}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="coach-review-card__form">
                      <WeeklyReviewActions
                        recipient={item}
                        zone={zone}
                        busy={reviews.isFetching || reviewMutation.isPending}
                        onCancelNote={() =>
                          setDrafts((current) => ({
                            ...current,
                            [draftKey(item)]: {
                              ...draft,
                              version: undefined,
                              response: item.review_response ?? '',
                            },
                          }))
                        }
                        note={
                          <>
                            <label className="field">
                              <span>Эту запись видите только вы</span>
                              <textarea
                                className="ui-input"
                                maxLength={2000}
                                onChange={(event) =>
                                  setDrafts((current) => ({
                                    ...current,
                                    [draftKey(item)]: {
                                      ...draft,
                                      response: event.target.value,
                                      version:
                                        draft.version === undefined
                                          ? (item.reviewed_at ?? null)
                                          : draft.version,
                                    },
                                  }))
                                }
                                placeholder="Коротко зафиксируйте следующий шаг…"
                                rows={3}
                                value={draft.response}
                              />
                            </label>
                            {item.relationship_id && (
                              <Button
                                type="button"
                                disabled={
                                  draft.version === undefined ||
                                  reviews.isFetching ||
                                  reviewMutation.isPending
                                }
                                onClick={() =>
                                  reviewMutation.mutate({ item, draft, noteOnly: true })
                                }
                              >
                                Сохранить заметку
                              </Button>
                            )}
                          </>
                        }
                      >
                        <details open={item.relationship_id === undefined || undefined}>
                          <summary className="yfc-disclosure-summary">
                            Задача для меня
                            <DisclosureIcon />
                          </summary>
                          <div className="coach-review-card__follow-up">
                            <label className="field">
                              <span>Последующая задача, если нужна</span>
                              <input
                                className="ui-input"
                                maxLength={240}
                                onChange={(event) =>
                                  setDrafts((current) => ({
                                    ...current,
                                    [draftKey(item)]: {
                                      ...draft,
                                      followUpTitle: event.target.value,
                                    },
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
                                    [draftKey(item)]: {
                                      ...draft,
                                      followUpDueAt: event.target.value,
                                    },
                                  }))
                                }
                                type="datetime-local"
                                value={draft.followUpDueAt}
                              />
                            </label>
                          </div>
                        </details>
                        <Button
                          disabled={reviews.isFetching || reviewMutation.isPending}
                          onClick={() => reviewMutation.mutate({ item, draft })}
                          type="button"
                        >
                          {reviewMutation.isPending ? 'Сохраняем…' : 'Отметить проверенным'}
                        </Button>
                      </WeeklyReviewActions>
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
