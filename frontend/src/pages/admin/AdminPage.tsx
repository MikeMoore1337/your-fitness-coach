import { ActivitySummary, AssistanceSummary } from './ActivitySummary';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppShell } from '../../app/AppShell';
import '../../styles/react.css';
import '../../styles/design-v2.css';
import { useAuth } from '../../app/AuthProvider';
import { api } from '../../shared/api/client';
import type {
  AdminAudit,
  AdminFunnel,
  AdminJob,
  AdminOperationReason,
  AdminRelationship,
  AdminTrainerCapacity,
  AdminUserDetail,
  AdminUserSearchResult,
} from '../../shared/api/types';
import { AppLink, Redirect } from '../../shared/navigation/router';
import { useFeedback } from '../../shared/ui/FeedbackProvider';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingState,
  SegmentedControl,
  Select,
  Surface,
} from '../../shared/ui/common';
import './admin.css';

type AdminView = 'accounts' | 'jobs' | 'funnel' | 'trainer-capacity' | 'audit';

const VIEW_LABELS: Record<AdminView, string> = {
  accounts: 'Аккаунты',
  jobs: 'Задачи',
  funnel: 'Агрегаты',
  'trainer-capacity': 'Ёмкость тренеров',
  audit: 'Аудит',
};

const REASON_LABELS: Record<AdminOperationReason, string> = {
  security_incident: 'Инцидент безопасности',
  abuse: 'Нарушение правил',
  account_recovery: 'Восстановление доступа',
  support_request: 'Запрос поддержки',
  relationship_safety: 'Безопасность связи тренера и клиента',
};

const AUDIT_LABELS: Record<string, string> = {
  'root.account_blocked': 'Аккаунт заблокирован',
  'root.account_unblocked': 'Аккаунт разблокирован',
  'root.trainer_capability_revoked': 'Режим тренера отозван',
  'root.trainer_capability_restored': 'Режим тренера восстановлен',
  'root.coach_relationship_ended': 'Связь тренера и клиента завершена',
  'root.account_export_retried': 'Экспорт данных запущен повторно',
  'trainer_capability.activated': 'Режим тренера включён пользователем',
  'trainer_capability.deactivated': 'Режим тренера отключён пользователем',
  'coach.relation_ended': 'Связь тренера и клиента завершена',
};

const JOB_STATUS_LABELS: Record<string, string> = {
  queued: 'В очереди',
  processing: 'Выполняется',
  sent: 'Отправлено',
  failed: 'Ошибка',
  cancelled: 'Отменено',
  generating: 'Формируется',
  ready: 'Готов',
  expired: 'Истёк',
  error: 'Ошибка',
};

const KPI_LABELS: Record<AdminFunnel['kpis'][number]['key'], string> = {
  activation_rate: 'Начали программу в первые 24 часа',
  time_to_first_useful_action: 'Время до первой начатой тренировки',
  first_workout_completion_rate: 'Завершили первую тренировку',
  first_week_value_rate: 'Получили ценность в первую неделю',
  d1_meaningful_return: 'Вернулись на следующий день',
  d7_meaningful_return: 'Вернулись через неделю',
  d30_meaningful_return: 'Вернулись через 30 дней',
  missed_workout_recovery_conversion: 'Отреагировали на пропуск тренировки',
  recovery_to_completion_rate: 'Завершили восстановленную тренировку',
  time_to_recovery: 'Время до восстановления тренировки',
  nutrition_repeat_rate: 'Повторили запись питания',
  progress_next_action_completion_rate: 'Завершили выбранный шаг после обзора',
  weekly_loop_completion: 'Завершили недельный цикл',
};

function formatKpiValue(kpi: AdminFunnel['kpis'][number]): string {
  if (typeof kpi.median_seconds === 'number') {
    const minutes = Math.floor(kpi.median_seconds / 60);
    if (minutes < 1) return 'меньше минуты';
    if (minutes < 60) return `${minutes} мин`;
    return `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
  }
  return kpi.rate_percent == null ? 'Нет данных' : `${kpi.rate_percent}%`;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  return new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date(value));
}

function formatDurationSeconds(value: number | null | undefined): string {
  if (value == null) return 'Нет данных';
  if (value < 60) return `${Math.round(value)} с`;
  const minutes = Math.floor(value / 60);
  if (minutes < 60) return `${minutes} мин`;
  return `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`;
}

function capacityBandLabel(band: AdminTrainerCapacity['capacity_bands'][number]['band']): string {
  return {
    '0_9': 'До 10 клиентов',
    '10_29': '10–29 клиентов',
    '30_99': '30–99 клиентов',
    '100_plus': '100+ клиентов',
  }[band];
}

function userName(user: AdminUserSearchResult | AdminUserDetail): string {
  return user.display_name || user.username || `Аккаунт #${user.id}`;
}

function jobTone(status: string): 'neutral' | 'success' | 'warning' | 'danger' {
  if (status === 'ready' || status === 'sent') return 'success';
  if (status === 'failed' || status === 'error') return 'danger';
  if (status === 'processing' || status === 'generating' || status === 'queued') return 'warning';
  return 'neutral';
}

function JobRows({
  jobs,
  pending,
  onRetry,
}: {
  jobs: AdminJob[];
  pending: boolean;
  onRetry(job: AdminJob): void;
}) {
  if (!jobs.length) {
    return (
      <EmptyState title="Задач пока нет" text="Статусы появятся после операций пользователя." />
    );
  }
  return (
    <div className="admin-rows" role="list">
      {jobs.map((job) => (
        <article className="admin-row" key={job.job_id} role="listitem">
          <div className="admin-row__main">
            <strong>{job.kind === 'notification' ? 'Уведомление' : 'Экспорт данных'}</strong>
            <span className="admin-code">
              {job.job_id} · аккаунт #{job.user_id}
            </span>
            <span className="muted">
              Создано {formatDate(job.created_at)}
              {job.attempt_count != null ? ` · попыток ${job.attempt_count}` : ''}
            </span>
          </div>
          <div className="admin-row__actions">
            <Badge tone={jobTone(job.status)}>{JOB_STATUS_LABELS[job.status] ?? job.status}</Badge>
            {job.retry_allowed && job.kind === 'account_export' && (
              <Button
                disabled={pending}
                onClick={() => onRetry(job)}
                type="button"
                variant="secondary"
              >
                Повторить экспорт
              </Button>
            )}
          </div>
        </article>
      ))}
    </div>
  );
}

function AuditRows({ rows }: { rows: AdminAudit[] }) {
  if (!rows.length) {
    return <EmptyState title="Событий аудита пока нет" />;
  }
  return (
    <div className="admin-rows" role="list">
      {rows.map((row) => (
        <article className="admin-row" key={row.id} role="listitem">
          <div className="admin-row__main">
            <strong>{AUDIT_LABELS[row.action] ?? row.action}</strong>
            <span className="muted">{formatDate(row.created_at)}</span>
            <span className="admin-code">
              actor #{row.actor_user_id ?? 'system'} · target #{row.target_user_id ?? '—'} ·{' '}
              {row.resource_type} {row.resource_id ?? ''}
            </span>
          </div>
          {row.reason && <Badge>{REASON_LABELS[row.reason]}</Badge>}
        </article>
      ))}
    </div>
  );
}

function RelationshipRows({
  relationships,
  pending,
  reason,
  subject,
  onEnd,
}: {
  relationships: AdminRelationship[];
  pending: boolean;
  reason: AdminOperationReason;
  subject: string;
  onEnd(relationship: AdminRelationship): void;
}) {
  if (!relationships.length) {
    return <EmptyState title="Связей с тренером или клиентами нет" />;
  }
  return (
    <div className="admin-rows" role="list">
      {relationships.map((relationship) => (
        <article className="admin-row" key={relationship.id} role="listitem">
          <div className="admin-row__main">
            <strong>
              {relationship.account_role === 'trainer' ? 'Клиент' : 'Тренер'}:{' '}
              {relationship.counterparty_name}
            </strong>
            <span className="admin-code">
              Связь #{relationship.id} · аккаунт #{relationship.counterparty_user_id}
            </span>
            <span className="muted">
              {relationship.status === 'active' ? 'Активна' : 'Завершена'} · с{' '}
              {formatDate(relationship.accepted_at ?? relationship.created_at)}
            </span>
          </div>
          {relationship.can_end && (
            <Button
              aria-label={`Завершить связь ${subject} и ${relationship.counterparty_name}`}
              disabled={pending || !reason}
              onClick={() => onEnd(relationship)}
              type="button"
              variant="danger"
            >
              Завершить связь
            </Button>
          )}
        </article>
      ))}
    </div>
  );
}

export default function AdminPage() {
  const { user } = useAuth();
  const { confirm, toast } = useFeedback();
  const queryClient = useQueryClient();
  const [view, setView] = useState<AdminView>('accounts');
  const [searchInput, setSearchInput] = useState('');
  const [submittedSearch, setSubmittedSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState<number | null>(null);
  const [reason, setReason] = useState<AdminOperationReason>('support_request');
  const isMiniApp = Boolean(window.Telegram?.WebApp?.initData?.trim());

  const search = useQuery({
    queryKey: ['root-admin', 'users', submittedSearch],
    queryFn: () =>
      api<AdminUserSearchResult[]>(`/api/v1/admin/users?q=${encodeURIComponent(submittedSearch)}`),
    enabled: Boolean(user?.is_root && submittedSearch),
  });
  const detail = useQuery({
    queryKey: ['root-admin', 'user', selectedUserId],
    queryFn: () => api<AdminUserDetail>(`/api/v1/admin/users/${selectedUserId}`),
    enabled: Boolean(user?.is_root && selectedUserId),
  });
  const jobs = useQuery({
    queryKey: ['root-admin', 'jobs'],
    queryFn: () => api<AdminJob[]>('/api/v1/admin/jobs'),
    enabled: Boolean(user?.is_root && view === 'jobs'),
  });
  const funnel = useQuery({
    queryKey: ['root-admin', 'funnel', 30],
    queryFn: () => api<AdminFunnel>('/api/v1/admin/funnel?period_days=30'),
    enabled: Boolean(user?.is_root && view === 'funnel'),
  });
  const trainerCapacity = useQuery({
    queryKey: ['root-admin', 'trainer-capacity', 30],
    queryFn: () => api<AdminTrainerCapacity>('/api/v1/admin/trainer-capacity?period_days=30'),
    enabled: Boolean(user?.is_root && view === 'trainer-capacity'),
  });
  const audit = useQuery({
    queryKey: ['root-admin', 'audit'],
    queryFn: () => api<AdminAudit[]>('/api/v1/admin/audit'),
    enabled: Boolean(user?.is_root && view === 'audit'),
  });

  const mutation = useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: string; body?: unknown }) =>
      api(path, { method, body }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['root-admin'] });
      toast('Операция подтверждена сервером');
    },
    onError: (error) =>
      toast(error instanceof Error ? error.message : 'Операцию выполнить не удалось', 'error'),
  });

  const selected = detail.data;
  const selectedName = selected ? userName(selected) : '';
  const selectedResult = useMemo(
    () => search.data?.find((item) => item.id === selectedUserId) ?? null,
    [search.data, selectedUserId],
  );

  if (isMiniApp) return <Redirect to="/app" />;

  if (!user?.is_root) {
    return (
      <AppShell>
        <Surface className="admin-permission" aria-labelledby="admin-permission-title">
          <span className="eyebrow">Закрытый контур</span>
          <h1 id="admin-permission-title">Root-доступ не подтверждён</h1>
          <p>
            Operational workspace доступен только владельцу с подтверждённой Telegram identity из
            server configuration. Обычный Admin-флаг не выдаёт это право.
          </p>
          <AppLink className="ui-button ui-button--secondary" to="/app">
            Вернуться в личный режим
          </AppLink>
        </Surface>
      </AppShell>
    );
  }

  const runDanger = async ({
    title,
    confirmText,
    message,
    path,
    body,
  }: {
    title: string;
    confirmText: string;
    message: string;
    path: string;
    body: unknown;
  }) => {
    if (
      await confirm({
        title,
        message: `${message} Причина: ${REASON_LABELS[reason]}.`,
        confirmText,
        danger: true,
      })
    ) {
      mutation.mutate({ path, method: 'PATCH', body });
    }
  };

  const endSelectedRelationship = async (relationship: AdminRelationship) => {
    if (
      await confirm({
        title: `Завершить связь для ${selectedName}?`,
        message: `Связь с ${relationship.counterparty_name} будет завершена без удаления истории. Причина: ${REASON_LABELS[reason]}.`,
        confirmText: 'Завершить связь',
        danger: true,
      })
    ) {
      mutation.mutate({
        path: `/api/v1/admin/relationships/${relationship.id}/end`,
        method: 'POST',
        body: { reason },
      });
    }
  };

  return (
    <AppShell>
      <div className="page-stack admin-workspace">
        <header className="admin-root-context">
          <div>
            <span className="eyebrow">АДМИНИСТРАТОР · ТОЛЬКО ВЕБ</span>
            <h1>Операции поддержки и безопасности</h1>
            <p>
              Только минимальные действия с аудитом. Личные данные клиента, SQL, impersonation и
              создание других администраторов здесь недоступны.
            </p>
          </div>
          <div className="admin-root-context__actions">
            <Badge tone="danger">Root-контекст</Badge>
            <AppLink className="ui-button ui-button--secondary" to="/app">
              Личный режим
            </AppLink>
          </div>
        </header>

        <nav className="admin-view-nav" aria-label="Разделы Root workspace">
          <SegmentedControl
            ariaLabel="Разделы администрирования"
            onChange={(value) => {
              if (Object.hasOwn(VIEW_LABELS, value)) setView(value as AdminView);
            }}
            options={(Object.keys(VIEW_LABELS) as AdminView[]).map((item) => ({
              label: VIEW_LABELS[item],
              value: item,
            }))}
            value={view}
          />
        </nav>

        {view === 'accounts' && (
          <div className="admin-account-flow">
            <Surface className="admin-search" aria-labelledby="admin-search-title">
              <div className="admin-section-heading">
                <div>
                  <span className="eyebrow">Шаг 1</span>
                  <h2 id="admin-search-title">Найти аккаунт</h2>
                </div>
                <span className="muted">Максимум 20 совпадений</span>
              </div>
              <form
                className="admin-search__form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const next = searchInput.trim();
                  setSubmittedSearch(next);
                  setSelectedUserId(null);
                }}
              >
                <Field
                  hint="Internal ID, Telegram ID, @username, имя или точный linked email."
                  label="Безопасный идентификатор"
                  labelFor="admin-user-search"
                >
                  <Input
                    autoComplete="off"
                    id="admin-user-search"
                    onChange={(event) => setSearchInput(event.target.value)}
                    placeholder="Например, @mike или 5010"
                    type="search"
                    value={searchInput}
                  />
                </Field>
                <Button disabled={!searchInput.trim() || search.isFetching} type="submit">
                  {search.isFetching ? 'Ищем…' : 'Найти'}
                </Button>
              </form>

              {!submittedSearch ? (
                <EmptyState
                  title="Введите идентификатор"
                  text="Полный список пользователей намеренно не показывается."
                />
              ) : search.isLoading ? (
                <LoadingState label="Ищем аккаунт…" />
              ) : search.error ? (
                <ErrorState
                  message={(search.error as Error).message}
                  retry={() => void search.refetch()}
                />
              ) : !search.data?.length ? (
                <EmptyState
                  title="Совпадений нет"
                  text="Проверьте ID или используйте точный linked email."
                />
              ) : (
                <div className="admin-search-results" role="list" aria-label="Результаты поиска">
                  {search.data.map((item) => (
                    <button
                      aria-current={selectedUserId === item.id ? 'true' : undefined}
                      className="admin-search-result"
                      key={item.id}
                      onClick={() => setSelectedUserId(item.id)}
                      type="button"
                    >
                      <span className="admin-search-result__main">
                        <strong>{userName(item)}</strong>
                        <span className="admin-code">
                          #{item.id} · Telegram {item.telegram_user_id ?? 'не привязан'} · @
                          {item.username ?? '—'}
                        </span>
                      </span>
                      <span className="admin-search-result__status">
                        {item.is_root && <Badge tone="danger">Root</Badge>}
                        {item.is_trainer && <Badge>Trainer</Badge>}
                        <Badge tone={item.is_active ? 'success' : 'danger'}>
                          {item.is_active ? 'Активен' : 'Заблокирован'}
                        </Badge>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </Surface>

            <Surface className="admin-detail" aria-labelledby="admin-detail-title">
              {!selectedUserId ? (
                <EmptyState
                  title="Выберите найденный аккаунт"
                  text="Детали и операции откроются в одном контексте."
                />
              ) : detail.isLoading ? (
                <LoadingState
                  label={`Загружаем ${selectedResult ? userName(selectedResult) : 'аккаунт'}…`}
                />
              ) : detail.error ? (
                <ErrorState
                  message={(detail.error as Error).message}
                  retry={() => void detail.refetch()}
                />
              ) : selected ? (
                <div className="admin-detail__content">
                  <div className="admin-detail__header">
                    <div>
                      <span className="eyebrow">Шаг 2 · аккаунт #{selected.id}</span>
                      <h2 id="admin-detail-title">{selectedName}</h2>
                      <p className="admin-code">
                        Telegram {selected.telegram_user_id ?? 'не привязан'} · @
                        {selected.username ?? '—'}
                      </p>
                    </div>
                    <div className="admin-search-result__status">
                      {selected.is_root && <Badge tone="danger">Root · защищён</Badge>}
                      {selected.is_trainer && <Badge>Trainer</Badge>}
                      <Badge tone={selected.is_active ? 'success' : 'danger'}>
                        {selected.is_active ? 'Активен' : 'Заблокирован'}
                      </Badge>
                    </div>
                  </div>

                  <section className="admin-detail-section" aria-labelledby="identity-title">
                    <h3 id="identity-title">Связанные способы входа</h3>
                    {(selected.identities ?? []).length ? (
                      <dl className="admin-facts">
                        {(selected.identities ?? []).map((identity) => (
                          <div key={identity.provider}>
                            <dt>{identity.provider}</dt>
                            <dd>
                              <strong>{identity.identifier}</strong>
                              <span className="muted">
                                {identity.verified ? 'Подтверждён' : 'Не подтверждён'} · вход{' '}
                                {formatDate(identity.last_login_at)}
                              </span>
                            </dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <EmptyState title="Связанные способы входа не найдены" />
                    )}
                  </section>

                  <section className="admin-detail-section" aria-labelledby="operations-title">
                    <div className="admin-section-heading">
                      <div>
                        <h3 id="operations-title">Операции</h3>
                        <p className="muted">Сначала выберите фиксированную причину для аудита.</p>
                      </div>
                    </div>
                    <Field label="Причина операции" labelFor="admin-operation-reason">
                      <Select
                        id="admin-operation-reason"
                        onChange={(event) => setReason(event.target.value as AdminOperationReason)}
                        value={reason}
                      >
                        {(Object.keys(REASON_LABELS) as AdminOperationReason[]).map((item) => (
                          <option key={item} value={item}>
                            {REASON_LABELS[item]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    {selected.is_root ? (
                      <div className="admin-protected-note" role="status">
                        Root-аккаунт нельзя блокировать, менять его Trainer capability или включать
                        в административное завершение связи.
                      </div>
                    ) : (
                      <div className="admin-operation-actions">
                        {selected.is_active ? (
                          <Button
                            disabled={mutation.isPending}
                            onClick={() =>
                              void runDanger({
                                title: `Заблокировать ${selectedName}`,
                                confirmText: 'Подтвердить блокировку',
                                message:
                                  'Все refresh-сессии будут отозваны, активные связи завершены без удаления истории.',
                                path: `/api/v1/admin/users/${selected.id}/status`,
                                body: { is_active: false, reason },
                              })
                            }
                            type="button"
                            variant="danger"
                          >
                            Заблокировать {selectedName}
                          </Button>
                        ) : (
                          <Button
                            disabled={mutation.isPending}
                            onClick={() =>
                              mutation.mutate({
                                path: `/api/v1/admin/users/${selected.id}/status`,
                                method: 'PATCH',
                                body: { is_active: true, reason },
                              })
                            }
                            type="button"
                            variant="secondary"
                          >
                            Разблокировать {selectedName}
                          </Button>
                        )}
                        {selected.is_trainer ? (
                          <Button
                            disabled={mutation.isPending}
                            onClick={() =>
                              void runDanger({
                                title: `Отозвать Trainer у ${selectedName}`,
                                confirmText: 'Подтвердить отзыв',
                                message:
                                  'Активные клиентские связи и приглашения будут безопасно завершены, история сохранится.',
                                path: `/api/v1/admin/users/${selected.id}/trainer-capability`,
                                body: { is_active: false, reason },
                              })
                            }
                            type="button"
                            variant="danger"
                          >
                            Отозвать Trainer у {selectedName}
                          </Button>
                        ) : (
                          <Button
                            disabled={mutation.isPending || !selected.is_active}
                            onClick={() =>
                              mutation.mutate({
                                path: `/api/v1/admin/users/${selected.id}/trainer-capability`,
                                method: 'PATCH',
                                body: { is_active: true, reason },
                              })
                            }
                            type="button"
                            variant="secondary"
                          >
                            Восстановить Trainer для {selectedName}
                          </Button>
                        )}
                      </div>
                    )}
                  </section>

                  <section
                    className="admin-detail-section admin-detail-section--compact"
                    aria-labelledby="relationships-title"
                  >
                    <h3 id="relationships-title">Связи тренера и клиента</h3>
                    <RelationshipRows
                      onEnd={(relationship) => void endSelectedRelationship(relationship)}
                      pending={mutation.isPending}
                      reason={reason}
                      relationships={selected.relationships ?? []}
                      subject={selectedName}
                    />
                  </section>

                  <section
                    className="admin-detail-section admin-detail-section--compact"
                    aria-labelledby="account-jobs-title"
                  >
                    <h3 id="account-jobs-title">Задачи аккаунта</h3>
                    <JobRows
                      jobs={selected.jobs ?? []}
                      onRetry={(job) =>
                        mutation.mutate({
                          path: `/api/v1/admin/exports/${job.job_id.replace('export:', '')}/retry`,
                          method: 'POST',
                        })
                      }
                      pending={mutation.isPending}
                    />
                  </section>

                  <section
                    className="admin-detail-section admin-detail-section--compact"
                    aria-labelledby="account-audit-title"
                  >
                    <h3 id="account-audit-title">История аудита</h3>
                    <AuditRows rows={selected.audit_history ?? []} />
                  </section>
                </div>
              ) : null}
            </Surface>
          </div>
        )}

        {view === 'jobs' && (
          <Surface className="admin-global-section" aria-labelledby="jobs-title">
            <div className="admin-section-heading">
              <div>
                <span className="eyebrow">Очереди без содержимого сообщений</span>
                <h2 id="jobs-title">Последние задачи</h2>
              </div>
              <Button onClick={() => void jobs.refetch()} type="button" variant="secondary">
                Обновить
              </Button>
            </div>
            <p className="muted">
              Notification retry отключён: неоднозначный ответ провайдера может создать дубликат.
              Повтор доступен только для идемпотентной генерации экспорта.
            </p>
            {jobs.isLoading ? (
              <LoadingState />
            ) : jobs.error ? (
              <ErrorState
                message={(jobs.error as Error).message}
                retry={() => void jobs.refetch()}
              />
            ) : (
              <JobRows
                jobs={jobs.data ?? []}
                onRetry={(job) =>
                  mutation.mutate({
                    path: `/api/v1/admin/exports/${job.job_id.replace('export:', '')}/retry`,
                    method: 'POST',
                  })
                }
                pending={mutation.isPending}
              />
            )}
          </Surface>
        )}

        {view === 'funnel' && (
          <Surface className="admin-global-section" aria-labelledby="funnel-title">
            <div className="admin-section-heading">
              <div>
                <span className="eyebrow">Новые аккаунты за 30 дней</span>
                <h2 id="funnel-title">Ключевые показатели первой недели</h2>
              </div>
              <Badge tone={funnel.data?.data_quality.status === 'clean' ? 'success' : 'warning'}>
                {funnel.data?.data_quality.status === 'clean'
                  ? 'Данные проверены'
                  : 'Нужна проверка данных'}
              </Badge>
            </div>
            {funnel.isLoading ? (
              <LoadingState />
            ) : funnel.error ? (
              <ErrorState
                message={(funnel.error as Error).message}
                retry={() => void funnel.refetch()}
              />
            ) : funnel.data ? (
              <>
                <ActivitySummary data={funnel.data} />
                <AssistanceSummary />
                <p>{funnel.data.coverage_note}</p>
                <p className="admin-global-section__meta">
                  Аккаунтов в выборке: {funnel.data.cohort_size}. Полных недельных срезов:{' '}
                  {funnel.data.complete_weekly_cohorts}. Аккаунтов для показателей восстановления:{' '}
                  {funnel.data.recovery_eligible_real_account_count}. {funnel.data.effect_note}
                </p>
                <div className="admin-funnel" role="list">
                  {funnel.data.kpis.map((kpi) => (
                    <div className="admin-funnel__stage" key={kpi.key} role="listitem">
                      <span>{KPI_LABELS[kpi.key]}</span>
                      <strong>{formatKpiValue(kpi)}</strong>
                      <small>
                        {kpi.numerator} из {kpi.denominator}. {kpi.window}
                      </small>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </Surface>
        )}

        {view === 'trainer-capacity' && (
          <Surface className="admin-global-section" aria-labelledby="trainer-capacity-title">
            <div className="admin-section-heading">
              <div>
                <span className="eyebrow">Отдельный trainer-срез за 30 дней</span>
                <h2 id="trainer-capacity-title">Ёмкость тренеров</h2>
              </div>
              <Badge tone="neutral">Не клиентский funnel</Badge>
            </div>
            {trainerCapacity.isLoading ? (
              <LoadingState />
            ) : trainerCapacity.error ? (
              <ErrorState
                message={(trainerCapacity.error as Error).message}
                retry={() => void trainerCapacity.refetch()}
              />
            ) : trainerCapacity.data ? (
              <>
                <p>{trainerCapacity.data.coverage_note}</p>
                <div className="admin-funnel" role="list">
                  <div className="admin-funnel__stage" role="listitem">
                    <span>Активация тренеров</span>
                    <strong>
                      {trainerCapacity.data.trainer_activation_rate_percent == null
                        ? 'Нет данных'
                        : `${trainerCapacity.data.trainer_activation_rate_percent}%`}
                    </strong>
                    <small>
                      {trainerCapacity.data.activated_trainer_count} из{' '}
                      {trainerCapacity.data.eligible_account_count} подтверждённых аккаунтов
                    </small>
                  </div>
                  <div className="admin-funnel__stage" role="listitem">
                    <span>До первого действия с клиентом</span>
                    <strong>
                      {formatDurationSeconds(
                        trainerCapacity.data.time_to_first_client_action_median_seconds,
                      )}
                    </strong>
                    <small>
                      Тренеров с первым действием:{' '}
                      {trainerCapacity.data.trainers_with_first_client_action}
                    </small>
                  </div>
                  <div className="admin-funnel__stage" role="listitem">
                    <span>Подтверждённые действия</span>
                    <strong>{trainerCapacity.data.authorized_client_action_success_count}</strong>
                    <small>Ошибки: не записываются · p50/p95: не измерены</small>
                  </div>
                  <div className="admin-funnel__stage" role="listitem">
                    <span>Активный рабочий список</span>
                    <strong>{trainerCapacity.data.active_client_count}</strong>
                    <small>
                      {trainerCapacity.data.active_trainer_count} активных тренеров ·{' '}
                      {trainerCapacity.data.open_task_count} открытых задач
                    </small>
                  </div>
                </div>
                <div className="admin-funnel" role="list" aria-label="Границы ёмкости">
                  {trainerCapacity.data.capacity_bands.map((band) => (
                    <div className="admin-funnel__stage" key={band.band} role="listitem">
                      <span>{capacityBandLabel(band.band)}</span>
                      <strong>{band.trainer_count}</strong>
                      <small>{band.active_client_count} активных клиентов</small>
                    </div>
                  ))}
                </div>
                <ul className="admin-global-section__notes">
                  {trainerCapacity.data.exclusions.map((exclusion) => (
                    <li key={exclusion}>{exclusion}</li>
                  ))}
                </ul>
              </>
            ) : null}
          </Surface>
        )}

        {view === 'audit' && (
          <Surface className="admin-global-section" aria-labelledby="audit-title">
            <div className="admin-section-heading">
              <div>
                <span className="eyebrow">Append-only история</span>
                <h2 id="audit-title">Последние события аудита</h2>
              </div>
              <Button onClick={() => void audit.refetch()} type="button" variant="secondary">
                Обновить
              </Button>
            </div>
            {audit.isLoading ? (
              <LoadingState />
            ) : audit.error ? (
              <ErrorState
                message={(audit.error as Error).message}
                retry={() => void audit.refetch()}
              />
            ) : (
              <AuditRows rows={audit.data ?? []} />
            )}
          </Surface>
        )}
      </div>
    </AppShell>
  );
}
