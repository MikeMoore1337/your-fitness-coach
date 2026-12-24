import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PersonalProgress, periodPreset } from '../../../../src/features/workouts/PersonalProgress';
import { NavigationProvider } from '../../../../src/shared/navigation/router';
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('uses inclusive calendar days across leap years and year boundaries', () => {
  expect(periodPreset('2024-03-05', 'month')).toEqual([
    '2024-02-01',
    '2024-02-29',
    '2024-03-01',
    '2024-03-05',
  ]);
  expect(periodPreset('2025-01-01', 'week')).toEqual([
    '2024-12-23',
    '2024-12-25',
    '2024-12-30',
    '2025-01-01',
  ]);
  for (const days of [7, 30, 90]) {
    const intervals = periodPreset('2024-03-01', String(days)).map(Date.parse);
    expect(intervals[3]! - intervals[0]!).toBe((days * 2 - 1) * 86400000);
    expect(intervals[2]! - intervals[1]!).toBe(86400000);
  }
});
it('keeps absent values distinct from zero and gates private uploads', async () => {
  const range = {
    start: '2024-12-30',
    end: '2025-01-01',
    days: 3,
    measurement_days: {},
    nutrition_days: 0,
    exercises: [],
  };
  const reply = {
    previous: { ...range, start: '2024-12-23', end: '2024-12-25' },
    current: range,
    metrics: {
      weight_kg: { previous: null, current: 78.5 },
      completed_workouts: { previous: null, current: 0 },
      planned_workouts: { previous: null, current: 2 },
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input) =>
      Response.json(
        String(input).includes('progress-photos')
          ? { available: false, items: [], more: false }
          : reply,
      ),
    ),
  );
  render(
    <NavigationProvider>
      <QueryClientProvider client={new QueryClient()}>
        <PersonalProgress details={() => undefined} />
      </QueryClientProvider>
    </NavigationProvider>,
  );
  expect(await screen.findByText('0 из 2')).toBeTruthy();
  expect(screen.getByText('— → 78,5 кг')).toBeTruthy();
  fireEvent.click(screen.getByText('Фото'));
  fireEvent.click(within(screen.getByRole('complementary')).getByText('Добавить фото'));
  expect(await screen.findByText('Хранилище фотографий недоступно.')).toBeTruthy();
  expect(screen.getByText('Сохранить фото')).toHaveProperty('disabled', true);
});
