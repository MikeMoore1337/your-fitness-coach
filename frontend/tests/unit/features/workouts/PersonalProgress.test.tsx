import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PersonalProgress, periodPreset } from '../../../../src/features/workouts/PersonalProgress';
import { NavigationProvider } from '../../../../src/shared/navigation/router';
import { sampleCoverage } from '../../../../src/features/workouts/progressFormat';
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/app?section=progress');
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
it('uses the genitive after из in day counts', () => {
  expect(sampleCoverage(1, 1)).toBe('1 из 1 дня');
  expect(sampleCoverage(1, 2)).toBe('1 из 2 дней');
  expect(sampleCoverage(0, 11)).toBe('0 из 11 дней');
  expect(sampleCoverage(0, 21)).toBe('0 из 21 дня');
  expect(sampleCoverage(undefined, 7)).toBe('Число дней неизвестно');
});
it('pairs each average with its own samples after a period switch and a refresh', async () => {
  const range = {
    start: '2024-12-30',
    end: '2025-01-05',
    days: 7,
    nutrition_days: 6,
    measurement_days: { weight_kg: 2, waist_cm: 1 },
    exercises: [],
    nutrition_samples: { calories: 5, protein_g: 3, fat_g: 2, carbs_g: 0 },
    target_met_days: { protein_g: 1, calories: 1 },
    evaluated_days: { protein_g: 4, calories: 4 },
  };
  const other = {
    ...range,
    start: '2025-01-02',
    days: 4,
    measurement_days: { weight_kg: 1 },
    nutrition_samples: { calories: 4, protein_g: 1, fat_g: 0, carbs_g: 2 },
  };
  const reply = {
    previous: range,
    current: other,
    overlaps: true,
    metrics: {
      calories: { previous: 10000, current: 1245.25 },
      protein_g: { previous: 132, current: 0 },
      fat_g: { previous: 43.8, current: null },
      carbs_g: { previous: null, current: 15 },
      weight_kg: { previous: 81.25, current: 80.75 },
      waist_cm: { previous: 86, current: null },
    },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url) =>
      Response.json(
        String(url).includes('progress/report?')
          ? { body: { trends: [] } }
          : String(url).includes('comparison?')
            ? { ...reply, current: range }
            : reply,
      ),
    ),
  );
  const client = new QueryClient();
  render(
    <NavigationProvider>
      <QueryClientProvider client={client}>
        <FeedbackProvider>
          <PersonalProgress details={() => undefined} />
        </FeedbackProvider>
      </QueryClientProvider>
    </NavigationProvider>,
  );
  const row = (name: string) => screen.getByText(name).parentElement;
  expect(await screen.findByText(/Периоды пересекаются/)).toBeVisible();
  expect(row('Средний вес')).toHaveTextContent('А — 2 из 7 дней · Б — 1 из 4 дней');
  expect(row('Талия')).toHaveTextContent('А — 1 из 7 дней · Б — 0 из 4 дней');
  fireEvent.click(within(screen.getByRole('article')).getByText('Итог недели'));
  expect(row('Калории')).toHaveTextContent('А — 5 из 7 дней · Б — 4 из 4 дней');
  fireEvent.click(screen.getByText('Посмотреть подробности'));
  expect(row('Белок')).toHaveTextContent(/132 → 0 г.*А — 3 из 7 дней · Б — 1 из 4 дней/);
  expect(row('Жиры')).toHaveTextContent(/43,8 г → —.*А — 2 из 7 дней · Б — 0 из 4 дней/);
  expect(row('Углеводы')).toHaveTextContent(/— → 15 г.*А — 0 из 7 дней · Б — 2 из 4 дней/);
  other.nutrition_samples.protein_g = 2;
  reply.metrics.protein_g.current = 95;
  await client.invalidateQueries();
  expect(await screen.findByText('132 → 95 г')).toBeVisible();
  expect(row('Белок')).toHaveTextContent('Б — 2 из 4 дней');
  fireEvent.click(screen.getByText('Сравнить'));
  fireEvent.change(screen.getByLabelText('Быстрый выбор'), { target: { value: '7' } });
  fireEvent.click(within(screen.getByRole('article')).getByText('Сравнить'));
  await screen.findByText('За период Б нет замеров веса.');
  fireEvent.click(within(screen.getByRole('complementary')).getByText('Питание'));
  expect(row('Белок')).toHaveTextContent('А — 3 из 7 дней · Б — 3 из 7 дней');
});
it('keeps absent values distinct from zero and gates private uploads', async () => {
  const range = {
    start: '2024-12-30',
    end: '2025-01-01',
    days: 3,
    measurement_days: {},
    nutrition_samples: {},
    nutrition_days: 0,
    exercises: [],
  };
  const reply = {
    previous: { ...range, start: '2024-12-23', end: '2024-12-25' },
    current: { ...range, measurement_days: { weight_kg: 1 } },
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
        <FeedbackProvider>
          <PersonalProgress details={() => undefined} />
        </FeedbackProvider>
      </QueryClientProvider>
    </NavigationProvider>,
  );
  expect(await screen.findByText('0 из 2')).toBeTruthy();
  expect(screen.getByText('— → 78,5 кг')).toBeTruthy();
  expect(screen.getByText('В среднем · А — 0 из 3 дней · Б — 1 из 3 дней')).toBeVisible();
  fireEvent.click(screen.getByText('Фото'));
  fireEvent.click(within(screen.getByRole('complementary')).getByText('Добавить фото'));
  expect(await screen.findByText('Хранилище фотографий недоступно.')).toBeTruthy();
  expect(screen.getByText('Сохранить фото')).toHaveProperty('disabled', true);
});
it.each(['list', 'shortcut', 'history'])(
  'starts a new goal from %s without carrying over the edit',
  async (entry) => {
    const goal = {
      goal_id: 'a',
      title: 'Цель А',
      metric: 'weight_kg',
      version: 3,
      baseline: 85,
      target: 78,
      deadline: '2027-03-01',
      started_on: '2026-12-01',
    };
    const writes: RequestInit[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init: RequestInit = {}) => {
        if (init.method === 'POST' || init.method === 'PUT') {
          writes.push(init);
          return Response.json({ detail: 'Проверьте срок' }, { status: 422 });
        }
        if (String(url).endsWith('/versions')) return Response.json([goal]);
        if (String(url).endsWith('/me/goals'))
          return Response.json([{ goal, unit: 'kg', status: 'active' }]);
        return new Response(null, { status: 503 });
      }),
    );
    render(
      <NavigationProvider>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <FeedbackProvider>
            <PersonalProgress details={() => undefined} />
          </FeedbackProvider>
        </QueryClientProvider>
      </NavigationProvider>,
    );
    const shortcut = () => within(screen.getByRole('complementary'));
    fireEvent.click(screen.getByText('Цели'));
    fireEvent.click(await screen.findByText('Изменить'));
    expect(screen.getByRole('heading', { name: 'Изменение цели' })).toBeVisible();
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Мой черновик' } });
    fireEvent.click(shortcut().getByText('Мои цели'));
    fireEvent.click(screen.getByText('Отмена'));
    expect(screen.getByLabelText('Название')).toHaveValue('Мой черновик');
    fireEvent.click(shortcut().getByText(entry === 'history' ? 'История цели' : 'Мои цели'));
    fireEvent.click(screen.getByText('Выйти без сохранения'));
    await screen.findByRole('heading', { name: entry === 'history' ? 'История цели' : 'Мои цели' });
    fireEvent.click(
      (entry === 'list' ? within(screen.getByRole('article')) : shortcut()).getByText('Новая цель'),
    );
    expect(screen.getByRole('heading', { name: 'Новая цель' })).toBeVisible();
    expect(screen.getByLabelText('Название')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('Показатель'), { target: { value: 'waist_cm' } });
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Цель Б' } });
    fireEvent.change(screen.getByLabelText('Сейчас'), { target: { value: '85' } });
    fireEvent.change(screen.getByLabelText('Цель'), { target: { value: '81' } });
    fireEvent.change(screen.getByLabelText('Срок'), { target: { value: '2027-07-01' } });
    fireEvent.submit(screen.getByText('Сохранить цель').closest('form')!);
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Название')).toHaveValue('Цель Б');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.method).toBe('POST');
    const body = JSON.parse(String(writes[0]?.body));
    expect(body).toMatchObject({ title: 'Цель Б', metric: 'waist_cm' });
    expect(body).not.toHaveProperty('version');
    expect(body).not.toHaveProperty('goal_id');
  },
);
