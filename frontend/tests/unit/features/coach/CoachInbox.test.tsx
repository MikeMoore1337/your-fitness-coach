import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CoachRosterAnalytics } from '../../../../src/features/coach/CoachRosterAnalytics';
import { CoachInbox } from '../../../../src/features/coach/CoachInbox';
import type {
  Client,
  CoachAssignedProgram,
  CoachInbox as CoachInboxResponse,
} from '../../../../src/shared/api/types';
import { queryKeys } from '../../../../src/shared/queryKeys';
import { NavigationProvider } from '../../../../src/shared/navigation/router';
import {
  PRODUCTION_CAPABILITIES,
  resetApiRuntime,
  setApiRuntime,
} from '../../../../src/shared/runtime/runtime';

const response = {
  date: '2026-10-07',
  timezone: 'Europe/Moscow',
  total: 1,
  generated_at: '2026-10-07T10:00:00Z',
  counts: {
    attention: 1,
    pending_reviews: 1,
    tasks: 1,
    sessions: 0,
    packages: 0,
    payments: 0,
  },
  items: [
    {
      key: 'task:1',
      kind: 'task',
      client: { id: 7, name: 'Анна' },
      title: 'Проверить следующий шаг',
      reason: 'Открытая задача тренера.',
      source_kind: 'manual',
      source_id: 1,
      action: 'open_task',
      destination: '/coach?tab=tools&tool=tasks',
      priority: 'urgent',
      created_at: '2026-10-07T09:00:00Z',
      due_at: '2026-10-07T10:00:00Z',
      evidence: [{ label: 'Срок', value: '2026-10-07T10:00:00+00:00' }],
    },
  ],
} as unknown as CoachInboxResponse;

afterEach(() => {
  cleanup();
  resetApiRuntime();
  vi.restoreAllMocks();
});

describe('CoachInbox', () => {
  it('uses the same roster names in the next meeting and queue when profile names coincide', async () => {
    const meeting = {
      ...response.items![0],
      key: 'session:2',
      kind: 'session',
      client: { id: 8, name: 'Анна' },
      action: 'open_schedule',
      title: 'Встреча сегодня',
      destination: '/coach?tab=tools&tool=schedule',
      reason: '17:20 · 45 мин.',
      due_at: new Date(Date.now() + 3_600_000).toISOString(),
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ...response, total: 2, items: [response.items![0], meeting] })),
    );
    const clients = [
      { id: 7, status: 'active', full_name: 'Анна из группы' },
      { id: 8, status: 'active', full_name: 'Анна из зала' },
    ] as Client[];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NavigationProvider>
          <CoachInbox clients={clients} />
        </NavigationProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Анна из группы')).toBeVisible();
    expect(screen.getByText('Анна из зала')).toBeVisible();
    expect(screen.getByText('17:20 · 45 мин. · Анна из зала').closest('a')).toHaveAttribute(
      'href',
      meeting.destination,
    );
    expect(screen.queryByText('Анна')).not.toBeInTheDocument();
  });

  it('distinguishes identical names by the current handle or client number and localizes the deadline', async () => {
    const second = { ...response.items![0], key: 'task:2', client: { id: 8, name: 'Анна' } };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ...response, total: 2, items: [response.items![0], second] })),
    );
    const clients = [
      { id: 7, status: 'active', full_name: 'Анна', username: 'anna_test' },
      { id: 8, status: 'active', full_name: 'Анна' },
    ] as Client[];
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NavigationProvider>
          <CoachInbox clients={clients} />
        </NavigationProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Анна · @anna_test')).toBeVisible();
    expect(screen.getByText('Анна · Клиент №8')).toBeVisible();
    const deadlines = screen.getAllByText('Сегодня, 13:00');
    expect(deadlines).toHaveLength(2);
    expect(deadlines[0]).toHaveAttribute('datetime', '2026-10-07T10:00:00Z');
  });
  it('hides a stale assignment signal on activation or disconnection', async () => {
    const queryClient = new QueryClient();
    const item = { ...response.items![0], action: 'assign_program', title: 'Плана нет' };
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ...response, items: [item] })),
    );
    const view = (clients: Client[]) => (
      <QueryClientProvider client={queryClient}>
        <NavigationProvider>
          <CoachInbox clients={clients} />
        </NavigationProvider>
      </QueryClientProvider>
    );
    const client = { id: 7, status: 'active', program_status: 'none' } as Client;
    const { rerender } = render(view([client]));
    expect(await screen.findByText('Плана нет')).toBeVisible();
    rerender(view([{ ...client, program_status: 'personal' }]));
    expect(screen.queryByText('Плана нет')).not.toBeInTheDocument();
    rerender(view([client]));
    expect(screen.getByText('Плана нет')).toBeVisible();
    rerender(view([]));
    expect(screen.queryByText('Анна')).not.toBeInTheDocument();
  });

  it('renders one server-derived action without private payload fields', async () => {
    setApiRuntime({ kind: 'production', capabilities: PRODUCTION_CAPABILITIES });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify(response), { status: 200 }),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <NavigationProvider>
          <CoachInbox />
        </NavigationProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Очередь' })).toBeVisible();
    expect(await screen.findByText('Проверить следующий шаг')).toBeVisible();
    expect(screen.getByText('Задачи')).toBeVisible();
    expect(screen.queryByText('Секретная заметка')).not.toBeInTheDocument();
  });
});

it('filters the live inbox and resolves discussion without applying the proposed load', async () => {
  setApiRuntime({ kind: 'production', capabilities: PRODUCTION_CAPABILITIES });
  const proposal = {
    proposal_id: 'a'.repeat(64),
    eligibility_status: 'eligible',
    proposed_action: 'set_load',
    proposed_weight: 42.5,
    target_set_updates: [{ set_id: 8, set_version: 3 }],
    target_workout_id: 7,
    target_revision_number: 2,
  };
  const exercise = {
    exercise_id: 9,
    exercise_title: 'Жим лёжа',
    guidance: { load_unit: 'kg', proposal, evidence: { sessions: [] } },
  };
  const fetchMock = vi.spyOn(globalThis, 'fetch');
  for (const data of [
    response,
    { exercises: [exercise] },
    { decision: 'discuss', applied_set_ids: [] },
    { exercises: [] },
  ]) {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(data), { status: 200 }));
  }
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <NavigationProvider>
        <CoachInbox
          programs={[
            {
              id: 5,
              is_active: true,
              status: 'active',
              client_id: 7,
              title: 'Силовая',
            } as CoachAssignedProgram,
          ]}
        />
      </NavigationProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('Проверить следующий шаг');
  const filter = screen.getByLabelText('События клиентов');
  fireEvent.change(filter, { target: { value: 'reviews' } });
  expect(screen.getByText('В этом фильтре пусто')).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fireEvent.change(filter, { target: { value: 'progression' } });
  fireEvent.click(await screen.findByText('Сверить подходы'));
  fireEvent.click(screen.getByRole('button', { name: /Обсудить 42,5/ }));
  expect(await screen.findByText(/Отмечено для обсуждения/)).toBeVisible();
  expect(screen.queryByText('Сверить подходы')).toBeNull();
  expect(JSON.parse(String(fetchMock.mock.calls[2]?.[1]?.body))).toEqual({
    decision: 'discuss',
    exercise_id: 9,
    workout_id: 7,
    expected_revision_number: 2,
    expected_set_versions: { 8: 3 },
  });
});

it('counts authorized reports separately from recipients even without a signal on this page', async () => {
  setApiRuntime({ kind: 'production', capabilities: PRODUCTION_CAPABILITIES });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) =>
    String(path).includes('/attention')
      ? Response.json({
          items: [],
          total: 105,
          pending_by_client: [
            { client_id: 7, count: 2 },
            { client_id: 8, count: 1 },
          ],
        })
      : Response.json([]),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CoachRosterAnalytics clients={[]} programs={[]} onOpenClient={vi.fn()} />
    </QueryClientProvider>,
  );
  const metric = screen.getByText('Итоги на проверке').parentElement!;
  expect(metric).toHaveTextContent('—');
  expect(await screen.findByText('Клиентов: 2')).toBeVisible();
  expect(metric.querySelector('strong')).toHaveTextContent('3');
});

it.each([0, 1, 2, 24, 49, 50, 51, 125])(
  'shows returned events and reaches the last of %i check-ins',
  async (total) => {
    setApiRuntime({ kind: 'production', capabilities: PRODUCTION_CAPABILITIES });
    const review = (i: number) => ({
      client_id: 7,
      client_name: 'Клиент ' + i,
      check_in_id: i,
      week_start: '2026-10-05',
      created_at: response.generated_at,
    });
    const items = Array.from({ length: Math.min(50, total) }, (_, i) => ({
      ...response.items![0],
      key: 'check-in:' + (i + 1),
      action: 'review_check_in',
      client: { id: 7, name: review(i + 1).client_name },
    }));
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) => {
      const url = new URL(String(path), 'http://localhost');
      if (url.pathname === '/api/v1/coach/inbox')
        return Response.json({
          ...response,
          items,
          total,
          counts: { ...response.counts, pending_reviews: total },
        });
      const start = Number(url.searchParams.get('offset'));
      return Response.json({
        total,
        items: Array.from({ length: Math.min(6, total - start) }, (_, i) => review(i + start + 1)),
      });
    });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <NavigationProvider>
          <CoachInbox />
        </NavigationProvider>
      </QueryClientProvider>,
    );
    await screen.findByRole('tab', { name: 'Анкеты ' + total });
    expect(screen.queryAllByRole('link')).toHaveLength(Math.min(6, total));
    expect(!!screen.queryByText(/Событий в выборке/)).toBe(total > 50);
    fireEvent.change(screen.getByLabelText('События клиентов'), { target: { value: 'reviews' } });
    if (total > 6) {
      const select = await screen.findByLabelText('Страница очереди');
      const page = Math.floor((total - 1) / 6);
      screen.getByTestId('coach-inbox').scrollIntoView = vi.fn();
      fireEvent.change(select, { target: { value: String(page) } });
      expect(screen.getByTestId('coach-inbox').scrollIntoView).toHaveBeenCalled();
      if (total > 50)
        expect(fetchMock.mock.calls.at(-1)?.[0]).toContain(
          'status=pending&limit=6&offset=' + page * 6,
        );
    }
    if (total) expect(await screen.findByText('Клиент ' + total)).toBeVisible();
    else expect(await screen.findByText('В этом фильтре пусто')).toBeVisible();
    if (total <= 50) expect(fetchMock).toHaveBeenCalledTimes(1);
  },
);

it('revalidates cached report pages before restoring focus on return', async () => {
  const cache = new QueryClient({
    defaultOptions: { queries: { staleTime: 60_000, retry: false } },
  });
  const page = (name: string, total: number) => ({
    total,
    items: [
      {
        client_id: 7,
        client_name: name,
        check_in_id: 18,
        week_start: '2026-10-05',
        created_at: response.generated_at,
      },
    ],
  });
  cache.setQueryData(
    [...queryKeys.trainer.checkInReviews('pending'), 'queue', 6, 6],
    page('Прежняя запись', 55),
  );
  const fetchMock = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (path) =>
      Response.json(
        String(path).includes('/inbox')
          ? { ...response, total: 108, counts: { ...response.counts, pending_reviews: 107 } }
          : page('Анна', 107),
      ),
    );
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
  render(
    <QueryClientProvider client={cache}>
      <NavigationProvider>
        <CoachInbox
          position={{
            filter: 'reviews',
            index: 6,
            key: 'check-in:18',
            top: 110,
            destination: '/coach?client_id=7&focus=weekly_check_in&check_in_id=18',
          }}
        />
      </NavigationProvider>
    </QueryClientProvider>,
  );
  await screen.findByText('Анна');
  expect(screen.queryByText('Прежняя запись')).toBeNull();
  expect(screen.getByRole('tab', { name: 'Анкеты 107' })).toBeVisible();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await waitFor(() => expect(screen.getByRole('link', { name: 'Проверить' })).toHaveFocus());
});
