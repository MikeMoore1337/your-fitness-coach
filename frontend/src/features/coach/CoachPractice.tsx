import { DateInput } from '../../shared/ui/PickerInput';
import { createIdempotencyKey } from './assignmentKey';
import { queryKeys } from '../../shared/queryKeys';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiSchemas, Client } from '../../shared/api/types';
import { api } from '../../shared/api/client';
import { Button, DisclosureIcon, SegmentedControl } from '../../shared/ui/common';

import { addCalendarDays } from '../../shared/dateTime';
import type { CoachTool } from './CoachToolsHub';
import './coach-practice.css';

type Period = ApiSchemas['PeriodView'];
type Movement = ApiSchemas['MovementView'];
type Overview = ApiSchemas['PracticeOverview'];
const base = '/api/v1/coach';
const formatter = new Intl.NumberFormat('ru-RU');
export function minorUnits(value: string) {
  const parts = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(value.replace(/[ \u00a0\u202f]/g, ''));
  if (!parts) return null;
  const amount = Number(parts[1] + (parts[2] ?? '').padEnd(2, '0'));
  return amount > 0 && amount <= 2147483647 ? amount : null;
}
function money(n: number, currency: string) {
  return formatter.format(n / 100) + ' ' + (currency === 'RUB' ? '₽' : currency);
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
};
export function CoachPractice({
  clients,
  owner,
  onTool,
  onClient,
  initialClient,
  initialPeriod,
  analytics,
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
  const inbox = useQuery({
    queryKey: queryKeys.trainer.inbox,
    queryFn: () => api<ApiSchemas['CoachInboxResponse']>(base + '/inbox?limit=50'),
    enabled: mode === 'overview' && !analytics,
    staleTime: 15000,
    retry: false,
  });
  const schedule = useQuery({
    queryKey: queryKeys.trainer.operationsToday,
    queryFn: () => api<ApiSchemas['CoachOperationsTodayResponse']>(base + '/operations/today'),
    enabled: mode === 'overview' && !analytics,
    staleTime: 15000,
    retry: false,
  });
  const meetings = schedule.data?.sessions?.filter((s) => s.status === 'scheduled') ?? [];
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
  if (!data)
    return (
      <Button variant="secondary" onClick={() => void query.refetch()}>
        Повторить загрузку сопровождения
      </Button>
    );
  const roster = new Map(clients.map((c) => [c.id, clientName(c)]));
  const periods = data.periods.filter((p) => !filter || String(p.client_id) === filter);
  const from = renew ? nextDay(renew.ends_on) : data.today;
  const options = clients.map((c) => (
    <option key={c.id} value={String(c.id)}>
      {clientName(c)}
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
          <h2>На сегодня</h2>
          {inbox.data?.counts ? (
            <>
              <strong className="practice-number">
                Отчётов к проверке · {inbox.data.counts.pending_reviews}
              </strong>
              <p>
                Сигналы · {inbox.data.counts.attention} · Задачи · {inbox.data.counts.tasks}
              </p>
            </>
          ) : (
            <p>{inbox.isError ? 'Не удалось получить сводку' : 'Загружаем сводку…'}</p>
          )}
          <Button
            onClick={() => {
              const el = document.getElementById('coach-inbox-title');
              if (el) {
                el.tabIndex = -1;
                el.focus();
                el.scrollIntoView({ block: 'start' });
              }
            }}
          >
            Открыть центр внимания
          </Button>
          <h3>Ближайшие встречи</h3>
          {meetings.slice(0, 3).map((s) => (
            <div className="practice-row" key={s.id}>
              <b>{s.starts_at.slice(11, 16)}</b>
              <span>{s.client_name}</span>
            </div>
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
          <Button variant="secondary" onClick={() => onTool('schedule')}>
            Календарь
          </Button>
        </section>
      )}
      <section className="practice" aria-label="Практика тренера">
        <div className="practice-actions">
          <h2>
            {mode === 'analytics'
              ? 'Практика'
              : mode === 'period'
                ? renew
                  ? 'Продление'
                  : 'Новый период'
                : mode === 'money'
                  ? 'Запись об оплате'
                  : mode === 'history'
                    ? 'История оплаты'
                    : 'Сопровождение'}
          </h2>
          {mode !== 'overview' && (
            <Button
              variant="secondary"
              disabled={save.isPending}
              onClick={() => change('overview')}
            >
              Назад
            </Button>
          )}
        </div>
        {message && <p role="status">{message}</p>}
        {mode === 'overview' && (
          <>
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
            {data.totals.map((t) => (
              <div key={t.currency}>
                <div className="practice-row">
                  <span>Получено за месяц</span>
                  <b>{money(t.received_minor ?? 0, t.currency)}</b>
                </div>
                <div className="practice-row">
                  <span>Ожидается</span>
                  <b>{money(t.outstanding_minor ?? 0, t.currency)}</b>
                </div>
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
            )}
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
            <div className="practice-actions">
              <Button variant="secondary" onClick={() => setRange({ start: '', end: '' })}>
                Текущий месяц
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  const end = addCalendarDays(data.today.slice(0, 7) + '-01', -1);
                  setRange({ start: end.slice(0, 7) + '-01', end });
                }}
              >
                Прошлый месяц
              </Button>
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
            </div>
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
            {data.totals.map((t) => (
              <div key={t.currency}>
                <h3>{t.currency}</h3>
                {Object.entries({
                  Получено: t.received_minor,
                  'После возвратов и исправлений':
                    (t.received_minor ?? 0) - (t.refunds_minor ?? 0) - (t.corrections_minor ?? 0),
                  Возвраты: t.refunds_minor,
                  Исправления: t.corrections_minor,
                  Ожидается: t.outstanding_minor,
                  'Стоимость завершённых периодов': t.service_minor,
                  'Будущие периоды': t.future_minor,
                }).map(([label, n]) => (
                  <div className="practice-row" key={label}>
                    <span>{label}</span>
                    <b>{money(n ?? 0, t.currency)}</b>
                  </div>
                ))}
                {!!t.undated_minor && (
                  <p>
                    Без даты за всё время — {money(t.undated_minor, t.currency)}. В поступления за
                    период не включены.
                  </p>
                )}
                {!!t.entries?.length && (
                  <details>
                    <summary className="yfc-disclosure-summary">
                      Операции за выбранные даты
                      <DisclosureIcon />
                    </summary>
                    {t.entries.map((m, i) => (
                      <div className="practice-row" key={i}>
                        <span>
                          {m.occurred_on} · {roster.get(m.client_id) ?? 'Сотрудничество завершено'}{' '}
                          · {labels[m.kind]}
                        </span>
                        <b>{money(m.amount_minor, t.currency)}</b>
                      </div>
                    ))}
                  </details>
                )}
                <details>
                  <summary className="yfc-disclosure-summary">
                    Периоды сопровождения за выбранные даты
                    <DisclosureIcon />
                  </summary>
                  {data.periods
                    .filter(
                      (p) =>
                        p.currency === t.currency &&
                        p.starts_on <= data.ends_on &&
                        p.ends_on >= data.starts_on,
                    )
                    .map(row)}
                </details>
              </div>
            ))}
            {!data.totals.length && <p>За выбранный период записей нет.</p>}
          </>
        )}
      </section>
    </div>
  );
}
