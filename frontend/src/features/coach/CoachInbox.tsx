import { createPortal } from 'react-dom';
import { useModalA11y } from '../../shared/ui/useModalA11y';
import '../cardio/FastEntry.css';
import { useEffect, useRef, useState } from 'react';
import { CoachProgressionInbox } from './CoachProgressionInbox';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import { api } from '../../shared/api/client';
import type {
  Client,
  CoachAssignedProgram,
  CoachInbox,
  CoachInboxItem,
  CoachCheckInReviewListResponse,
} from '../../shared/api/types';
import { canAssignProgram, clientDisplayName } from './coachWorkspace';
import { queryKeys } from '../../shared/queryKeys';
import { AppLink } from '../../shared/navigation/router';
import {
  Button,
  SegmentedControl,
  Select,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../shared/ui/common';
import { coachCheckInPath } from './coachDestination';
import { addCalendarDays, dateInputValue, formatCalendarDate } from '../../shared/dateTime';
import { Icon } from '../../shared/ui/Icon';

const actionLabels: Record<CoachInboxItem['action'], string> = {
  review_workout: 'Открыть тренировку',
  review_check_in: 'Проверить',
  assign_program: 'Назначить',
  review_program: 'Открыть программу',
  open_task: 'К задаче',
  open_schedule: 'Открыть встречу',
  open_finance: 'Открыть финансы',
};

const priorityLabels: Record<CoachInboxItem['priority'], string> = {
  urgent: 'Сейчас',
  soon: 'Скоро',
  normal: 'Планово',
};

const pageSize = 6;

function eventDetail(item: CoachInboxItem, day: string, zone: string) {
  const week = item.evidence?.find((value) => value.label === 'Неделя')?.value;
  if (
    item.action === 'review_check_in' &&
    week &&
    /^\d{4}-\d{2}-\d{2}$/.test(week) &&
    Number.isFinite(Date.parse(week))
  ) {
    const end = addCalendarDays(week, 6);
    return (
      'Недельный отчёт · ' +
      formatCalendarDate(week, {
        day: 'numeric',
        month: week.slice(0, 7) === end.slice(0, 7) ? undefined : 'short',
      }) +
      '–' +
      formatCalendarDate(end, {
        day: 'numeric',
        month: 'short',
        year: week.slice(0, 4) === day?.slice(0, 4) ? undefined : 'numeric',
      })
    );
  }
  if (item.kind === 'task' || item.kind === 'session') {
    if (!item.due_at || !Number.isFinite(Date.parse(item.due_at)))
      return item.kind === 'task' ? 'Без срока' : item.reason;
    const date = new Date(item.due_at);
    const localDay = dateInputValue(date, zone);
    const clock = new Intl.DateTimeFormat('ru-RU', {
      timeZone: zone,
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
    const when =
      localDay === day
        ? 'Сегодня'
        : day && localDay === addCalendarDays(day, 1)
          ? 'Завтра'
          : formatCalendarDate(localDay, {
              day: 'numeric',
              month: 'short',
              year: localDay.slice(0, 4) !== day?.slice(0, 4) ? 'numeric' : undefined,
            });
    return (
      <time dateTime={item.due_at}>
        {when}, {clock}
      </time>
    );
  }
  const dated = item.evidence?.find((e) => /^\d{4}-\d{2}-\d{2}$/.test(e.value));
  if (dated && Number.isFinite(Date.parse(dated.value)))
    return (
      dated.label + ' · ' + formatCalendarDate(dated.value, { day: 'numeric', month: 'short' })
    );
  return item.action === 'review_check_in' ? item.title : item.reason;
}
export type InboxPosition = {
  filter: string;
  key: string;
  index: number;
  top: number;
  destination: string;
  shortcut?: boolean;
};

export function CoachInbox({
  clients,
  position,
  onAction,
  programs = [],
  loadingPrograms = false,
}: {
  clients?: Client[];
  position?: InboxPosition;
  onAction?: (position: InboxPosition) => boolean | void;
  programs?: CoachAssignedProgram[];
  loadingPrograms?: boolean;
}) {
  const cache = useQueryClient();
  const handled = useMutation({
    mutationFn: (key: string) =>
      api('/api/v1/coach/signals/' + key.slice('attention:'.length) + '/handled', {
        method: 'PUT',
      }),
    onSuccess: async () => {
      await Promise.all(
        [queryKeys.trainer.inbox, queryKeys.trainer.attention].map((queryKey) =>
          cache.invalidateQueries({ queryKey }),
        ),
      );
    },
  });
  const [initial] = useState(position);
  const [filter, setFilter] = useState(initial?.filter ?? 'all');
  const initialPage = Math.floor((initial?.index ?? 0) / pageSize);
  const [requestedPage, setRequestedPage] = useState<number | null>(null);
  const root = useRef<HTMLElement>(null);
  const restored = useRef(false);
  const inbox = useQuery<CoachInbox>({
    queryKey: queryKeys.trainer.inbox,
    queryFn: ({ signal }) => api<CoachInbox>('/api/v1/coach/inbox?limit=50', { signal }),
    refetchOnMount: 'always',
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const roster =
    clients && new Map(clients.filter((c) => c.status === 'active').map((c) => [c.id, c]));
  const nameCounts = new Map<string, number>();
  for (const client of roster?.values() ?? []) {
    const name = clientDisplayName(client).trim().toLocaleLowerCase('ru');
    nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1);
  }
  function identity(item: CoachInboxItem) {
    const client = roster?.get(item.client.id);
    if (!client) return item.client.name;
    const name = clientDisplayName(client);
    if ((nameCounts.get(name.trim().toLocaleLowerCase('ru')) ?? 0) < 2) return name;
    return name + ' · ' + (client.username ? '@' + client.username : 'Клиент №' + item.client.id);
  }
  const source = inbox.data?.items ?? [];
  const visible = source.filter((item) => {
    if (roster) {
      const client = roster.get(item.client.id);
      if (!client || (item.action === 'assign_program' && !canAssignProgram(client))) return false;
    }
    return true;
  });
  const matches = visible.filter((item) => {
    if (filter === 'reviews') return item.action === 'review_check_in';
    if (filter === 'feedback') return item.key.startsWith('attention:workout_feedback:');
    if (filter === 'missing')
      return (
        item.key.startsWith('attention:missed_workout:') ||
        item.key.startsWith('attention:skipped_workout:')
      );
    return filter === 'all' || item.kind === filter;
  });

  const current = inbox.isFetchedAfterMount && !inbox.isError && !inbox.isFetching;
  const pending = current ? (inbox.data?.counts.pending_reviews ?? 0) : 0;
  const partial = (inbox.data?.total ?? 0) > source.length || pending > source.length;
  const remote = current && filter === 'reviews' && partial && pending > matches.length;
  const requestedOffset =
    Math.min(
      requestedPage ?? initialPage,
      Math.floor(10000 / pageSize),
      Math.max(0, Math.ceil(pending / pageSize) - 1),
    ) * pageSize;
  const reviews = useQuery({
    queryKey: [...queryKeys.trainer.checkInReviews('pending'), 'queue', requestedOffset, pageSize],
    queryFn: ({ signal }) =>
      api<CoachCheckInReviewListResponse>(
        '/api/v1/coach/check-ins/review?status=pending&limit=' +
          pageSize +
          '&offset=' +
          requestedOffset,
        { signal },
      ),
    enabled: remote,
    // This query becomes enabled after the inbox loads, even on a cached Back navigation.
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    retry: false,
  });
  const total = remote
    ? reviews.isError || !reviews.isFetchedAfterMount || reviews.isFetching
      ? pending
      : (reviews.data?.total ?? pending)
    : matches.length;
  // The review API permits an offset of at most 10,000.
  const pages = Math.max(
    1,
    Math.min(Math.floor(10000 / pageSize) + 1, Math.ceil(total / pageSize)),
  );
  const found = matches.findIndex((item) => item.key === initial?.key);
  const restoreIndex = found >= 0 ? found : Math.min(initial?.index ?? 0, total - 1);
  const page = Math.min(
    pages - 1,
    requestedPage ?? (!remote && found >= 0 ? Math.floor(found / pageSize) : initialPage),
  );
  const offset = page * pageSize;
  const items: CoachInboxItem[] = remote
    ? (reviews.data?.items ?? [])
        .filter((review) => !roster || roster.has(review.client_id))
        .map((review) => ({
          key: 'check-in:' + review.check_in_id,
          kind: 'check_in',
          client: { id: review.client_id, name: review.client_name },
          title: 'Новый недельный итог',
          reason: 'Клиент заполнил недельный итог.',
          action: 'review_check_in',
          destination: coachCheckInPath(review.client_id, review.check_in_id),
          priority: 'urgent',
          created_at: review.created_at,
          evidence: [{ label: 'Неделя', value: review.week_start }],
        }))
    : matches.slice(offset, offset + pageSize);
  const exact = items.findIndex((item) => item.key === initial?.key);
  const index =
    exact >= 0
      ? exact
      : Math.min(
          items.length - 1,
          Math.max(0, (remote ? (initial?.index ?? 0) : restoreIndex) - offset),
        );
  const loadingRemote =
    remote &&
    (reviews.isPending || reviews.isFetching || !reviews.isFetchedAfterMount || reviews.isError);
  const meeting = visible.find(
    (item) =>
      item.kind === 'session' && item.due_at && Date.parse(item.due_at) >= inbox.dataUpdatedAt,
  );
  function changeFilter(value: string) {
    restored.current = true;
    setRequestedPage(0);
    setFilter(value);
  }
  function changePage(next: number) {
    restored.current = true;
    setRequestedPage(next);
    const heading = root.current?.querySelector<HTMLElement>('#coach-inbox-title');
    heading?.focus({ preventScroll: true });
    root.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }
  useEffect(() => {
    if (
      !initial ||
      restored.current ||
      filter !== initial.filter ||
      loadingRemote ||
      !inbox.isFetchedAfterMount ||
      inbox.isFetching ||
      inbox.error
    )
      return;
    const frame = requestAnimationFrame(() => {
      const row =
        root.current?.querySelectorAll<HTMLAnchorElement>('.coach-inbox__item > a')[index];
      const shortcut = initial.shortcut
        ? root.current?.querySelector<HTMLAnchorElement>('.coach-day-next')
        : null;
      const target =
        shortcut ?? row ?? root.current?.querySelector<HTMLElement>('[data-inbox-empty]');
      if (!target) return;
      restored.current = true;
      setRequestedPage(page);
      target.focus({ preventScroll: true });
      const rect = target.getBoundingClientRect();
      const top = Math.max(16, Math.min(initial.top, window.innerHeight - rect.height - 112));
      window.scrollBy({ top: rect.top - top, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [
    filter,
    index,
    initial,
    inbox.isFetchedAfterMount,
    inbox.isFetching,
    inbox.error,
    loadingRemote,
    page,
  ]);

  function open(
    event: React.MouseEvent<HTMLAnchorElement>,
    item: CoachInboxItem,
    index: number,
    shortcut = false,
  ) {
    if (event.button !== 0 || event.ctrlKey || event.shiftKey || event.metaKey || event.altKey)
      return;
    if (
      onAction?.({
        filter,
        key: item.key,
        index,
        top: event.currentTarget.getBoundingClientRect().top,
        destination: item.destination,
        shortcut,
      })
    )
      event.preventDefault();
  }
  return (
    <section
      ref={root}
      className="coach-inbox"
      data-testid="coach-inbox"
      aria-labelledby="coach-inbox-title"
    >
      {meeting && !inbox.error && (
        <AppLink
          className="coach-day-next"
          to={meeting.destination}
          onClick={(event) => open(event, meeting, offset, true)}
        >
          <Icon name="clock" size={16} />
          <span>
            {meeting.reason} · {identity(meeting)}
          </span>
          <Icon name="chevron-right" size={16} />
        </AppLink>
      )}
      <header className="coach-inbox__heading">
        <h2 id="coach-inbox-title" tabIndex={-1}>
          Очередь
        </h2>
        <Select
          id="coach-events"
          aria-label="События клиентов"
          value={filter}
          onChange={(event) => changeFilter(event.target.value)}
        >
          <option value="all">Все события</option>
          <option value="feedback">Ждут ответа</option>
          <option value="reviews">Анкеты за неделю</option>
          <option value="missing">Пропуски и незавершённые тренировки</option>
          <option value="progression">Прогрессия нагрузки</option>
          <option value="task">Открытые задачи</option>
          <option value="session">Ближайшие встречи</option>
          <option value="package">Пакеты</option>
          <option value="payment">Оплаты</option>
        </Select>
      </header>
      {current && inbox.data && (
        <>
          <SegmentedControl
            ariaLabel="Быстрые фильтры"
            value={filter}
            onChange={changeFilter}
            options={[
              { value: 'all', label: partial ? 'Все' : 'Все ' + visible.length },
              {
                value: 'reviews',
                label: 'Анкеты ' + (remote && reviews.isError ? '—' : remote ? total : pending),
              },
              {
                value: 'feedback',
                label:
                  'Отклики ' +
                  visible.filter((item) => item.key.startsWith('attention:workout_feedback:'))
                    .length,
              },
            ]}
          />
          {partial && filter !== 'reviews' && (
            <p className="coach-day-limit" role="status">
              Событий в выборке — {source.length}. Отклики показаны только для этой выборки. Всего
              анкет к проверке — {pending}.{' '}
              {pending > 0 && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => changeFilter('reviews')}
                >
                  Все анкеты
                </button>
              )}
            </p>
          )}
        </>
      )}
      {handled.isError && <p role="alert">Сигнал изменился или недоступен. Обновите список.</p>}
      {inbox.isPending || (!inbox.error && !current) ? (
        <LoadingState label="Собираем рабочие факты клиентов…" />
      ) : inbox.error ? (
        <ErrorState
          message="Не удалось загрузить единый рабочий список. Остальные разделы кабинета доступны."
          retry={() => void inbox.refetch()}
        />
      ) : filter === 'progression' ? (
        loadingPrograms ? (
          <LoadingState label="Загружаем программы…" />
        ) : (
          <CoachProgressionInbox programs={programs} />
        )
      ) : remote && !reviews.isError && loadingRemote ? (
        <LoadingState label="Загружаем анкеты…" />
      ) : remote && reviews.error ? (
        <ErrorState message="Не удалось загрузить анкеты." retry={() => void reviews.refetch()} />
      ) : !items.length ? (
        <div data-inbox-empty="" tabIndex={-1}>
          {filter !== 'all' ? (
            <EmptyState title="В этом фильтре пусто" text="Выберите другой тип события." />
          ) : (
            <EmptyState
              title="Новых действий нет"
              text="Здесь появится только следующий шаг, выведенный из текущих данных кабинета."
            />
          )}
        </div>
      ) : (
        <>
          <ul className="coach-day-list">
            {items.map((item, index) => (
              <li className="coach-inbox__item" key={item.key} data-kind={item.kind}>
                <span className="coach-day-avatar" aria-hidden="true">
                  {item.client.name
                    .trim()
                    .split(/\s+/)
                    .slice(0, 2)
                    .map((part) => part[0])
                    .join('')
                    .toUpperCase()}
                </span>
                <div className="coach-inbox__copy">
                  <div className="coach-inbox__meta">
                    <strong>{identity(item)}</strong>
                    <span className="coach-day-priority" data-priority={item.priority}>
                      {item.action === 'review_check_in' ? (
                        'К проверке'
                      ) : item.key.startsWith('attention:workout_feedback:') ? (
                        'Ждёт ответа'
                      ) : item.kind === 'task' && item.priority === 'urgent' && item.due_at ? (
                        <>
                          <Icon name="clock" size={16} /> Просрочено
                        </>
                      ) : (
                        priorityLabels[item.priority]
                      )}
                    </span>
                  </div>
                  {item.action !== 'review_check_in' && <span>{item.title}</span>}
                  <small>{eventDetail(item, inbox.data.date, inbox.data.timezone)}</small>
                </div>
                <AppLink
                  className={index === 0 ? 'button-link' : 'button-link secondary-link'}
                  to={item.destination}
                  onClick={(event) => open(event, item, offset + index)}
                >
                  {item.key.startsWith('attention:workout_feedback:')
                    ? 'Ответить'
                    : item.kind === 'payment'
                      ? 'К платежу'
                      : item.kind === 'package'
                        ? 'К пакету'
                        : actionLabels[item.action]}
                </AppLink>
                {/^attention:(missed_workout|skipped_workout|inactive_week|program_ending_soon):/.test(
                  item.key,
                ) && (
                  <Button
                    variant="secondary"
                    disabled={handled.isPending}
                    onClick={() => handled.mutate(item.key)}
                  >
                    Обработано
                  </Button>
                )}
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <div className="coach-day-pager">
              <small role="status">
                {offset + 1}–{Math.min(offset + pageSize, total)} из {total}
                {partial && !remote ? ' в выборке' : ''}
              </small>
              <Button
                variant="secondary"
                aria-label="Предыдущая страница"
                disabled={!page}
                onClick={() => changePage(page - 1)}
              >
                <Icon name="chevron-left" size={16} />
              </Button>
              <Select
                aria-label="Страница очереди"
                value={page}
                onChange={(e) => changePage(Number(e.target.value))}
              >
                {Array.from({ length: pages }, (_, i) => (
                  <option key={i} value={i}>
                    Стр. {i + 1}
                  </option>
                ))}
              </Select>
              <Button
                variant="secondary"
                aria-label="Следующая страница"
                disabled={page >= pages - 1}
                onClick={() => changePage(page + 1)}
              >
                <Icon name="chevron-right" size={16} />
              </Button>
            </div>
          )}
        </>
      )}
      {current && inbox.data && (
        <InboxCounts
          counts={remote ? { ...inbox.data.counts, pending_reviews: total } : inbox.data.counts}
        />
      )}
    </section>
  );
}

function InboxCounts({ counts }: { counts: CoachInbox['counts'] }) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const pending = counts.pending_reviews;
  const show = open && pending > 0;
  const panel = useModalA11y<HTMLDivElement>(show, close, '#pending-reports-title');
  const form = new Intl.PluralRules('ru').select(pending);
  const values = [
    ['Сигналы', counts.attention],
    ['Итоги', counts.pending_reviews],
    ['Задачи', counts.tasks],
    ['Встречи', counts.sessions],
    ['Пакеты', counts.packages],
    ['Оплаты', counts.payments],
  ] as const;
  return (
    <div className="coach-inbox__counts" aria-label="Сводка рабочего списка">
      {values.map(([label, value]) =>
        label === 'Итоги' && pending > 0 ? (
          <button
            type="button"
            className="coach-inbox__pending"
            aria-haspopup="dialog"
            key={label}
            onClick={() => setOpen(true)}
          >
            <span>{label}</span>
            <strong>{value}</strong>
          </button>
        ) : (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ),
      )}
      {show &&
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
              aria-labelledby="pending-reports-title"
            >
              <header>
                <span>Кабинет тренера</span>
                <h2 id="pending-reports-title" tabIndex={-1}>
                  {pending === 1 ? 'Ждёт ответа' : 'Ждут ответа'}
                </h2>
                <p>
                  {pending} {form === 'one' ? 'отчёт' : form === 'few' ? 'отчёта' : 'отчётов'} за
                  неделю
                </p>
              </header>
              <AppLink className="button-link" to="/coach?tab=tools&tool=reviews" onClick={close}>
                Посмотреть отчёты
              </AppLink>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
