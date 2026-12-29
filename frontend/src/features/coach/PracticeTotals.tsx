import type { ApiSchemas, Client } from '../../shared/api/types';
import { formatCalendarDate } from '../../shared/dateTime';
import { DisclosureIcon } from '../../shared/ui/common';

type Overview = ApiSchemas['PracticeOverview'];
export function practiceRoster(clients: Pick<Client, 'id' | 'full_name' | 'username'>[]) {
  const counts = new Map<string, number>();
  const key = (name: string) => name.trim().toLocaleLowerCase('ru');
  for (const c of clients)
    if (c.full_name) {
      const name = key(c.full_name);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  return new Map(
    clients.map((c) => {
      const name = c.full_name?.trim();
      const identity = c.username ? '@' + c.username : 'Клиент №' + c.id;
      return [
        c.id,
        !name ? identity : (counts.get(key(name)) ?? 0) > 1 ? name + ' · ' + identity : name,
      ] as const;
    }),
  );
}
const formatter = new Intl.NumberFormat('ru-RU');
export function money(value: number, currency: string) {
  if (!Number.isSafeInteger(value) || !currency) return 'Сумма неизвестна';
  return formatter.format(value / 100) + ' ' + (currency === 'RUB' ? '₽' : currency);
}
const date = (day: string) =>
  formatCalendarDate(day, { day: 'numeric', month: 'long', year: 'numeric' });

export function PracticeTotals({
  data,
  roster,
  compact = false,
}: {
  data: Overview;
  roster: Map<number | null | undefined, string>;
  compact?: boolean;
}) {
  if (!Array.isArray(data.totals) || !data.starts_on || !data.ends_on)
    return <p role="status">Недостаточно данных для сводки.</p>;
  const first = data.starts_on;
  const last = data.ends_on;
  return (
    <>
      <p className="practice-interval">
        {first.slice(0, 7) === last.slice(0, 7)
          ? Number(first.slice(8)) + '–' + date(last)
          : date(first) + ' — ' + date(last)}
      </p>
      {!data.totals.length && <p>За эти даты нет операций и периодов сопровождения.</p>}
      {data.totals.map((t) => {
        const line = (label: string, amount: number, main = false) => (
          <div className={'practice-row' + (main ? ' practice-main' : '')}>
            <span>{label}</span>
            <b>{money(amount, t.currency)}</b>
          </div>
        );
        const net = [t.received_minor, t.refunds_minor, t.corrections_minor].every(
          Number.isSafeInteger,
        )
          ? t.received_minor - t.refunds_minor - t.corrections_minor
          : NaN;
        const periods = data.periods.filter(
          (p) => p.currency === t.currency && p.starts_on <= last && p.ends_on >= first,
        );
        return (
          <div key={t.currency} className="practice-totals" data-currency={t.currency}>
            {data.totals.length > 1 && <h3>{t.currency}</h3>}
            {line(compact ? 'Получено за месяц' : 'Получено', t.received_minor, true)}
            {!compact && (
              <>
                {t.received_minor === 0 && <p>За эти даты поступлений с датой оплаты нет.</p>}
                {line('Возвраты', t.refunds_minor)}
                {line('Исправления', t.corrections_minor)}
                {line('После возвратов и исправлений', net, true)}
              </>
            )}
            {compact && line('Остаток по сопровождению', t.outstanding_minor)}
            {t.undated_minor !== 0 && (
              <div className="practice-undated">
                <b>
                  Без даты{compact ? '' : ' за всё время'} · {money(t.undated_minor, t.currency)}
                </b>
                <p>Эти оплаты не входят в поступления за выбранные даты.</p>
              </div>
            )}
            {!compact && (
              <>
                <details>
                  <summary className="yfc-disclosure-summary">
                    История операций
                    <DisclosureIcon />
                  </summary>
                  <p>
                    Поступления включают платежи с датой, в том числе за пакеты, и операции
                    сопровождения за выбранные даты.
                  </p>
                  {t.entries?.map((m, i) => (
                    <div className="practice-row" key={i}>
                      <span>
                        {date(m.occurred_on)} ·{' '}
                        {roster.get(m.client_id) ?? 'Сотрудничество завершено'} ·{' '}
                        {m.kind === 'refund'
                          ? 'Возврат'
                          : m.kind === 'correction'
                            ? 'Исправление'
                            : m.period_id
                              ? 'Сопровождение'
                              : 'Ручная оплата'}
                      </span>
                      <b>
                        {money(m.kind === 'receipt' ? m.amount_minor : -m.amount_minor, t.currency)}
                      </b>
                    </div>
                  ))}
                  {!t.entries?.length && <p>За выбранные даты операций нет.</p>}
                </details>
                <h3>Сопровождение</h3>
                {periods.map((p) => (
                  <div key={p.id} className="practice-period">
                    <p>
                      {roster.get(p.client_id) ?? 'Сотрудничество завершено'} · {p.service} ·{' '}
                      {date(p.starts_on)} — {date(p.ends_on)}
                    </p>
                    {line('Стоимость', p.price_minor)}
                    {line('Учтено с возвратами', p.paid_minor)}
                  </div>
                ))}
                {periods.length === 0 && <p>Нет периодов сопровождения за эти даты.</p>}
                {line('Остаток по сопровождению', t.outstanding_minor, true)}
                <p>
                  Осталось оплатить по всем периодам, которые пересекают выбранные даты. Отдельные
                  пакеты сюда не входят.
                </p>
                {line('Стоимость завершённых периодов', t.service_minor)}
                {line('Будущие периоды', t.future_minor)}
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
