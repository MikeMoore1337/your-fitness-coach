import { DateInput } from '../../shared/ui/PickerInput';
import { createIdempotencyKey } from './assignmentKey';
import { queryKeys } from '../../shared/queryKeys';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiSchemas, Client } from '../../shared/api/types';
import { api } from '../../shared/api/client';
import { Button, DisclosureIcon, SegmentedControl } from '../../shared/ui/common';

import { addCalendarDays, formatCalendarDate } from '../../shared/dateTime';
import type { CoachTool } from './CoachToolsHub';
import { Icon } from '../../shared/ui/Icon';
import { money, PracticeTotals, practiceRoster } from './PracticeTotals';
import './coach-practice.css';

type Period = ApiSchemas['PeriodView'];
type Movement = ApiSchemas['MovementView'];
type Overview = ApiSchemas['PracticeOverview'];
const base = '/api/v1/coach';

export function minorUnits(value: string) {
  const parts = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.replace(/[ \u00a0\u202f]/g, ''));
  if (!parts) return null;
  const amount = Number(parts[1] + (parts[2] ?? '').padEnd(2, '0'));
  return amount > 0 && amount <= 2147483647 ? amount : null;
}

export function clientName(c: Client) {
  return c.full_name?.trim() || c.username || 'Клиент №' + c.id;
}
function nextDay(s: string) {
  return addCalendarDays(s, 1);
}
const labels = { receipt: 'Поступление', refund: 'Возврат', correction: 'Исправление' };
const statuses = { active: 'Активно', future: 'Запланировано', ended: 'Завершено' };
type Props = {
  clients: Client[];
  owner: number;
  onTool: (tool: CoachTool) => void;
  onClient: (id: number) => void;
  initialClient?: number;
  initialPeriod?: number;
  analytics?: boolean;
  finance?: boolean;
};
export function CoachPractice({
  clients,
  owner,
  onTool,
  onClient,
  initialClient,
  initialPeriod,
  analytics,
  finance,
}: Props) {
  const cache = useQueryClient();
  const [range, setRange] = useState({ start: '', end: '' });
  const [filter, setFilter] = useState(String(initialClient ?? ''));
  const [selected, setSelected] = useState<number | undefined>(initialPeriod);
  const [mode, setMode] = useState<'overview' | 'period' | 'money' | 'history' | 'analytics'>(
    initialPeriod ? 'history' : analytics ? 'analytics' : 'overview',
  );
  const [renew, setRenew] = useState<Period>();
  const [key, setKey] = useState(() => createIdempotencyKey());
  const [kind, setKind] = useState<keyof typeof labels>('receipt');
  const [message, setMessage] = useState('');
  const params = range.start && range.end ? '?' + new URLSearchParams(range).toString() : '';
  const query = useQuery({
    queryKey: ['practice', owner, params],
    queryFn: () => api<Overview>(base + '/practice' + params),
    retry: false,
  });

  const schedule = useQuery({
    queryKey: queryKeys.trainer.operationsToday,
    queryFn: () => api<ApiSchemas['CoachOperationsTodayResponse']>(base + '/operations/today'),
    enabled: mode === 'overview' && !analytics,
    staleTime: 15000,
    retry: false,
  });
  const meetings =
    schedule.data?.sessions?.filter(
      (s) => s.status === 'scheduled' && Date.parse(s.starts_at_utc) >= schedule.dataUpdatedAt,
    ) ?? [];
  const overdue = schedule.data?.overdue_tasks ?? [];
  const data = query.data && Array.isArray(query.data.periods) ? query.data : undefined;
  const item = data?.periods.find((p) => p.id === selected);
  const history = useQuery({
    queryKey: ['practice', owner, 'history', selected],
    enabled: mode === 'history' && !!selected,
    queryFn: () => api<Movement[]>(base + '/periods/' + selected + '/movements'),
  });
  function change(view: typeof mode, period?: Period) {
    setMessage('');
    setMode(view);
    if (view === 'overview') setRange({ start: '', end: '' });
    setRenew(view === 'period' ? period : undefined);
    setSelected(period?.id);
    setKey(createIdempotencyKey());
    setKind('receipt');
  }
  const save = useMutation({
    mutationFn: ({ path, body, ack }: { path: string; body?: unknown; ack?: boolean }) =>
      api<Period | undefined>(base + path, { method: ack ? 'PUT' : 'POST', body }),
    onSuccess: async (result) => {
      await Promise.all(
        [
          ['practice', owner],
          queryKeys.trainer.payments,
          queryKeys.trainer.packages,
          queryKeys.trainer.inbox,
          queryKeys.trainer.operationsToday,
        ].map((queryKey) => cache.invalidateQueries({ queryKey })),
      );
      change(result ? 'history' : 'overview', result);
      setMessage(result ? 'Запись сохранена' : 'Напоминание обработано');
    },
    onError: (err) => setMessage(err.message),
  });
  if (query.isPending) return <p role="status">Загружаем данные сопровождения…</p>;
  if (!data || query.isError)
    return (
      <div className="practice">
        <p role="alert">Не удалось загрузить сводку. Суммы недоступны.</p>
        <Button variant="secondary" onClick={() => void query.refetch()}>
          Повторить загрузку сопровождения
        </Button>
        {params && (
          <Button variant="secondary" onClick={() => setRange({ start: '', end: '' })}>
            Текущий месяц
          </Button>
        )}
      </div>
    );
  const monthStart = data.today.slice(0, 7) + '-01';
  const previousEnd = addCalendarDays(monthStart, -1);
  const previousStart = previousEnd.slice(0, 7) + '-01';
  const monthLabel = (value: string) =>
    formatCalendarDate(value, { month: 'long' }).replace(/^./u, (c) => c.toUpperCase());
  const roster = practiceRoster(clients);
  const periods = data.periods.filter((p) => !filter || String(p.client_id) === filter);
  const from = renew ? nextDay(renew.ends_on) : data.today;
  const options = clients.map((c) => (
    <option key={c.id} value={String(c.id)}>
      {roster.get(c.id)}
    </option>
  ));
  const row = (p: Period) => (
    <div className="practice-row" key={p.id}>
      <div>
        <b>{roster.get(p.client_id) ?? 'Сотрудничество завершено'}</b>
        <p>
          {p.service} · {statuses[p.status]} · до {p.ends_on.split('-').reverse().join('.')}
        </p>
        <strong>
          {p.outstanding_minor
            ? 'Осталось оплатить ' + money(p.outstanding_minor, p.currency)
            : 'Оплачено полностью'}
        </strong>
      </div>
      <Button variant="secondary" onClick={() => change('history', p)}>
        История
      </Button>
    </div>
  );
  return (
    <div className={mode === 'overview' && !analytics ? 'practice-desk' : undefined}>
      {mode === 'overview' && !analytics && (
        <section className="practice" aria-label="На сегодня">
          <div className="practice-actions">
            <h2>Встречи</h2>
            <Button variant="ghost" onClick={() => onTool('schedule')}>
              Календарь
            </Button>
          </div>
          {meetings.slice(0, 3).map((s) => (
            <button
              type="button"
              className="practice-appointment text-button"
              onClick={() => onTool('schedule')}
              key={s.id}
            >
              <span>
                <b>{s.starts_at.slice(11, 16)}</b>
                <small>{s.duration_minutes} мин</small>
              </span>
              <span>
                <b>{roster.get(s.client_id) ?? s.client_name}</b>
                <small>{{ gym: 'В зале', online: 'Онлайн', other: 'Другое' }[s.format]}</small>
              </span>
              <Icon name="chevron-right" size={16} />
            </button>
          ))}
          {!meetings.length && (
            <p>
              {schedule.isPending
                ? 'Загружаем расписание…'
                : schedule.isError
                  ? 'Расписание недоступно'
                  : 'Сегодня встреч нет'}
            </p>
          )}
          <button
            type="button"
            className="practice-appointment text-button"
            onClick={() => onTool('tasks')}
          >
            <Icon name="clock" size={16} />
            <span>
              {overdue.length ? (
                <>
                  <b className="practice-late">Просрочено · {overdue.length}</b>
                  <small>{overdue[0]!.title}</small>
                </>
              ) : (
                'Задачи тренера'
              )}
            </span>
            <Icon name="chevron-right" size={16} />
          </button>
        </section>
      )}
      <section className="practice" aria-label="Практика тренера">
        <div className="practice-actions">
          <h2>
            {mode === 'analytics'
              ? finance
                ? 'Поступления'
                : 'Практика'
              : mode === 'period'
                ? renew
                  ? 'Продление'
                  : 'Новый период'
                : mode === 'money'
                  ? 'Запись об оплате'
                  : mode === 'history'
                    ? 'История оплаты'
                    : 'Оплаты'}
          </h2>
          {mode === 'overview' && (
            <Button variant="ghost" onClick={() => onTool('finance')}>
              Подробнее
            </Button>
          )}
          {mode !== 'overview' && !(finance && mode === 'analytics') && (
            <Button
              variant="secondary"
              disabled={save.isPending}
              onClick={() => change(finance ? 'analytics' : 'overview')}
            >
              Назад
            </Button>
          )}
        </div>
        {message && <p role="status">{message}</p>}
        {mode === 'overview' && (
          <>
            <PracticeTotals compact data={data} roster={roster} />
            <details>
              <summary className="yfc-disclosure-summary">
                Сопровождение и периоды
                {data.periods.some((p) => p.reminder) && (
                  <small>К продлению · {data.periods.filter((p) => p.reminder).length}</small>
                )}
                <DisclosureIcon />
              </summary>
              <div className="practice-actions">
                <Button disabled={!clients.length} onClick={() => change('period')}>
                  Оформить период
                </Button>
                <Button variant="secondary" onClick={() => change('analytics')}>
                  Поступления
                </Button>
              </div>
              {data.periods
                .filter((p) => p.reminder)
                .map((p) => (
                  <div className="practice-row" key={p.id}>
                    <div>
                      {roster.get(p.client_id)} · заканчивается{' '}
                      {p.ends_on.split('-').reverse().join('.')}
                    </div>
                    <Button onClick={() => change('period', p)}>Продлить</Button>
                    <Button
                      variant="secondary"
                      disabled={save.isPending}
                      onClick={() =>
                        save.mutate({ path: '/periods/' + p.id + '/acknowledge', ack: true })
                      }
                    >
                      Обработано
                    </Button>
                  </div>
                ))}
              {!!data.periods.length && (
                <label className="field">
                  Клиент
                  <select
                    className="ui-input"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                  >
                    <option value="">Все клиенты</option>
                    {options}
                  </select>
                </label>
              )}
              {periods.length ? (
                <div className="practice-list">{periods.map(row)}</div>
              ) : (
                <p>Периодов сопровождения пока нет.</p>
              )}{' '}
            </details>
          </>
        )}
        {mode === 'period' && (
          <form
            key={key}
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const price = minorUnits(String(f.get('price')));
              if (!price)
                return setMessage('Введите положительную стоимость с точностью до двух знаков.');
              save.mutate({
                path: '/periods',
                body: {
                  request_key: key,
                  client_id: renew?.client_id ?? Number(f.get('client')),
                  service: renew?.service ?? f.get('service'),
                  starts_on: f.get('start'),
                  ends_on: f.get('end'),
                  price_minor: price,
                  currency: renew?.currency ?? f.get('currency'),
                  sessions: f.get('sessions') ? Number(f.get('sessions')) : null,
                  note: f.get('note'),
                  renew_id: renew?.id,
                },
              });
            }}
          >
            <label className="field">
              Клиент
              <select
                className="ui-input"
                name="client"
                required
                defaultValue={renew?.client_id ?? filter}
                disabled={!!renew}
              >
                <option value="">Выберите клиента</option>
                {options}
              </select>
            </label>
            <label className="field">
              Услуга
              <input
                className="ui-input"
                name="service"
                required
                maxLength={100}
                readOnly={!!renew}
                defaultValue={renew?.service ?? 'Онлайн-сопровождение'}
              />
            </label>
            <div className="practice-grid">
              <label className="field">
                Начало
                <DateInput
                  className="ui-input"
                  name="start"
                  required
                  readOnly={!!renew}
                  defaultValue={from}
                />
              </label>
              <label className="field">
                Последний день включительно
                <DateInput
                  className="ui-input"
                  name="end"
                  required
                  min={renew ? from : undefined}
                  defaultValue={addCalendarDays(from, 29)}
                />
              </label>
            </div>
            <div className="practice-grid">
              <label className="field">
                Стоимость
                <input
                  name="price"
                  className="ui-input"
                  inputMode="decimal"
                  required
                  defaultValue={renew ? String(renew.price_minor / 100) : ''}
                />
              </label>
              <label className="field">
                Валюта
                <select
                  className="ui-input"
                  name="currency"
                  defaultValue={renew?.currency ?? 'RUB'}
                  disabled={!!renew}
                >
                  {['RUB', 'EUR', 'USD'].map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              Занятий в пакете, если есть
              <input className="ui-input" name="sessions" type="number" min="1" max="1000" />
            </label>
            <label className="field">
              Личный комментарий
              <input className="ui-input" name="note" maxLength={500} />
            </label>
            <Button disabled={save.isPending} type="submit">
              Сохранить период
            </Button>
          </form>
        )}
        {item && mode === 'history' && (
          <>
            <h3>
              {roster.get(item.client_id) ?? 'Сотрудничество завершено'} · {item.service}
            </h3>
            <p>
              {item.starts_on.split('-').reverse().join('.')} —{' '}
              {item.ends_on.split('-').reverse().join('.')}
            </p>
            <p>
              Стоимость {money(item.price_minor, item.currency)} · оплачено{' '}
              {money(item.paid_minor, item.currency)}
            </p>
            <strong>Осталось оплатить {money(item.outstanding_minor, item.currency)}</strong>
            {item.note && <p>{item.note}</p>}
            <div className="practice-actions">
              <Button
                onClick={() => {
                  change('money', item);
                  if (!item.outstanding_minor) setKind('refund');
                }}
              >
                {item.outstanding_minor ? 'Записать оплату' : 'Возврат или исправление'}
              </Button>
              {roster.has(item.client_id) && (
                <>
                  <Button variant="secondary" onClick={() => change('period', item)}>
                    Продлить
                  </Button>
                  <Button variant="secondary" onClick={() => onClient(item.client_id)}>
                    Карточка клиента
                  </Button>
                </>
              )}
              {item.package_id && (
                <Button variant="secondary" onClick={() => onTool('finance')}>
                  Занятия
                </Button>
              )}
            </div>
            {history.isError ? (
              <Button onClick={() => void history.refetch()}>Повторить загрузку истории</Button>
            ) : history.isPending ? (
              <p>Загружаем историю…</p>
            ) : (
              history.data.map((m) => (
                <div className="practice-row" key={m.id}>
                  <span>
                    {m.occurred_on.split('-').reverse().join('.')} ·{' '}
                    {labels[m.kind as keyof typeof labels]} {m.note}
                  </span>
                  <b>{money(m.amount_minor, item.currency)}</b>
                </div>
              ))
            )}
          </>
        )}
        {item && mode === 'money' && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const amount = minorUnits(String(f.get('amount')));
              if (
                !amount ||
                amount > (kind === 'receipt' ? item.outstanding_minor : item.paid_minor)
              )
                return setMessage('Проверьте сумму операции.');
              save.mutate({
                path: '/periods/' + item.id + '/movements',
                body: {
                  request_key: key,
                  kind,
                  amount_minor: amount,
                  occurred_on: f.get('day'),
                  note: f.get('note'),
                  version: item.version,
                },
              });
            }}
          >
            <h3>
              {roster.get(item.client_id)} · {item.service}
            </h3>
            <SegmentedControl
              ariaLabel="Операция"
              value={kind}
              onChange={(s) => setKind(s as typeof kind)}
              options={Object.entries(labels).map(([value, label]) => ({
                value,
                label,
                disabled: value === 'receipt' ? !item.outstanding_minor : !item.paid_minor,
              }))}
            />
            <label className="field">
              Сумма, {item.currency}
              <input
                className="ui-input"
                name="amount"
                inputMode="decimal"
                required
                key={kind}
                defaultValue={kind === 'receipt' ? String(item.outstanding_minor / 100) : ''}
              />
            </label>
            <label className="field">
              Дата операции
              <DateInput
                className="ui-input"
                name="day"
                required
                defaultValue={data.today}
                max={data.today}
              />
            </label>
            <label className="field">
              {kind === 'receipt' ? 'Комментарий' : 'Причина операции'}
              <input
                className="ui-input"
                name="note"
                maxLength={500}
                required={kind !== 'receipt'}
              />
            </label>
            {kind === 'correction' && (
              <p>
                Исправление уменьшит записанную сумму. Недостающую часть добавьте отдельным
                поступлением.
              </p>
            )}
            <Button disabled={save.isPending} type="submit">
              Подтвердить запись
            </Button>
          </form>
        )}
        {mode === 'analytics' && (
          <>
            <div className="practice-filter">
              <SegmentedControl
                ariaLabel="Отчётный месяц"
                value={
                  !params
                    ? 'current'
                    : data.starts_on === previousStart && data.ends_on === previousEnd
                      ? 'previous'
                      : 'custom'
                }
                onChange={(value) =>
                  setRange(
                    value === 'current'
                      ? { start: '', end: '' }
                      : { start: previousStart, end: previousEnd },
                  )
                }
                options={[
                  { label: monthLabel(previousStart), value: 'previous' },
                  { label: monthLabel(monthStart), value: 'current' },
                ]}
              />
              <details>
                <summary className="yfc-disclosure-summary">
                  Выбрать даты
                  <DisclosureIcon />
                </summary>
                <div className="practice-grid">
                  <label className="field">
                    С
                    <DateInput
                      className="ui-input"
                      value={range.start || data.starts_on}
                      onChange={(e) => setRange({ start: e.target.value, end: data.ends_on })}
                    />
                  </label>
                  <label className="field">
                    По
                    <DateInput
                      className="ui-input"
                      value={range.end || data.ends_on}
                      onChange={(e) => setRange({ end: e.target.value, start: data.starts_on })}
                    />
                  </label>
                </div>
                <Button
                  variant="secondary"
                  onClick={() =>
                    setRange({
                      start: data.today.slice(0, 4) + '-01-01',
                      end: data.today.slice(0, 4) + '-12-31',
                    })
                  }
                >
                  Год
                </Button>
              </details>
            </div>
            <PracticeTotals data={data} roster={roster} />
            <details>
              <summary className="yfc-disclosure-summary">
                Клиенты и занятия
                <DisclosureIcon />
              </summary>
              <p>
                Активных клиентов {data.active_clients} · новых {data.new_clients} · завершили{' '}
                {data.ended_clients}
              </p>
              <p>
                Оплаченных периодов на сегодня{' '}
                {
                  data.periods.filter((p) => p.status === 'active' && p.payment_status === 'paid')
                    .length
                }{' '}
                · заканчиваются в ближайшие три дня{' '}
                {
                  data.periods.filter(
                    (p) => p.status === 'active' && p.ends_on <= addCalendarDays(data.today, 3),
                  ).length
                }
              </p>
              <p>
                Проведено занятий {data.completed_sessions} · предстоит {data.upcoming_sessions}
              </p>
            </details>
            <details>
              <summary className="yfc-disclosure-summary">
                Периоды сопровождения за выбранные даты
                <DisclosureIcon />
              </summary>
              {data.periods
                .filter((p) => p.starts_on <= data.ends_on && p.ends_on >= data.starts_on)
                .map(row)}
              <Button disabled={!clients.length} onClick={() => change('period')}>
                Оформить период
              </Button>
            </details>
          </>
        )}
      </section>
    </div>
  );
}
