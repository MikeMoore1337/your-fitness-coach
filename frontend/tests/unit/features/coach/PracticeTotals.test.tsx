import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import {
  PracticeTotals,
  money,
  practiceRoster,
} from '../../../../src/features/coach/PracticeTotals';
import type { ApiSchemas } from '../../../../src/shared/api/types';
const month: ApiSchemas['PracticeOverview'] = {
  today: '2026-12-29',
  starts_on: '2026-12-01',
  ends_on: '2026-12-31',
  periods: [],
  totals: [],
  active_clients: 1,
  new_clients: 0,
  ended_clients: 0,
  completed_sessions: 0,
  upcoming_sessions: 0,
};
const total: ApiSchemas['CurrencySummary'] = {
  currency: 'RUB',
  received_minor: 0,
  refunds_minor: 0,
  corrections_minor: 0,
  outstanding_minor: 0,
  service_minor: 0,
  future_minor: 0,
  undated_minor: 40000,
};
const view = (...totals: ApiSchemas['CurrencySummary'][]) => (
  <PracticeTotals data={{ ...month, totals }} roster={new Map()} />
);
afterEach(cleanup);
it('distinguishes no records, a known zero and an unknown amount', () => {
  const { rerender } = render(view());
  expect(screen.getByText(/нет операций и периодов/)).toBeVisible();
  expect(screen.queryByText('0 ₽')).toBeNull();
  rerender(view(total));
  expect(screen.getByText('Получено').parentElement).toHaveTextContent('0 ₽');
  expect(screen.getByText(/Без даты за всё время/)).toHaveTextContent('400 ₽');
  expect(screen.getByText(/не входят в поступления/)).toBeVisible();
  expect(money(NaN, 'RUB')).toBe('Сумма неизвестна');
});
it('keeps refunds, corrections, outstanding periods and currencies separate', () => {
  render(
    view(
      {
        ...total,
        received_minor: 80000,
        refunds_minor: 10000,
        corrections_minor: 5000,
        outstanding_minor: 135000,
      },
      { ...total, currency: 'EUR', received_minor: 9012, undated_minor: 0 },
    ),
  );
  expect(screen.getByText(/1–31 декабря 2026/)).toBeVisible();
  const [rub, eur] = screen.getAllByText('После возвратов и исправлений');
  expect(rub!.parentElement).toHaveTextContent('650 ₽');
  expect(eur!.parentElement).toHaveTextContent('90,12 EUR');
  expect(screen.getAllByText('Остаток по сопровождению')[0]!.parentElement).toHaveTextContent(
    '1 350 ₽',
  );
});

it('disambiguates duplicate payment and booking recipients without changing unique names', () => {
  const roster = practiceRoster([
    { id: 1, full_name: 'Алексей Орлов', username: 'orlov_a' },
    { id: 2, full_name: ' Алексей Орлов ' },
    { id: 3, full_name: 'Анна' },
  ]);
  expect(roster.get(1)).toBe('Алексей Орлов · @orlov_a');
  expect(roster.get(2)).toBe('Алексей Орлов · Клиент №2');
  expect(roster.get(3)).toBe('Анна');
});
