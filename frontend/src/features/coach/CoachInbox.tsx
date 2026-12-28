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
} from '../../shared/api/types';
import { canAssignProgram } from './coachWorkspace';
import { queryKeys } from '../../shared/queryKeys';
import { AppLink } from '../../shared/navigation/router';
import {
  Button,
  Badge,
  Field,
  Select,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../shared/ui/common';
import { Icon } from '../../shared/ui/Icon';

const actionLabels: Record<CoachInboxItem['action'], string> = {
  review_workout: 'Открыть тренировку',
  review_check_in: 'Открыть проверку',
  assign_program: 'Назначить программу',
  review_program: 'Открыть программу',
  open_task: 'Открыть задачи',
  open_schedule: 'Открыть расписание',
  open_finance: 'Открыть финансы',
};

const kindLabels: Record<CoachInboxItem['kind'], string> = {
  attention: 'Сигнал',
  check_in: 'Недельный итог',
  task: 'Задача',
  session: 'Встреча',
  package: 'Пакет',
  payment: 'Оплата',
};

const priorityLabels: Record<CoachInboxItem['priority'], string> = {
  urgent: 'Сейчас',
  soon: 'Скоро',
  normal: 'Планово',
};

export type InboxPosition = {
  filter: string;
  key: string;
  index: number;
  top: number;
  destination: string;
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
  onAction?: (position: InboxPosition) => void;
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
  const root = useRef<HTMLElement>(null);
  const restored = useRef(false);
  const inbox = useQuery<CoachInbox>({
    queryKey: queryKeys.trainer.inbox,
    queryFn: () => api<CoachInbox>('/api/v1/coach/inbox?limit=50'),
    refetchOnMount: 'always',
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    retry: false,
  });
  const roster =
    clients && new Map(clients.filter((c) => c.status === 'active').map((c) => [c.id, c]));
  const items = (inbox.data?.items ?? []).filter((item) => {
    if (roster) {
      const client = roster.get(item.client.id);
      if (!client || (item.action === 'assign_program' && !canAssignProgram(client))) return false;
    }
    if (filter === 'reviews') return item.action === 'review_check_in';
    if (filter === 'feedback') return item.key.startsWith('attention:workout_feedback:');
    if (filter === 'missing')
      return (
        item.key.startsWith('attention:missed_workout:') ||
        item.key.startsWith('attention:skipped_workout:')
      );
    return filter === 'all' || item.kind === filter;
  });

  // The list renders every returned item. Find the same key after a refresh, or the nearest remaining row.
  const found = items.findIndex((item) => item.key === initial?.key);
  const index = found >= 0 ? found : Math.min(initial?.index ?? 0, items.length - 1);
  useEffect(() => {
    if (
      !initial ||
      restored.current ||
      filter !== initial.filter ||
      !inbox.isFetchedAfterMount ||
      inbox.isFetching ||
      inbox.error
    )
      return;
    const frame = requestAnimationFrame(() => {
      const row =
        root.current?.querySelectorAll<HTMLAnchorElement>('.coach-inbox__item > a')[index];
      const target = row ?? root.current?.querySelector<HTMLElement>('[data-inbox-empty]');
      if (!target) return;
      restored.current = true;
      target.focus({ preventScroll: true });
      const rect = target.getBoundingClientRect();
      const top = Math.max(16, Math.min(initial.top, window.innerHeight - rect.height - 112));
      window.scrollBy({ top: rect.top - top, behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [filter, index, initial, inbox.isFetchedAfterMount, inbox.isFetching, inbox.error]);

  return (
    <section
      ref={root}
      className="coach-inbox"
      data-testid="coach-inbox"
      aria-labelledby="coach-inbox-title"
    >
      <header className="coach-inbox__heading">
        <div>
          <span className="eyebrow">Центр внимания</span>
          <h2 id="coach-inbox-title">Следующий шаг по клиентам</h2>
          <p>Сигналы, итоги, задачи и операции собраны из текущих источников.</p>
        </div>
        {!inbox.error && inbox.data && (
          <Badge tone={inbox.data.total ? 'warning' : 'success'}>{inbox.data.total}</Badge>
        )}
      </header>

      {!inbox.error && inbox.data && <InboxCounts counts={inbox.data.counts} />}
      <Field labelFor="coach-events" label="События клиентов">
        <Select
          id="coach-events"
          value={filter}
          onChange={(event) => {
            restored.current = true;
            setFilter(event.target.value);
          }}
        >
          <option value="all">Все события</option>
          <option value="feedback">Ждут ответа</option>
          <option value="reviews">Анкеты за неделю</option>
          <option value="missing">Пропуски и незавершённые тренировки</option>
          <option value="progression">Прогрессия нагрузки</option>
          <option value="task">Открытые задачи</option>
          <option value="session">Ближайшие встречи</option>
        </Select>
      </Field>
      {handled.isError && <p role="alert">Сигнал изменился или недоступен. Обновите список.</p>}
      {inbox.isPending ? (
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
        <ul className="coach-inbox__list">
          {items.map((item, index) => (
            <li className="coach-inbox__item" key={item.key}>
              <div className="coach-inbox__copy">
                <div className="coach-inbox__meta">
                  <span className="eyebrow">{item.client.name}</span>
                  <span className="coach-inbox__kind">{kindLabels[item.kind]}</span>
                  <Badge tone={item.priority === 'urgent' ? 'danger' : 'warning'}>
                    {priorityLabels[item.priority]}
                  </Badge>
                </div>
                <strong>{item.title}</strong>
                <p>{item.reason}</p>
                {item.evidence?.length ? (
                  <ul className="coach-inbox__evidence" aria-label="Основания действия">
                    {(item.evidence ?? []).slice(0, 3).map((evidence) => (
                      <li key={`${evidence.label}-${evidence.value}`}>
                        <span>{evidence.label}</span>
                        <strong>{evidence.value}</strong>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
              <AppLink
                className={index === 0 ? 'button-link' : 'button-link secondary-link'}
                to={item.destination}
                onClick={(event) => {
                  if (
                    event.button !== 0 ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.metaKey ||
                    event.altKey
                  )
                    return;
                  onAction?.({
                    filter,
                    key: item.key,
                    index,
                    top: event.currentTarget.getBoundingClientRect().top,
                    destination: item.destination,
                  });
                }}
              >
                {actionLabels[item.action]}
                <Icon name="arrow-right" size={16} />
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
