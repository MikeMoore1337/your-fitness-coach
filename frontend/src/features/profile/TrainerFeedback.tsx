import { useState, useRef, useLayoutEffect } from 'react';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../../shared/api/client';
import type { components } from '../../shared/api/schema';
import { AppLink } from '../../shared/navigation/router';
import {
  feedbackHistory,
  feedbackLink,
  notificationCenter,
} from '../../shared/navigation/feedback';
import { Button, DisclosureIcon, ErrorState, LoadingState } from '../../shared/ui/common';
import { Icon } from '../../shared/ui/Icon';
import { formatCalendarDate } from '../../shared/dateTime';

type Item = components['schemas']['ClientFeedbackItem'];
const path = '/api/v1/check-ins/trainer-feedback';
const fresh = {
  retry: false,
  staleTime: 0,
  gcTime: 0,
  refetchOnWindowFocus: 'always',
  refetchInterval: 30000,
} as const;
const date = (value: string) =>
  new Date(value).toLocaleString('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });
const day = (value: string) =>
  formatCalendarDate(value, { day: 'numeric', month: 'short', year: 'numeric' });

export function ExactTrainerFeedback({
  userId,
  id,
  back,
}: {
  userId: number;
  id: number | null;
  back: string;
}) {
  const cache = useQueryClient();
  const key = ['trainer-feedback', userId, 'exact', id];
  const heading = useRef<HTMLHeadingElement>(null);
  const gate = useRef(false);
  const feedback = useQuery({
    ...fresh,
    queryKey: key,
    enabled: !!id,
    queryFn: ({ signal }) => api<Item>(path + '/' + id, { signal }),
  });
  const complete = useMutation({
    mutationFn: () => api<Item>(path + '/' + id + '/complete', { method: 'POST' }),
    retry: false,
    onSettled: async () => {
      await cache.invalidateQueries({ queryKey: ['trainer-feedback', userId] });
      gate.current = false;
    },
  });
  const item = feedback.data;
  const denied = feedback.error instanceof ApiError && [403, 404].includes(feedback.error.status);
  const failed = complete.error instanceof ApiError && [403, 404].includes(complete.error.status);
  useLayoutEffect(() => {
    heading.current?.focus();
  }, [id, feedback.isFetchedAfterMount]);
  return (
    <section className="card stack" aria-label="Ответ тренера">
      <AppLink className="trainer-reply-line" to={back}>
        <Icon name="arrow-left" size={16} />
        {back === notificationCenter
          ? 'К уведомлениям'
          : back === feedbackHistory
            ? 'К ответам тренера'
            : 'На сегодня'}
      </AppLink>
      {!id || denied || failed ? (
        <>
          <h1 ref={heading} tabIndex={-1}>
            Ответ недоступен
          </h1>
          <p>Проверьте, действует ли связь с тренером.</p>
        </>
      ) : feedback.isError ? (
        <ErrorState message="Не удалось загрузить ответ" retry={() => void feedback.refetch()} />
      ) : !feedback.isFetchedAfterMount || feedback.isPending ? (
        <LoadingState label="Загружаем ответ…" />
      ) : !item || item.id !== id ? (
        <h1>Ответ недоступен</h1>
      ) : (
        <>
          <h1 ref={heading} tabIndex={-1}>
            {item.coach_name || 'Тренер'}
          </h1>
          {item.week_start && item.week_end && (
            <small>
              Ответ за {day(item.week_start)} – {day(item.week_end)}
            </small>
          )}
          <p className="trainer-reply-body">{item.response}</p>
          {item.task_title && (
            <>
              <div className="metric stack">
                <strong className="trainer-reply-body">{item.task_title}</strong>
                <span className="trainer-reply-line">
                  <Icon name="clock" size={16} />{' '}
                  {item.due_at ? 'Срок · ' + date(item.due_at) : 'Без срока'}
                </span>
              </div>
              {item.completed_at ? (
                <p role="status" className="trainer-reply-line">
                  <Icon name="check" size={16} /> Отмечено вами · {date(item.completed_at)}
                </p>
              ) : (
                <>
                  <strong>Ждёт выполнения</strong>
                  {complete.error && (
                    <p role="alert">Не удалось сохранить отметку. Повторите попытку.</p>
                  )}
                  <Button
                    type="button"
                    disabled={complete.isPending || feedback.isFetching}
                    onClick={() => {
                      if (!gate.current) {
                        gate.current = true;
                        complete.mutate();
                      }
                    }}
                  >
                    Отметить выполненным
                  </Button>
                </>
              )}
            </>
          )}
          {back !== feedbackHistory && <AppLink to={feedbackHistory}>Все ответы тренера</AppLink>}
        </>
      )}
    </section>
  );
}

export function TrainerFeedback({
  relationshipId,
  userId,
}: {
  relationshipId: number;
  userId: number | undefined;
}) {
  const [before, setBefore] = useState<number | null>(null);
  const list = useQuery({
    ...fresh,
    queryKey: ['trainer-feedback', userId, 'history', relationshipId, before],
    queryFn: ({ signal }) => api<Item[]>(path + (before ? '?before=' + before : ''), { signal }),
  });
  if (list.isPending || !list.isFetchedAfterMount)
    return <LoadingState label="Загружаем задания…" />;
  if (list.isError)
    return <ErrorState message="Задания недоступны" retry={() => void list.refetch()} />;
  const items = list.data.filter((item) => item.relationship_id === relationshipId);
  const completed = items.filter((item) => item.completed_at);
  const replies = items.filter((item) => !item.task_title);
  const link = (item: Item) => (
    <AppLink
      key={item.id}
      className="stack trainer-reply-body"
      to={feedbackLink(item.id, feedbackHistory)}
    >
      <strong>{item.task_title || item.response}</strong>
      <small>
        {item.completed_at
          ? 'Отмечено вами · ' + date(item.completed_at)
          : item.due_at
            ? 'До ' + date(item.due_at)
            : date(item.created_at)}
      </small>
    </AppLink>
  );
  return (
    <section className="stack top-gap" aria-label="Ответы и задания">
      <h3>Ответы и задания</h3>
      {!items.length && <p>Пока нет ответов и заданий.</p>}
      {items.filter((item) => item.task_title && !item.completed_at).map(link)}
      {!!completed.length && (
        <details>
          <summary className="yfc-disclosure-summary">
            Выполненные задания
            <DisclosureIcon />
          </summary>
          {completed.map(link)}
        </details>
      )}
      {!!replies.length && (
        <details>
          <summary className="yfc-disclosure-summary">
            Предыдущие ответы
            <DisclosureIcon />
          </summary>
          {replies.map(link)}
        </details>
      )}
      {items.length === 100 && (
        <Button
          variant="secondary"
          type="button"
          onClick={() => setBefore(items[items.length - 1]!.id)}
        >
          Показать более ранние
        </Button>
      )}
      {before && (
        <Button variant="ghost" type="button" onClick={() => setBefore(null)}>
          К последним ответам
        </Button>
      )}
    </section>
  );
}
