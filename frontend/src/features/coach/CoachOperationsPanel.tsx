import type { OperationTarget } from './coachDestination';
import { money, practiceRoster } from './PracticeTotals';
import { DateInput, TimeInput } from '../../shared/ui/PickerInput';
import { useEffect, useMemo, useRef, useState } from 'react';
import { appointmentLabel, deadlineLabel } from './coachDeadline';
import './coach-calendar.css';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ApiSchemas,
  Client,
  CoachAgenda,
  CoachClientOperations,
  CoachOperationsToday,
  CoachPackage,
  CoachPayment,
  CoachSession,
  CoachTask,
} from '../../shared/api/types';
import { api } from '../../shared/api/client';
import { queryKeys } from '../../shared/queryKeys';
import {
  addCalendarDays,
  calendarWeek,
  dateInputValue,
  detectedTimeZone,
  formatTimeZoneLabel,
} from '../../shared/dateTime';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import {
  Badge,
  Button,
  DisclosureIcon,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  Select,
  SegmentedControl,
} from '../../shared/ui/common';
import { Icon } from '../../shared/ui/Icon';
import { WeekStrip } from '../../shared/ui/WeekStrip';
import { hasDecimalScale, parseDecimalDraft } from '../../shared/numeric/decimalDraft';
import type { CoachTool } from './CoachToolsHub';

type Composer = 'session' | 'task' | 'package' | 'payment' | null;
type ViewMode = 'day' | 'week';
type SessionStatus = CoachSession['status'];
type TaskKind = CoachTask['kind'];
type CoachOperationsSurface = 'overview' | 'schedule' | 'tasks' | 'finance';

type SessionDraft = {
  clientId: string;
  date: string;
  time: string;
  duration: string;
  format: CoachSession['format'];
  location: string;
  privateNote: string;
  packageId: string;
  repeatWeekly: boolean;
  occurrenceCount: string;
};

const formatLabels: Record<CoachSession['format'], string> = {
  gym: 'Зал',
  online: 'Онлайн',
  other: 'Другое',
};

const statusLabels: Record<SessionStatus, string> = {
  scheduled: 'Запланировано',
  completed: 'Завершено',
  cancelled: 'Отменено',
  no_show: 'Не пришёл',
};

const packageStateLabels: Record<CoachPackage['state'], string> = {
  active: 'Активен',
  finished: 'Завершён',
  cancelled: 'Отменён',
};

const paymentStatusLabels: Record<CoachPayment['status'], string> = {
  expected: 'Ожидается',
  partial: 'Частично оплачено',
  paid: 'Оплачено',
  cancelled: 'Отменено',
};

const taskKindLabels: Record<TaskKind, string> = {
  review_check_in: 'Проверка итога',
  update_program: 'Обновить программу',
  contact_client: 'Связаться с клиентом',
  review_technique: 'Проверить технику',
  schedule_follow_up: 'Последующая задача',
  other: 'Другая задача',
};

function randomKey(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;
}

function sessionDate(value: string): string {
  return value.slice(0, 10);
}

function sessionTime(value: string): string {
  return value.slice(11, 16);
}

function dateLabel(value: string): string {
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(
    new Date(`${value}T12:00:00`),
  );
}

function sessionTone(status: SessionStatus): 'neutral' | 'success' | 'warning' | 'danger' {
  if (status === 'completed') return 'success';
  if (status === 'no_show') return 'warning';
  if (status === 'cancelled') return 'danger';
  return 'neutral';
}

function clientName(clients: Client[], clientId: number): string {
  const current = clients.find((c) => c.id === clientId);
  return current ? clientLabel(current) : 'Клиент №' + clientId;
}

function clientLabel(client: Client): string {
  const identity = client.username ? '@' + client.username : 'Клиент №' + client.id;
  return client.full_name ? client.full_name + ' · ' + identity : identity;
}

function weekdayForDate(value: string): number {
  const day = new Date(`${value}T12:00:00Z`).getUTCDay();
  return (day + 6) % 7;
}

function defaultSessionDraft(date: string, clients: Client[]): SessionDraft {
  return {
    clientId: String(clients.find((client) => client.id != null)?.id ?? ''),
    date,
    time: '19:00',
    duration: '60',
    format: 'online',
    location: 'Telegram-звонок',
    privateNote: '',
    packageId: '',
    repeatWeekly: false,
    occurrenceCount: '4',
  };
}

function invalidateCrm(queryClient: ReturnType<typeof useQueryClient>): Promise<void> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['practice'] }),
    queryClient.invalidateQueries({ queryKey: queryKeys.trainer.inbox }),
    queryClient.invalidateQueries({ queryKey: queryKeys.trainer.operationsToday }),
    queryClient.invalidateQueries({ queryKey: ['coach', 'agenda'] }),
    queryClient.invalidateQueries({ queryKey: queryKeys.trainer.packages }),
    queryClient.invalidateQueries({ queryKey: queryKeys.trainer.payments }),
    queryClient.invalidateQueries({ queryKey: queryKeys.trainer.tasks }),
  ]).then(() => undefined);
}

function sessionSummary(session: CoachSession): string {
  return `${sessionTime(session.starts_at)} · ${session.duration_minutes} мин · ${formatLabels[session.format]}`;
}

function SessionRow({
  clients,
  item,
  onEdit,
  onOpenClient,
  onStatus,
  selected,
}: {
  clients: Client[];
  selected: boolean;
  item: CoachSession;
  onEdit: (item: CoachSession) => void;
  onOpenClient: (clientId: number) => void;
  onStatus: (item: CoachSession, status: SessionStatus, chargePackage?: boolean) => void;
}) {
  const canAct = item.status === 'scheduled';
  return (
    <article
      className="coach-operations__session"
      id={'meeting-' + item.id}
      tabIndex={-1}
      data-testid={'coach-session-' + item.id}
    >
      {selected && <span className="meeting-current">Выбранная встреча</span>}
      <details className="meeting-details">
        <summary className="yfc-disclosure-summary">
          <span>
            <strong>{sessionTime(item.starts_at)}</strong>
            <small>{item.duration_minutes} мин</small>
          </span>
          <span>
            <strong>{clientName(clients, item.client_id)}</strong>
            <small>
              {formatLabels[item.format]} · {statusLabels[item.status]}
            </small>
          </span>
          <DisclosureIcon />
        </summary>
        <div className="coach-operations__session-main">
          <div className="coach-operations__row-head">
            <button
              className="text-button coach-operations__client-link"
              onClick={() => onOpenClient(item.client_id)}
              type="button"
            >
              {clientName(clients, item.client_id)}
            </button>
            <Badge tone={sessionTone(item.status)}>{statusLabels[item.status]}</Badge>
          </div>
          <span className="coach-operations__secondary">
            {formatLabels[item.format]}
            {item.location ? ` · ${item.location}` : ''}
            {item.package_id ? ` · пакет: ${item.package_balance ?? '—'} осталось` : ''}
          </span>
          {item.client_timezone && (
            <span className="coach-operations__secondary">
              У клиента ·{' '}
              {new Intl.DateTimeFormat('ru-RU', {
                timeZone: item.client_timezone,
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
                timeZoneName: 'short',
              }).format(new Date(item.starts_at_utc))}
            </span>
          )}
          {item.private_note && (
            <p>
              <strong>Только для меня · </strong>
              {item.private_note}
            </p>
          )}
        </div>
        <div className="coach-operations__row-actions">
          {item.status === 'scheduled' && (
            <Button onClick={() => onEdit(item)} type="button" variant="secondary">
              Изменить
            </Button>
          )}
          {canAct && (
            <>
              <Button onClick={() => onStatus(item, 'completed')} type="button">
                Завершить
              </Button>
              <Button onClick={() => onStatus(item, 'no_show')} type="button" variant="secondary">
                Не пришёл
              </Button>
              <Button onClick={() => onStatus(item, 'cancelled')} type="button" variant="danger">
                Отменить
              </Button>
            </>
          )}
        </div>
        {canAct && item.package_id && (
          <div className="coach-operations__policy-hint">
            «Не пришёл» не списывает пакет автоматически. Списание можно подтвердить отдельно.
            <button
              className="text-button"
              onClick={() => onStatus(item, 'no_show', true)}
              type="button"
            >
              Не пришёл · списать
            </button>
          </div>
        )}
      </details>
    </article>
  );
}

function CoachOperationsOverview({
  sessions,
  tasks,
  lowPackageCount,
  paymentCount,
  onNavigate,
}: {
  sessions: CoachSession[];
  tasks: CoachTask[];
  lowPackageCount: number;
  paymentCount: number;
  onNavigate?: (tool: CoachTool) => void;
}) {
  const nextSession = sessions[0];
  const totalFacts = sessions.length + tasks.length + lowPackageCount + paymentCount;
  return (
    <section className="coach-operations__overview" aria-labelledby="coach-overview-title">
      <div className="coach-operations__section-head">
        <div>
          <span className="eyebrow">Рабочий обзор</span>
          <h3 id="coach-overview-title">Что дальше</h3>
        </div>
        <Badge>{totalFacts}</Badge>
      </div>
      <div className="coach-operations__overview-list">
        <button
          className="coach-operations__overview-row"
          onClick={() => onNavigate?.('schedule')}
          type="button"
        >
          <span>
            <strong>Расписание и встречи</strong>
            <small>
              {nextSession
                ? `${nextSession.client_name || 'Клиент'} · ${sessionSummary(nextSession)}`
                : 'Сегодня встреч пока нет'}
            </small>
          </span>
          <Badge tone={sessions.length ? 'warning' : 'neutral'}>{sessions.length}</Badge>
          <Icon name="arrow-right" size={16} />
        </button>
        <button
          className="coach-operations__overview-row"
          onClick={() => onNavigate?.('tasks')}
          type="button"
        >
          <span>
            <strong>Задачи клиентов</strong>
            <small>
              {tasks.length ? 'Есть задачи, требующие действия' : 'На сегодня задач нет'}
            </small>
          </span>
          <Badge tone={tasks.length ? 'warning' : 'neutral'}>{tasks.length}</Badge>
          <Icon name="arrow-right" size={16} />
        </button>
        <button
          className="coach-operations__overview-row"
          onClick={() => onNavigate?.('finance')}
          type="button"
        >
          <span>
            <strong>Пакеты и оплаты</strong>
            <small>
              {lowPackageCount + paymentCount
                ? 'Есть финансовые факты для проверки'
                : 'Новых финансовых фактов нет'}
            </small>
          </span>
          <Badge tone={lowPackageCount + paymentCount ? 'warning' : 'neutral'}>
            {lowPackageCount + paymentCount}
          </Badge>
          <Icon name="arrow-right" size={16} />
        </button>
      </div>
    </section>
  );
}

type Operation = CoachTask | CoachSession | CoachPackage | CoachPayment;

function describeOperation(record: Operation, zone: string) {
  if ('title' in record)
    return {
      kind: 'task',
      label: 'Задача',
      title: record.title,
      detail:
        record.state === 'completed'
          ? 'Закрыта'
          : deadlineLabel(record.due_at_utc, zone, new Date()),
      note: record.reason,
    };
  if ('starts_at_utc' in record)
    return {
      kind: 'session',
      label: 'Встреча',
      title: appointmentLabel(record.starts_at_utc, zone),
      detail: [
        statusLabels[record.status],
        record.duration_minutes + ' мин',
        formatLabels[record.format],
      ].join(' · '),
      note: record.location,
    };
  if ('expected_amount_minor' in record)
    return {
      kind: 'payment',
      label: 'Платёж',
      title:
        money(record.paid_amount_minor, record.currency) +
        ' из ' +
        money(record.expected_amount_minor, record.currency),
      detail: paymentStatusLabels[record.status],
      note: record.payment_date && dateLabel(record.payment_date),
    };
  return {
    kind: 'package',
    label: 'Пакет',
    title: record.name,
    detail: packageStateLabels[record.state],
    note:
      record.counts_sessions && record.balance != null
        ? 'Осталось занятий: ' + record.balance + ' из ' + record.included_sessions
        : null,
  };
}

export function CoachOperationDetail({
  target,
  clients,
  timezone,
  owner,
}: {
  target: OperationTarget | 'invalid';
  clients: Client[] | undefined;
  timezone?: string | null;
  owner: number;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const recipient =
    target !== 'invalid' && clients ? practiceRoster(clients).get(target.clientId) : undefined;
  const query = useQuery({
    queryKey: [
      'coach',
      'client',
      target === 'invalid' ? null : target.clientId,
      'operation',
      owner,
      target,
    ],
    queryFn: ({ signal }) => {
      if (target === 'invalid') throw new Error('Запись недоступна');
      return api<Operation>(
        `/api/v1/coach/clients/${target.clientId}/operations/${target.kind}/${target.id}`,
        { signal },
      );
    },
    enabled: !!recipient,
    retry: false,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
  });
  const record = query.data;
  const detail =
    record &&
    target !== 'invalid' &&
    record.id === target.id &&
    record.client_id === target.clientId
      ? describeOperation(record, timezone || 'Europe/Moscow')
      : undefined;
  const loading =
    target !== 'invalid' &&
    (!clients || (recipient && !query.isError && (!query.isFetchedAfterMount || query.isPending)));
  useEffect(() => {
    if (!loading) heading.current?.focus({ preventScroll: true });
  }, [loading]);
  if (loading) return <LoadingState />;
  if (!recipient || query.isError || target === 'invalid' || !detail || target.kind !== detail.kind)
    return (
      <EmptyState title="Запись недоступна" text="Вернитесь к событиям, чтобы обновить список." />
    );
  return (
    <section
      className="coach-operations"
      data-testid="coach-operation"
      aria-labelledby="operation-title"
    >
      <h2 id="operation-title" ref={heading} tabIndex={-1}>
        {detail.label} №{target.id}
      </h2>
      <div className="coach-operations__fact-row">
        <div>
          <strong>{recipient}</strong>
          <span>{detail.title}</span>
          <span>{detail.detail}</span>
          {detail.note && <small>{detail.note}</small>}
        </div>
      </div>
    </section>
  );
}

export function CoachOperationsPanel({
  clients,
  onOpenClient,
  timezone,
  onDemoStep,
  surface = 'overview',
  onPeriod,
  onNavigate,
}: {
  clients: Client[];
  onOpenClient: (clientId: number) => void;
  timezone?: string | null;
  onDemoStep?: (step: 'task') => void;
  surface?: CoachOperationsSurface;
  onPeriod?: (id: number) => void;
  onNavigate?: (tool: CoachTool) => void;
}) {
  const queryClient = useQueryClient();
  const { toast } = useFeedback();
  const timezoneName = timezone || detectedTimeZone();
  const today = dateInputValue(new Date(), timezoneName);
  const [selectedDate, setSelectedDate] = useState(today);
  const [composer, setComposer] = useState<Composer>(null);
  const lastFocused = useRef<number | null>(null);
  const [saved, setSaved] = useState<
    Pick<CoachSession, 'id' | 'starts_at_utc' | 'duration_minutes' | 'client_id'> & {
      count: number;
    }
  >();
  const [target, setTarget] = useState<number>();
  const sessionRequest = useRef<{ body: string; key: string } | null>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const activeSaved =
    saved && clients.some((c) => c.id === saved.client_id && c.status === 'active')
      ? saved
      : undefined;
  useEffect(() => {
    if (activeSaved) confirmation.current?.focus();
  }, [activeSaved]);
  useEffect(() => {
    if (composer)
      document
        .getElementById('crm-' + composer + '-client')
        ?.closest('form')
        ?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [composer]);

  const [view, setView] = useState<ViewMode>('day');

  const [editingSessionId, setEditingSessionId] = useState<number | null>(null);
  const [editingPaymentId, setEditingPaymentId] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [sessionDraft, setSessionDraft] = useState<SessionDraft>(() =>
    defaultSessionDraft(today, clients),
  );
  const [taskTitle, setTaskTitle] = useState('');
  const [taskKind, setTaskKind] = useState<TaskKind>('other');
  const [taskClientId, setTaskClientId] = useState('');
  const [taskDate, setTaskDate] = useState(today);
  const [packageName, setPackageName] = useState('Сопровождение');
  const [packageClientId, setPackageClientId] = useState('');
  const [packageCount, setPackageCount] = useState('10');
  const [paymentClientId, setPaymentClientId] = useState('');
  const [paymentExpected, setPaymentExpected] = useState('');
  const [paymentPaid, setPaymentPaid] = useState('');
  const [paymentCurrency, setPaymentCurrency] = useState('RUB');
  const [paymentDate, setPaymentDate] = useState('');
  const [paymentPackage, setPaymentPackage] = useState('');

  const rangeStart = calendarWeek(selectedDate)[0] ?? selectedDate;
  const rangeEnd = addCalendarDays(rangeStart, 6);
  const clientsWithId = useMemo(
    () => clients.filter((client): client is Client & { id: number } => client.id != null),
    [clients],
  );
  const recipients = useMemo(() => practiceRoster(clientsWithId), [clientsWithId]);
  const operations = useQuery<CoachOperationsToday>({
    queryKey: queryKeys.trainer.operationsToday,
    queryFn: () => api<CoachOperationsToday>('/api/v1/coach/operations/today'),
  });
  const agenda = useQuery<CoachAgenda>({
    queryKey: [...queryKeys.trainer.agenda(rangeStart, rangeEnd), timezoneName],
    queryFn: () =>
      api<CoachAgenda>(
        `/api/v1/coach/agenda?date_from=${encodeURIComponent(rangeStart)}&date_to=${encodeURIComponent(rangeEnd)}`,
      ),
    enabled: surface === 'schedule',
  });
  const packages = useQuery<CoachPackage[]>({
    queryKey: queryKeys.trainer.packages,
    queryFn: () => api<CoachPackage[]>('/api/v1/coach/packages'),
    enabled: surface === 'finance' || composer === 'session' || composer === 'payment',
  });
  const payments = useQuery<CoachPayment[]>({
    queryKey: queryKeys.trainer.payments,
    queryFn: () => api<CoachPayment[]>('/api/v1/coach/payments'),
    enabled: surface === 'finance',
  });
  const taskList = useQuery<CoachTask[]>({
    queryKey: queryKeys.trainer.tasks,
    queryFn: () => api<CoachTask[]>('/api/v1/coach/tasks?state=open'),
    enabled: surface === 'tasks',
  });

  const visibleSessions = useMemo(() => {
    const items = agenda.data?.items ?? [];
    return items
      .filter((item) => view === 'week' || sessionDate(item.starts_at) === selectedDate)
      .sort((left, right) => Date.parse(left.starts_at_utc) - Date.parse(right.starts_at_utc));
  }, [agenda.data?.items, selectedDate, view]);

  const countsByDate = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of agenda.data?.items ?? []) {
      counts.set(sessionDate(item.starts_at), (counts.get(sessionDate(item.starts_at)) ?? 0) + 1);
    }
    return counts;
  }, [agenda.data?.items]);

  useEffect(() => {
    if (!target || lastFocused.current === target || !visibleSessions.some((s) => s.id === target))
      return;
    lastFocused.current = target;
    const el = document.getElementById('meeting-' + target);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, [target, visibleSessions]);
  function selectDay(day: string) {
    setTarget(undefined);
    setSelectedDate(day);
  }
  const mutation = useMutation({
    mutationFn: async ({
      body,
      method,
      path,
      key,
    }: {
      body: unknown;
      method: 'POST' | 'PATCH';
      path: string;
      key?: string;
    }) => {
      const options = { method, body, headers: { 'Idempotency-Key': key ?? randomKey() } };
      if (path === '/api/v1/coach/sessions' && method === 'POST') {
        return api<CoachSession[]>(path, options);
      }
      await api(path, options);
    },
    onSuccess: async (created) => {
      if (created?.length) {
        const { id, client_id, starts_at_utc, duration_minutes } = created[0]!;
        setSaved({ id, client_id, starts_at_utc, duration_minutes, count: created.length });
        sessionRequest.current = null;
      }
      setComposer(null);
      setEditingSessionId(null);
      setEditingPaymentId(null);
      setFormError(null);
      if (!created?.length) toast('Операция сохранена');
      await invalidateCrm(queryClient);
    },
    onError: (reason) =>
      setFormError(reason instanceof Error ? reason.message : 'Не удалось сохранить'),
  });

  const openNewSession = () => {
    setSaved(undefined);
    setTarget(undefined);
    lastFocused.current = null;
    sessionRequest.current = null;
    setFormError(null);
    setEditingSessionId(null);
    setSessionDraft(defaultSessionDraft(selectedDate, clients));
    setComposer('session');
  };

  const openNewPayment = () => {
    setFormError(null);
    setEditingPaymentId(null);
    setPaymentClientId(String(clientsWithId[0]?.id ?? ''));
    setPaymentPackage('');
    setPaymentDate('');
    setPaymentExpected('');
    setPaymentPaid('');
    setPaymentCurrency('RUB');
    setComposer('payment');
  };

  const openNewTask = () => {
    setFormError(null);
    setTaskTitle('');
    setTaskKind('other');
    setTaskClientId('');
    setTaskDate(today);
    setComposer('task');
  };

  const openNewPackage = () => {
    setFormError(null);
    setPackageName('Сопровождение');
    setPackageClientId('');
    setPackageCount('10');
    setComposer('package');
  };

  const editPayment = (item: CoachPayment) => {
    setFormError(null);
    setEditingPaymentId(item.id);
    setPaymentClientId(String(item.client_id));
    setPaymentPackage(String(item.package_id ?? ''));
    setPaymentDate(item.payment_date ?? '');
    setPaymentExpected(String(item.expected_amount_minor / 100));
    setPaymentPaid(String(item.paid_amount_minor / 100));
    setPaymentCurrency(item.currency);
    setComposer('payment');
  };

  const editSession = (item: CoachSession) => {
    setSaved(undefined);
    setTarget(undefined);
    setFormError(null);
    setEditingSessionId(item.id);
    setSessionDraft({
      clientId: String(item.client_id),
      date: sessionDate(item.starts_at),
      time: sessionTime(item.starts_at),
      duration: String(item.duration_minutes),
      format: item.format,
      location: item.location ?? '',
      privateNote: item.private_note ?? '',
      packageId: item.package_id ? String(item.package_id) : '',
      repeatWeekly: false,
      occurrenceCount: '4',
    });
    setComposer('session');
  };

  const changeSessionStatus = (
    item: CoachSession,
    status: SessionStatus,
    chargePackage?: boolean,
  ) => {
    mutation.mutate({
      method: 'PATCH',
      path: `/api/v1/coach/sessions/${item.id}`,
      body: { status, apply_to: 'occurrence', charge_package: chargePackage ?? null },
    });
  };

  const submitSession = () => {
    if (mutation.isPending) return;
    const clientId = Number(sessionDraft.clientId);
    if (!clientsWithId.some((c) => c.id === clientId && c.status === 'active')) {
      setFormError('Выберите доступного клиента.');
      return;
    }
    const duration = Number(sessionDraft.duration);
    if (!clientId || !sessionDraft.date || !sessionDraft.time || !Number.isInteger(duration)) {
      setFormError('Выберите клиента, дату, время и длительность.');
      return;
    }
    const original = agenda.data?.items.find((s) => s.id === editingSessionId);
    const sameTime =
      original &&
      sessionDate(original.starts_at) === sessionDraft.date &&
      sessionTime(original.starts_at) === sessionDraft.time;
    const body = {
      client_id: clientId,
      starts_at: sameTime ? undefined : `${sessionDraft.date}T${sessionDraft.time}:00`,
      timezone: sameTime ? undefined : timezoneName,
      fold: 0,
      duration_minutes: duration,
      format: sessionDraft.format,
      location: sessionDraft.location || null,
      private_note: sessionDraft.privateNote.trim() || (editingSessionId ? '' : null),
      package_id: sessionDraft.packageId ? Number(sessionDraft.packageId) : null,
      recurrence:
        !editingSessionId && sessionDraft.repeatWeekly
          ? {
              weekdays: [weekdayForDate(sessionDraft.date)],
              occurrence_count: Number(sessionDraft.occurrenceCount) || 4,
            }
          : null,
    };
    // Keep the key on a lost response. An edited payload is a new request.
    const serialized = JSON.stringify(body);
    if (!editingSessionId && sessionRequest.current?.body !== serialized)
      sessionRequest.current = { body: serialized, key: randomKey() };
    mutation.mutate(
      editingSessionId
        ? {
            method: 'PATCH',
            path: `/api/v1/coach/sessions/${editingSessionId}`,
            body: {
              ...body,
              client_id: undefined,
              package_id: undefined,
              recurrence: undefined,
              apply_to: 'occurrence',
            },
          }
        : {
            method: 'POST',
            path: '/api/v1/coach/sessions',
            body,
            key: sessionRequest.current?.key,
          },
    );
  };

  const submitTask = () => {
    const clientId = Number(taskClientId || clientsWithId[0]?.id);
    if (!clientId || !taskTitle.trim()) {
      setFormError('Укажите клиента и короткое название задачи.');
      return;
    }
    mutation.mutate({
      method: 'POST',
      path: '/api/v1/coach/tasks',
      body: {
        client_id: clientId,
        title: taskTitle.trim(),
        kind: taskKind,
        reason: taskKind === 'other' ? null : `Рабочее действие: ${taskKindLabels[taskKind]}.`,
        due_at: `${taskDate}T12:00:00`,
        timezone: timezoneName,
        fold: 0,
      },
    });
  };

  const submitPackage = () => {
    const clientId = Number(packageClientId || clientsWithId[0]?.id);
    const count = Number(packageCount);
    if (!clientId || !packageName.trim() || !Number.isInteger(count) || count < 1) {
      setFormError('Укажите клиента, название и количество встреч.');
      return;
    }
    mutation.mutate({
      method: 'POST',
      path: '/api/v1/coach/packages',
      body: {
        client_id: clientId,
        name: packageName.trim(),
        counts_sessions: true,
        included_sessions: count,
      },
    });
  };

  const submitPayment = () => {
    if (mutation.isPending) return;
    const clientId = Number(paymentClientId);
    if (!clientsWithId.some((c) => c.id === clientId))
      return setFormError('Выберите доступного клиента.');
    if (
      !editingPaymentId &&
      paymentPackage &&
      !packages.data?.some(
        (p) => p.id === Number(paymentPackage) && p.client_id === clientId && p.state === 'active',
      )
    )
      return setFormError('Пакет недоступен. Проверьте клиента и пакет.');
    if (
      editingPaymentId &&
      !paymentDate &&
      payments.data?.some((p) => p.id === editingPaymentId && p.payment_date)
    )
      return setFormError('Укажите дату платежа. Удалить сохранённую дату нельзя.');
    const expectedAmount = parseDecimalDraft(paymentExpected);
    const paidAmount = paymentPaid.trim() === '' ? 0 : parseDecimalDraft(paymentPaid);
    const expected =
      expectedAmount != null && hasDecimalScale(paymentExpected, 2)
        ? Math.round(expectedAmount * 100)
        : null;
    const paid =
      paidAmount != null && (paymentPaid.trim() === '' || hasDecimalScale(paymentPaid, 2))
        ? Math.round(paidAmount * 100)
        : null;
    if (!clientId || expected == null || expected <= 0 || paid == null || paid < 0) {
      setFormError('Укажите стоимость и полученную сумму.');
      return;
    }
    if (paid > expected) {
      setFormError('Полученная сумма не может быть больше ожидаемой.');
      return;
    }
    const body = {
      expected_amount_minor: expected,
      paid_amount_minor: paid,
      currency: paymentCurrency,
      payment_date: paymentDate || null,
    };
    mutation.mutate(
      editingPaymentId
        ? {
            method: 'PATCH',
            path: `/api/v1/coach/payments/${editingPaymentId}`,
            body,
          }
        : {
            method: 'POST',
            path: '/api/v1/coach/payments',
            body: {
              ...body,
              client_id: clientId,
              package_id: paymentPackage ? Number(paymentPackage) : null,
            },
          },
    );
  };

  const renderComposer = () => {
    if (!composer) return null;
    const firstClientId = String(clientsWithId[0]?.id ?? '');
    if (composer === 'session') {
      return (
        <form
          className="coach-operations__form"
          onSubmit={(event) => {
            event.preventDefault();
            submitSession();
          }}
        >
          <div className="coach-operations__form-head">
            <div>
              <span className="eyebrow">{editingSessionId ? 'Перенос' : 'Новая запись'}</span>
              <h3>{editingSessionId ? 'Изменить встречу' : 'Добавить встречу'}</h3>
            </div>
            <Button onClick={() => setComposer(null)} type="button" variant="ghost">
              Закрыть
            </Button>
          </div>
          <div className="coach-operations__form-grid">
            <Field label="Клиент" labelFor="crm-session-client">
              <Select
                id="crm-session-client"
                onChange={(event) =>
                  setSessionDraft((current) => ({
                    ...current,
                    clientId: event.target.value,
                    packageId: '',
                  }))
                }
                disabled={!!editingSessionId}
                value={sessionDraft.clientId}
              >
                {clientsWithId.map((client) => (
                  <option key={client.id} value={client.id}>
                    {clientLabel(client)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Дата" labelFor="crm-session-date">
              <DateInput
                className="ui-input"
                id="crm-session-date"
                onChange={(event) =>
                  setSessionDraft((current) => ({ ...current, date: event.target.value }))
                }

                value={sessionDraft.date}
              />
            </Field>
            <Field label="Время" labelFor="crm-session-time">
              <TimeInput
                className="ui-input"
                id="crm-session-time"
                onChange={(event) =>
                  setSessionDraft((current) => ({ ...current, time: event.target.value }))
                }

                value={sessionDraft.time}
              />
            </Field>
            <Field label="Минут" labelFor="crm-session-duration">
              <Input
                id="crm-session-duration"
                min="15"
                max="480"
                onChange={(event) =>
                  setSessionDraft((current) => ({ ...current, duration: event.target.value }))
                }
                type="number"
                value={sessionDraft.duration}
              />
            </Field>
            <Field label="Формат" labelFor="crm-session-format">
              <Select
                id="crm-session-format"
                onChange={(event) =>
                  setSessionDraft((current) => ({
                    ...current,
                    format: event.target.value as CoachSession['format'],
                  }))
                }
                value={sessionDraft.format}
              >
                {Object.entries(formatLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Место или ссылка" labelFor="crm-session-location">
              <Input
                id="crm-session-location"
                onChange={(event) =>
                  setSessionDraft((current) => ({ ...current, location: event.target.value }))
                }
                value={sessionDraft.location}
              />
            </Field>
            <Field label="Пакет" labelFor="crm-session-package" hint="Необязательно">
              <Select
                id="crm-session-package"
                disabled={!!editingSessionId}
                onChange={(event) =>
                  setSessionDraft((current) => ({ ...current, packageId: event.target.value }))
                }
                value={sessionDraft.packageId}
              >
                <option value="">Без пакета</option>
                {(packages.data ?? [])
                  .filter((item) => item.client_id === Number(sessionDraft.clientId))
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.client_name} · {item.name}
                    </option>
                  ))}
              </Select>
            </Field>
          </div>
          <Field
            label="Приватная заметка"
            hint="Только для вас. Клиент увидит время, формат и статус встречи."
            labelFor="crm-session-note"
          >
            <textarea
              className="ui-input coach-operations__textarea"
              id="crm-session-note"
              maxLength={2000}
              onChange={(event) =>
                setSessionDraft((current) => ({ ...current, privateNote: event.target.value }))
              }
              rows={3}
              value={sessionDraft.privateNote}
            />
          </Field>
          {!editingSessionId && (
            <label className="coach-operations__checkbox">
              <input
                checked={sessionDraft.repeatWeekly}
                onChange={(event) =>
                  setSessionDraft((current) => ({ ...current, repeatWeekly: event.target.checked }))
                }
                type="checkbox"
              />
              <span>Повторять еженедельно</span>
              {sessionDraft.repeatWeekly && (
                <Input
                  aria-label="Количество повторений"
                  min="1"
                  max="52"
                  onChange={(event) =>
                    setSessionDraft((current) => ({
                      ...current,
                      occurrenceCount: event.target.value,
                    }))
                  }
                  type="number"
                  value={sessionDraft.occurrenceCount}
                />
              )}
            </label>
          )}
          <div className="coach-operations__form-actions">
            <Button disabled={mutation.isPending || clientsWithId.length === 0} type="submit">
              {mutation.isPending
                ? 'Сохраняем…'
                : editingSessionId
                  ? 'Сохранить перенос'
                  : 'Записать'}
            </Button>
          </div>
        </form>
      );
    }
    return (
      <form
        className="coach-operations__form"
        onSubmit={(event) => {
          event.preventDefault();
          if (composer === 'task') submitTask();
          if (composer === 'package') submitPackage();
          if (composer === 'payment') submitPayment();
        }}
      >
        <div className="coach-operations__form-head">
          <div>
            <span className="eyebrow">Быстрый факт</span>
            <h3>
              {composer === 'task'
                ? 'Новая задача'
                : composer === 'package'
                  ? 'Новый пакет'
                  : editingPaymentId
                    ? 'Изменить запись об оплате'
                    : 'Учёт оплаты'}
            </h3>
          </div>
          <Button onClick={() => setComposer(null)} type="button" variant="ghost">
            Закрыть
          </Button>
        </div>
        <div className="coach-operations__form-grid">
          <Field label="Клиент" labelFor="crm-fact-client">
            <Select
              id="crm-fact-client"
              disabled={composer === 'payment' && !!editingPaymentId}
              onChange={(event) => {
                const value = event.target.value;
                if (composer === 'task') setTaskClientId(value);
                if (composer === 'package') setPackageClientId(value);
                if (composer === 'payment') {
                  setPaymentClientId(value);
                  setPaymentPackage('');
                }
              }}
              value={
                composer === 'task'
                  ? taskClientId || firstClientId
                  : composer === 'package'
                    ? packageClientId || firstClientId
                    : paymentClientId
              }
            >
              {clientsWithId.map((client) => (
                <option key={client.id} value={client.id}>
                  {clientLabel(client)}
                </option>
              ))}
            </Select>
          </Field>
          {composer === 'task' && (
            <>
              <Field label="Что сделать" labelFor="crm-task-title">
                <Input
                  id="crm-task-title"
                  onChange={(event) => setTaskTitle(event.target.value)}
                  placeholder="Например, отправить обратную связь"
                  value={taskTitle}
                />
              </Field>
              <Field label="Тип действия" labelFor="crm-task-kind">
                <Select
                  id="crm-task-kind"
                  onChange={(event) => setTaskKind(event.target.value as TaskKind)}
                  value={taskKind}
                >
                  {Object.entries(taskKindLabels).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Срок" labelFor="crm-task-date">
                <DateInput
                  className="ui-input"
                  id="crm-task-date"
                  onChange={(event) => setTaskDate(event.target.value)}

                  value={taskDate}
                />
              </Field>
            </>
          )}
          {composer === 'package' && (
            <>
              <Field label="Название" labelFor="crm-package-name">
                <Input
                  id="crm-package-name"
                  onChange={(event) => setPackageName(event.target.value)}
                  value={packageName}
                />
              </Field>
              <Field label="Встреч в пакете" labelFor="crm-package-count">
                <Input
                  id="crm-package-count"
                  min="1"
                  max="200"
                  onChange={(event) => setPackageCount(event.target.value)}
                  type="number"
                  value={packageCount}
                />
              </Field>
            </>
          )}
          {composer === 'payment' && (
            <>
              <Field label="Пакет занятий" labelFor="crm-payment-package">
                <Select
                  id="crm-payment-package"
                  disabled={!!editingPaymentId || packages.isPending || packages.isError}
                  value={paymentPackage}
                  onChange={(e) => setPaymentPackage(e.target.value)}
                >
                  <option value="">Отдельная оплата без пакета</option>
                  {packages.data
                    ?.filter(
                      (p) =>
                        p.client_id === Number(paymentClientId) &&
                        (p.state === 'active' || p.id === Number(paymentPackage)),
                    )
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · №{p.id}
                      </option>
                    ))}
                </Select>
              </Field>
              {packages.isError && (
                <p role="alert">Не удалось загрузить пакеты. Можно записать отдельную оплату.</p>
              )}
              <Field label="Стоимость" labelFor="crm-payment-expected">
                <Input
                  id="crm-payment-expected"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  onChange={(event) => setPaymentExpected(event.target.value)}
                  type="text"
                  value={paymentExpected}
                />
              </Field>
              <Field label="Получено" labelFor="crm-payment-paid">
                <Input
                  id="crm-payment-paid"
                  inputMode="decimal"
                  min="0"
                  step="0.01"
                  onChange={(event) => setPaymentPaid(event.target.value)}
                  type="text"
                  value={paymentPaid}
                />
              </Field>
              <Field label="Валюта" labelFor="crm-payment-currency">
                <Input
                  id="crm-payment-currency"
                  maxLength={3}
                  onChange={(event) => setPaymentCurrency(event.target.value.toUpperCase())}
                  value={paymentCurrency}
                />
              </Field>
              <Field label="Дата платежа" labelFor="crm-payment-date">
                <DateInput
                  id="crm-payment-date"
                  className="ui-input"
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                />
              </Field>
              {!paymentDate && (
                <p>Без даты платёж сохранится отдельно и не войдёт в поступления за месяц.</p>
              )}
            </>
          )}
        </div>
        <div className="coach-operations__form-actions">
          <Button disabled={mutation.isPending || clientsWithId.length === 0} type="submit">
            {mutation.isPending
              ? 'Сохраняем…'
              : editingPaymentId
                ? 'Сохранить изменения'
                : 'Сохранить'}
          </Button>
        </div>
      </form>
    );
  };

  const operationData = operations.data;
  const tasks = [...(operationData?.overdue_tasks ?? []), ...(operationData?.due_tasks ?? [])];
  const focusedTasks = surface === 'tasks' ? (taskList.data ?? []) : tasks;
  const focusedPackages =
    surface === 'finance' ? (packages.data ?? []) : operationData?.low_packages;
  const packagesById = new Map(focusedPackages?.map((p) => [p.id, p]));
  const focusedPayments = payments.data ?? [];

  return (
    <section
      className="coach-operations"
      data-surface={surface}
      data-testid="coach-operations"
      aria-labelledby="coach-operations-title"
    >
      <header className="coach-operations__header">
        <div>
          <span className="eyebrow">
            {surface === 'overview'
              ? 'Бизнес-операции'
              : surface === 'schedule'
                ? 'Расписание'
                : surface === 'tasks'
                  ? 'Следующий шаг'
                  : 'Факты оплаты'}
          </span>
          <h2 id="coach-operations-title">
            {surface === 'overview'
              ? 'Короткий рабочий обзор'
              : surface === 'schedule'
                ? 'Встречи'
                : surface === 'tasks'
                  ? 'Задачи клиентов'
                  : 'Пакеты и оплаты'}
          </h2>
          <p>
            {surface === 'overview'
              ? 'Сначала ближайшее действие, подробности — в отдельном рабочем разделе.'
              : surface === 'schedule'
                ? formatTimeZoneLabel(timezoneName)
                : surface === 'tasks'
                  ? 'Открытые и просроченные задачи клиентов в одном списке.'
                  : 'За всё время. Оплаты без связи с пакетом показаны отдельно.'}
          </p>
        </div>
        <div className="coach-operations__header-actions app-action-group">
          {(surface === 'overview' || surface === 'schedule') && (
            <Button onClick={openNewSession} type="button">
              Новая встреча
            </Button>
          )}
          {surface === 'tasks' && (
            <Button onClick={openNewTask} type="button">
              Новая задача
            </Button>
          )}
          {surface === 'finance' && (
            <>
              <Button onClick={openNewPackage} type="button" variant="secondary">
                Новый пакет
              </Button>
              <Button onClick={openNewPayment} type="button">
                Учесть оплату
              </Button>
            </>
          )}
        </div>
      </header>

      {surface === 'overview' && (
        <CoachOperationsOverview
          lowPackageCount={operationData?.low_packages?.length ?? 0}
          onNavigate={onNavigate}
          paymentCount={operationData?.payment_facts?.length ?? 0}
          sessions={operationData?.sessions ?? []}
          tasks={tasks}
        />
      )}

      {activeSaved && (
        <div className="meeting-saved" role="status" tabIndex={-1} ref={confirmation}>
          <span>
            <Icon name="check" size={16} /> Запись сохранена
          </span>
          <h3>
            {activeSaved.count > 1 ? 'Серия встреч создана. Первая встреча' : 'Встреча создана на'}{' '}
            <time dateTime={activeSaved.starts_at_utc}>
              {appointmentLabel(activeSaved.starts_at_utc, timezoneName)}
            </time>
          </h3>
          <p>
            {clientName(clients, activeSaved.client_id)} · {activeSaved.duration_minutes} мин ·{' '}
            {formatTimeZoneLabel(timezoneName)}
          </p>
          <div className="meeting-saved__actions">
            {surface === 'schedule' && (
              <Button
                onClick={() => {
                  setView('day');
                  setSelectedDate(
                    dateInputValue(new Date(activeSaved.starts_at_utc), timezoneName),
                  );
                  setTarget(activeSaved.id);
                  setSaved(undefined);
                }}
              >
                Открыть встречу
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                setSaved(undefined);
                document.getElementById('coach-agenda-title')?.focus();
              }}
            >
              Остаться здесь
            </Button>
          </div>
        </div>
      )}
      {composer === 'session' && renderComposer()}
      {surface === 'finance' && (
        <div className="coach-operations__metrics" aria-label="Сводка операций сегодня">
          <div>
            <span>Встречи</span>
            <strong>{operationData?.sessions?.length ?? '—'}</strong>
          </div>
          <div>
            <span>Задачи</span>
            <strong>{tasks.length || '—'}</strong>
          </div>
          <div>
            <span>Пакеты ≤ 2</span>
            <strong>{operationData?.low_packages?.length || '—'}</strong>
          </div>
          <div>
            <span>Оплаты</span>
            <strong>{operationData?.payment_facts?.length || '—'}</strong>
          </div>
        </div>
      )}

      {surface === 'schedule' && (
        <>
          {view === 'week' ? (
            <WeekStrip
              anchorDate={selectedDate}
              ariaLabel="Неделя встреч"
              getDayMeta={(day) => {
                const count = countsByDate.get(day) ?? 0;
                return count
                  ? {
                      status: {
                        key: 'planned',
                        label: `${count} ${count === 1 ? 'встреча' : 'встречи'}`,
                        pictogram: 'planned',
                      },
                    }
                  : {};
              }}
              mode="overview"
              navigation={{
                onNext: () => selectDay(addCalendarDays(rangeStart, 7)),
                onPrevious: () => selectDay(addCalendarDays(rangeStart, -7)),
              }}
              title="Рабочая неделя"
              today={today}
            />
          ) : (
            <WeekStrip
              anchorDate={selectedDate}
              ariaLabel="Выберите день для расписания"
              getDayMeta={(day) => {
                const count = countsByDate.get(day) ?? 0;
                return count
                  ? {
                      status: {
                        key: 'planned',
                        label: `${count} ${count === 1 ? 'встреча' : 'встречи'}`,
                        pictogram: 'planned',
                      },
                    }
                  : {};
              }}
              mode="picker"
              navigation={{
                onNext: () => selectDay(addCalendarDays(rangeStart, 7)),
                onPrevious: () => selectDay(addCalendarDays(rangeStart, -7)),
              }}
              onSelect={selectDay}
              selectedDate={selectedDate}
              title="Рабочий день"
              today={today}
            />
          )}
          <div className="calendar-key">
            <span>Значок календаря — есть встречи</span>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setView('day');
                selectDay(today);
              }}
            >
              Сегодня
            </button>
          </div>

          <section className="coach-operations__agenda" aria-labelledby="coach-agenda-title">
            <div className="coach-operations__section-head">
              <h3 tabIndex={-1} id="coach-agenda-title">
                {view === 'day'
                  ? new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long' }).format(
                      new Date(selectedDate + 'T12:00:00'),
                    )
                  : `${dateLabel(rangeStart)} — ${dateLabel(rangeEnd)}`}
              </h3>
              <Badge>{visibleSessions.length}</Badge>
            </div>
            <div className="coach-operations__toolbar">
              <SegmentedControl
                ariaLabel="Режим просмотра расписания"
                onChange={(value) => setView(value as ViewMode)}
                options={[
                  { label: 'День', value: 'day' },
                  { label: 'Неделя', value: 'week' },
                ]}
                value={view}
              />
            </div>
            {target &&
              !agenda.isFetching &&
              !agenda.error &&
              !visibleSessions.some((item) => item.id === target) && (
                <p role="status">Встреча недоступна. Обновите расписание.</p>
              )}
            {agenda.isPending ? (
              <LoadingState label="Собираем расписание…" />
            ) : agenda.error ? (
              <ErrorState
                message={
                  agenda.error instanceof Error ? agenda.error.message : 'Расписание недоступно'
                }
                retry={() => void agenda.refetch()}
              />
            ) : visibleSessions.length === 0 ? (
              <EmptyState
                title="Встреч пока нет"
                text="Добавьте запись или выберите другой день."
              />
            ) : (
              <div className="coach-operations__session-list">
                {visibleSessions.map((item) => (
                  <SessionRow
                    clients={clients}
                    selected={item.id === target}
                    item={item}
                    key={item.id}
                    onEdit={editSession}
                    onOpenClient={onOpenClient}
                    onStatus={changeSessionStatus}
                  />
                ))}
              </div>
            )}
          </section>
          <div className="coach-operations__quick-actions">
            <Button onClick={openNewTask} type="button" variant="secondary">
              Задача
            </Button>
            <Button onClick={openNewPackage} type="button" variant="secondary">
              Пакет
            </Button>
            <Button onClick={openNewPayment} type="button" variant="secondary">
              Учёт оплаты
            </Button>
          </div>
        </>
      )}

      {(surface === 'tasks' || surface === 'finance') && (
        <div className="coach-operations__facts-grid">
          {surface === 'tasks' && (
            <section className="coach-operations__fact-card" aria-labelledby="coach-tasks-title">
              <div className="coach-operations__section-head">
                <div>
                  <span className="eyebrow">Следующий шаг</span>
                  <h3 id="coach-tasks-title" onFocus={() => onDemoStep?.('task')} tabIndex={-1}>
                    Задачи клиентов
                  </h3>
                </div>
                <Badge tone={focusedTasks.length ? 'warning' : 'neutral'}>
                  {focusedTasks.length}
                </Badge>
              </div>
              {taskList.error ? (
                <ErrorState message="Задачи недоступны" retry={() => void taskList.refetch()} />
              ) : taskList.isPending ? (
                <LoadingState label="Загружаем задачи…" />
              ) : focusedTasks.length === 0 ? (
                <p className="muted">
                  {surface === 'tasks' ? 'Открытых задач нет.' : 'На сегодня задач нет.'}
                </p>
              ) : (
                <div className="coach-operations__fact-list">
                  {focusedTasks.map((task) => (
                    <div className="coach-operations__fact-row" key={task.id}>
                      <div>
                        <strong>{task.title}</strong>
                        <span>
                          {clientName(clients, task.client_id)} · {taskKindLabels[task.kind]} ·{' '}
                          <time dateTime={task.due_at_utc || task.due_at}>
                            {deadlineLabel(
                              task.due_at_utc || task.due_at,
                              timezoneName,
                              new Date(),
                            )}
                          </time>
                        </span>
                        {task.reason && <small>{task.reason}</small>}
                      </div>
                      <Button
                        onClick={() =>
                          mutation.mutate({
                            method: 'PATCH',
                            path: `/api/v1/coach/tasks/${task.id}/state`,
                            body: { state: 'completed' },
                          })
                        }
                        type="button"
                        variant="secondary"
                      >
                        Закрыть
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {surface === 'finance' && (
            <section className="coach-operations__fact-card" aria-label="История пакетов и оплат">
              <div className="coach-operations__fact-list">
                {packages.isError || payments.isError ? (
                  <ErrorState
                    message="Не удалось загрузить пакеты и оплаты."
                    retry={() => {
                      void packages.refetch();
                      void payments.refetch();
                    }}
                  />
                ) : packages.isPending || payments.isPending ? (
                  <LoadingState label="Загружаем пакеты и оплаты…" />
                ) : (
                  <>
                    {!focusedPackages?.length && !focusedPayments.length && (
                      <p className="muted">Пакетов и оплат пока нет.</p>
                    )}
                    {focusedPayments.map((item) => {
                      const pkg = item.package_id ? packagesById.get(item.package_id) : undefined;
                      const cancelled = item.status === 'cancelled';
                      const known =
                        Number.isSafeInteger(item.paid_amount_minor) &&
                        Number.isSafeInteger(item.expected_amount_minor) &&
                        item.expected_amount_minor > 0;
                      return (
                        <article className="payment-record" key={item.id}>
                          <div>
                            <strong>{recipients.get(item.client_id) ?? item.client_name}</strong>
                            <p>
                              {item.period_id
                                ? 'Сопровождение'
                                : item.package_id
                                  ? (pkg?.name ?? 'Пакет №' + item.package_id)
                                  : 'Отдельная оплата без пакета'}
                            </p>
                            {pkg?.counts_sessions && (
                              <p>
                                Осталось занятий · {pkg.balance} из {pkg.included_sessions}
                              </p>
                            )}
                          </div>
                          <Badge
                            tone={
                              item.status === 'paid' ? 'success' : cancelled ? 'neutral' : 'warning'
                            }
                          >
                            {paymentStatusLabels[item.status]}
                          </Badge>
                          {known ? (
                            <>
                              <div className="practice-row">
                                <b>{money(item.paid_amount_minor, item.currency)}</b>
                                <span>из {money(item.expected_amount_minor, item.currency)}</span>
                              </div>
                              {!cancelled && (
                                <>
                                  <progress
                                    aria-label={item.package_id ? 'Оплачено за пакет' : 'Оплачено'}
                                    value={item.paid_amount_minor}
                                    max={item.expected_amount_minor}
                                  />
                                  <div className="practice-row">
                                    <span>
                                      {item.period_id
                                        ? 'Остаток по периоду'
                                        : item.package_id
                                          ? 'Остаток по пакету'
                                          : 'Осталось оплатить'}
                                    </span>
                                    <b>
                                      {money(
                                        item.expected_amount_minor - item.paid_amount_minor,
                                        item.currency,
                                      )}
                                    </b>
                                  </div>
                                </>
                              )}
                            </>
                          ) : (
                            <p>Сумма неизвестна</p>
                          )}
                          {!item.period_id && (
                            <div className="practice-row">
                              <span>Дата платежа</span>
                              <b>
                                {item.payment_date
                                  ? item.payment_date.split('-').reverse().join('.')
                                  : 'Не указана'}
                              </b>
                            </div>
                          )}
                          {cancelled ? (
                            <p>Отменённая запись не входит в поступления.</p>
                          ) : item.period_id ? (
                            <Button
                              onClick={() => onPeriod?.(item.period_id!)}
                              type="button"
                              variant="secondary"
                            >
                              История оплаты
                            </Button>
                          ) : (
                            clientsWithId.some((c) => c.id === item.client_id) && (
                              <Button
                                onClick={() => editPayment(item)}
                                type="button"
                                variant="secondary"
                              >
                                Изменить
                              </Button>
                            )
                          )}
                        </article>
                      );
                    })}
                    {!!focusedPackages?.length && <h3>Занятия и списания</h3>}
                    {(focusedPackages ?? []).map((item) => (
                      <div className="coach-operations__fact-row" key={`package-${item.id}`}>
                        <div>
                          <strong>{recipients.get(item.client_id) ?? item.client_name}</strong>
                          <span>
                            {item.name}
                            {item.counts_sessions
                              ? ' · осталось ' + item.balance + ' из ' + item.included_sessions
                              : ' · без списания занятий'}
                          </span>
                        </div>
                        <PackageHistory item={item} />
                      </div>
                    ))}
                  </>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {formError && (
        <p className="coach-operations__form-error" role="alert">
          {formError}
        </p>
      )}
      {composer !== 'session' && renderComposer()}
    </section>
  );
}

export function CoachClientOperationsCard({
  clientId,
  operationalStatus,
}: {
  clientId: number;
  operationalStatus: Client['operational_status'];
}) {
  const queryClient = useQueryClient();
  const { toast } = useFeedback();
  const operations = useQuery<CoachClientOperations>({
    queryKey: queryKeys.trainer.clientOperations(clientId),
    queryFn: () => api<CoachClientOperations>(`/api/v1/coach/clients/${clientId}/operations`),
  });
  const statusMutation = useMutation({
    mutationFn: (value: Client['operational_status']) =>
      api(`/api/v1/coach/clients/${clientId}/operational-status`, {
        method: 'PATCH',
        body: { operational_status: value },
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.trainer.clients });
      toast('Операционный статус обновлён');
    },
    onError: (reason) =>
      toast(reason instanceof Error ? reason.message : 'Не удалось обновить статус', 'error'),
  });

  if (operations.isPending) return <LoadingState label="Загружаем операционный контекст…" />;
  if (operations.error) {
    return (
      <ErrorState
        message={operations.error instanceof Error ? operations.error.message : 'Данные недоступны'}
        retry={() => void operations.refetch()}
      />
    );
  }
  const data = operations.data;
  return (
    <section className="coach-client-operations" aria-labelledby="coach-client-operations-title">
      <div className="coach-operations__section-head">
        <div>
          <span className="eyebrow">Операционный контекст</span>
          <h3 id="coach-client-operations-title">Встречи, задачи и факты оплаты</h3>
        </div>
        <label className="coach-client-operations__status">
          <span>Статус работы</span>
          <Select
            aria-label="Операционный статус клиента"
            disabled={statusMutation.isPending}
            onChange={(event) =>
              statusMutation.mutate(event.target.value as Client['operational_status'])
            }
            value={operationalStatus}
          >
            <option value="active">В работе</option>
            <option value="paused">Пауза</option>
            <option value="archived">Архив</option>
          </Select>
        </label>
      </div>
      <div className="coach-client-operations__grid">
        <div>
          <span>Встречи</span>
          <strong>{data?.sessions?.length ?? 0}</strong>
        </div>
        <div>
          <span>Открытые задачи</span>
          <strong>{data?.tasks?.filter((item) => item.state === 'open').length ?? 0}</strong>
        </div>
      </div>
      {data?.sessions?.slice(0, 3).map((item) => (
        <div className="coach-client-operations__row" key={`session-${item.id}`}>
          <div>
            <strong>
              <time dateTime={item.starts_at_utc}>
                {appointmentLabel(item.starts_at_utc, item.timezone)}
              </time>
            </strong>
            <span>
              {statusLabels[item.status]} · {formatLabels[item.format]}
            </span>
          </div>
          <Badge tone={sessionTone(item.status)}>{statusLabels[item.status]}</Badge>
        </div>
      ))}
      {data?.packages?.map((item) => (
        <div className="coach-client-operations__row" key={`package-${item.id}`}>
          <div>
            <strong>{item.name}</strong>
            <span>
              {item.counts_sessions ? `Осталось встреч: ${item.balance}` : 'Не списывает встречи'}
            </span>
          </div>
          <PackageHistory item={item} />
          <Badge tone={item.state === 'active' ? 'success' : 'neutral'}>
            {packageStateLabels[item.state]}
          </Badge>
        </div>
      ))}
      {data?.payments?.map((item) => (
        <div className="coach-client-operations__row" key={`payment-${item.id}`}>
          <div>
            <strong>
              Учёт оплаты · {money(item.paid_amount_minor, item.currency)} из{' '}
              {money(item.expected_amount_minor, item.currency)}
            </strong>
            <span>{paymentStatusLabels[item.status]}</span>
          </div>
          <Badge tone={item.status === 'paid' ? 'success' : 'warning'}>
            {paymentStatusLabels[item.status]}
          </Badge>
        </div>
      ))}
    </section>
  );
}

function PackageHistory({ item }: { item: CoachPackage }) {
  const [opened, setOpened] = useState(false);
  const history = useQuery({
    queryKey: ['coach-package-history', item.id, item.charged_sessions, item.reversed_sessions],
    queryFn: () =>
      api<ApiSchemas['PackageRecord'][]>('/api/v1/coach/packages/' + item.id + '/ledger'),
    enabled: opened,
  });
  return (
    <div>
      <Button
        type="button"
        variant="secondary"
        aria-expanded={opened}
        onClick={() => setOpened(!opened)}
      >
        История списаний
      </Button>
      {opened && (
        <div>
          {item.expires_on && <p>Действует до {item.expires_on.split('-').reverse().join('.')}</p>}
          {history.isPending ? (
            <p>Загружаем историю…</p>
          ) : history.isError ? (
            <Button type="button" onClick={() => void history.refetch()}>
              Повторить загрузку
            </Button>
          ) : history.data.length ? (
            history.data.map((r, i) => (
              <p key={i}>
                {r.created_at.slice(0, 10).split('-').reverse().join('.')} ·{' '}
                {r.entry_type === 'charge' ? 'Списано' : 'Возвращено'} {r.quantity} · встреча №
                {r.session_id ?? '—'}
              </p>
            ))
          ) : (
            <p>Списаний пока нет.</p>
          )}
        </div>
      )}
    </div>
  );
}
