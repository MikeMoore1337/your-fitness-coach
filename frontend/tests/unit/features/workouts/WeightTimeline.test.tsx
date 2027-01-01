import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PersonalProgress } from '../../../../src/features/workouts/PersonalProgress';
import { NavigationProvider } from '../../../../src/shared/navigation/router';
import { addCalendarDays } from '../../../../src/shared/dateTime';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/app?section=progress');
  vi.unstubAllGlobals();
});

type Row = [string, number];
const readings: Row[] = [
  ['2024-02-28', 80.25],
  ['2024-02-29', 79.83],
  ['2024-03-02', 80.1],
];

function show(initial: Row[], start = '2024-02-27', days = 7, fail = false) {
  const range = {
    start,
    end: addCalendarDays(start, days - 1),
    days,
    measurement_days: { weight_kg: initial.length },
    nutrition_days: 0,
    nutrition_samples: {},
    exercises: [],
  };
  const comparison = {
    previous: {
      ...range,
      start: addCalendarDays(start, -days),
      end: addCalendarDays(start, -1),
      measurement_days: { weight_kg: 5 },
    },
    current: range,
    metrics: {
      weight_kg: {
        previous: 80.53,
        current: initial.length ? 80.06 : null,
        delta: initial.length ? -0.47 : null,
        percent: -0.58,
      },
    },
  };
  let rows = initial;
  const report = () => ({
    body: {
      trends: [
        { metric: 'weight_kg', definition_id: 7, points: [{ measured_on: start, value: 111 }] },
        {
          metric: 'weight_kg',
          definition_id: null,
          points: rows.map(([measured_on, value]) => ({ measured_on, value })),
        },
      ],
    },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input) => {
      if (String(input).includes('progress/report?')) {
        if (fail) {
          fail = false;
          return Response.json({ detail: 'Ошибка' }, { status: 500 });
        }
        return Response.json(report());
      }
      return Response.json(comparison);
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <NavigationProvider>
      <QueryClientProvider client={client}>
        <FeedbackProvider>
          <PersonalProgress details={() => undefined} />
        </FeedbackProvider>
      </QueryClientProvider>
    </NavigationProvider>,
  );
  fireEvent.click(within(screen.getByRole('complementary')).getByText('Вес и замеры'));
  return async (next: Row[]) => {
    rows = next;
    await client.invalidateQueries();
  };
}
const openList = () => {
  const summary = screen.getByText('Все замеры');
  if (!summary.closest('details')?.open) fireEvent.click(summary);
  return within(screen.getByRole('list', { name: 'Замеры по дате' }));
};
const key = (el: HTMLElement, name: string) => fireEvent.keyDown(el, { key: name });

it('selects calendar gaps without inventing readings and keeps the week and list in sync', async () => {
  show([...readings].reverse());
  const chart = await screen.findByRole('slider');
  expect(chart).toHaveAttribute('aria-valuetext', '2 марта 2024, 80,1 кг');
  const week = within(screen.getByRole('navigation', { name: 'Дни выбранной недели' }));
  const list = openList();
  expect(list.getAllByRole('button').map((b) => b.querySelector('time')?.dateTime)).toEqual(
    readings.map((r) => r[0]),
  );
  expect(week.getAllByRole('button')).toHaveLength(7);
  expect(week.getAllByRole('button').filter((b) => b.tabIndex === 0)).toHaveLength(1);
  key(chart, 'ArrowLeft');
  expect(chart).toHaveAttribute('aria-valuetext', '1 марта 2024, нет замера');
  expect(week.getByRole('button', { pressed: true })).toHaveAccessibleName(/1 марта.*нет замера/);
  expect(list.queryByRole('button', { pressed: true })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Предыдущий замер' }));
  expect(list.getByRole('button', { pressed: true })).toHaveTextContent('29.02.202479,83 кг');
  const selected = week.getByRole('button', { pressed: true });
  key(selected, 'ArrowRight');
  expect(chart).toHaveAttribute('aria-valuenow', '4');
  fireEvent.click(list.getByText('28.02.2024'));
  key(list.getByRole('button', { pressed: true }), 'End');
  expect(list.getByRole('button', { pressed: true })).toHaveFocus();
  expect(chart).toHaveAttribute('aria-valuenow', '5');
  key(chart, 'Home');
  expect(chart).toHaveAttribute('aria-valuetext', '27 февраля 2024, нет замера');
  key(chart, 'End');
  expect(chart).toHaveAttribute('aria-valuetext', '4 марта 2024, нет замера');
  key(list.getAllByRole('button')[2]!, 'End');
  expect(chart).toHaveAttribute('aria-valuetext', '2 марта 2024, 80,1 кг');
  expect(screen.getByText('3 из 7 дней')).toBeVisible();
  expect(screen.getByText('5 из 7 дней')).toBeVisible();
  expect(screen.getByText('-0,47 кг')).toBeVisible();
});

it('reconciles refreshed values and permanently retires a removed selection', async () => {
  const update = show(readings);
  const chart = await screen.findByRole('slider');
  const list = openList();
  fireEvent.click(list.getByText('29.02.2024'));
  await update([
    ['2024-02-29', 78.01],
    ['2024-03-02', 80.1],
  ]);
  await list.findByText('78,01 кг');
  expect(chart).toHaveAttribute('aria-valuetext', '29 февраля 2024, 78,01 кг');
  list.getByRole('button', { pressed: true }).focus();
  await update([['2024-03-02', 80.1]]);
  await screen.findByText(/Один замер/);
  expect(list.getByRole('button', { pressed: true })).toHaveFocus();
  expect(chart).toHaveAttribute('aria-valuetext', '2 марта 2024, 80,1 кг');
  await update(readings);
  await list.findByText('79,83 кг');
  expect(chart).toHaveAttribute('aria-valuetext', '2 марта 2024, 80,1 кг');
  await update([]);
  await screen.findByText('За период Б нет замеров веса.');
  expect(screen.getByText('Период Б').parentElement).toHaveFocus();
  expect(screen.queryByRole('slider')).toBeNull();
  expect(screen.queryByText('Все замеры')).toBeNull();
});

it('shows no trend for one observation and retries the report without losing the comparison', async () => {
  show([['2024-12-31', 71.02]], '2024-12-10', 30, true);
  fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
  const chart = await screen.findByRole('slider');
  expect(chart).toHaveAttribute('aria-valuetext', '31 декабря 2024, 71,02 кг');
  expect(chart).toHaveAccessibleName(/10 дек 2024 — 8 янв 2025/);
  expect(screen.queryByText(/Разница средних/)).toBeNull();
  expect(screen.getByText(/Один замер/)).toBeVisible();
  expect(chart.querySelectorAll('circle[data-date]')).toHaveLength(1);
});

it('keeps 90 equal observations on a flat axis with one tab stop in the exact list', async () => {
  const first = '2024-11-17';
  show(
    Array.from({ length: 90 }, (_, i) => [addCalendarDays(first, i), 81.6]),
    first,
    90,
  );
  const chart = await screen.findByRole('slider');
  const dots = Array.from(chart.querySelectorAll('circle[data-date]'));
  expect(dots).toHaveLength(90);
  expect(new Set(dots.map((d) => d.getAttribute('cy'))).size).toBe(1);
  expect(new Set(dots.map((d) => d.getAttribute('cx'))).size).toBe(90);
  const list = openList();
  expect(list.getAllByRole('button').filter((b) => b.tabIndex === 0)).toHaveLength(1);
  for (const d of ['25.11.2024', '25.12.2024', '25.01.2025']) {
    fireEvent.click(list.getByText(d));
    expect(chart).toHaveAttribute('aria-valuetext', expect.stringContaining(d.slice(-4)));
    expect(list.getByRole('button', { pressed: true })).toContainElement(list.getByText(d));
  }
});
