import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PersonalProgress } from '../../../../src/features/workouts/PersonalProgress';
import { NavigationProvider } from '../../../../src/shared/navigation/router';
import { comparisonContext } from '../../../../src/shared/navigation/comparisonRoute';

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/app?section=progress');
  vi.unstubAllGlobals();
});

it('opens period B directly on nutrition, keeps the changed filter and distinguishes revisions from values', async () => {
  const params =
    'previous_from=2025-11-01&previous_to=2025-11-30&current_from=2025-12-29&current_to=2026-01-03';
  history.replaceState(null, '', '/app?section=progress&compare=nutrition&' + params);
  const range = {
    start: '2025-12-29',
    end: '2026-01-03',
    days: 6,
    nutrition_days: 0,
    measurement_days: {},
    nutrition_samples: {},
    exercises: [],
    target_met_days: { protein_g: 0, calories: 0 },
    evaluated_days: { protein_g: 0, calories: 0 },
  };
  const events: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const u = new URL(url, location.origin);
      if (u.pathname.endsWith('/events')) {
        events.push(u.search);
        const source = u.searchParams.get('source');
        const day = '2025-12-30';
        return Response.json(
          source === 'nutrition'
            ? [{ day, source, kind: 'calories', before: 1900, after: 2150, unit: 'kcal' }]
            : source === 'goal'
              ? [
                  {
                    day,
                    source,
                    kind: 'updated',
                    title: 'Жим',
                    previous_title: 'Сила',
                    before: '70.50',
                    after: '75.00',
                    unit: 'kg',
                    version: 123,
                  },
                  { day, source, kind: 'archived', after: 123 },
                ]
              : source === 'program'
                ? [{ day, source, kind: 'assigned', title: 'Для дома', version: 3 }]
                : [],
        );
      }
      return Response.json({
        previous: { ...range, start: '2025-11-01', end: '2025-11-30', days: 30 },
        current: range,
        metrics: {},
      });
    }),
  );
  const details = vi.fn();
  render(
    <NavigationProvider>
      <QueryClientProvider client={new QueryClient()}>
        <FeedbackProvider>
          <PersonalProgress details={details} />
        </FeedbackProvider>
      </QueryClientProvider>
    </NavigationProvider>,
  );
  fireEvent.click(await screen.findByText('Изменения калорийности'));
  const select = await screen.findByLabelText('Источник');
  expect(await screen.findByText(/1\s?900 ккал → 2\s?150 ккал/)).toBeVisible();
  expect(select).toHaveValue('nutrition');
  expect(events).toEqual(['?date_from=2025-12-29&date_to=2026-01-03&source=nutrition']);
  fireEvent.change(select, { target: { value: 'program' } });
  expect(await screen.findByText('Для дома')).toBeVisible();
  expect(screen.getByText(/Программа · версия 3/)).toBeVisible();
  fireEvent.change(select, { target: { value: 'adaptation' } });
  expect(await screen.findByText(/таких событий нет/)).toBeVisible();
  fireEvent.change(select, { target: { value: 'goal' } });
  expect(await screen.findByText('70,5 кг → 75 кг')).toBeVisible();
  expect(screen.getByText('Сила → Жим')).toBeVisible();
  expect(screen.getByText(/Цель · версия 123/)).toBeVisible();
  expect(screen.queryByText('123')).toBeNull();
  expect(screen.queryByText(/В архиве 123|Цель в архиве 123/)).toBeNull();
  fireEvent.click(screen.getByText('Все показатели'));
  expect(details.mock.calls[0]?.[0]).toContain('event_source=goal');
  expect(details.mock.calls[0]?.[0]).toContain(params);
  expect(comparisonContext('?compare=events&event_source=unknown').has('event_source')).toBe(false);
  expect(comparisonContext('?compare=events&event_source=nutrition&event_source=goal').size).toBe(
    0,
  );
});
