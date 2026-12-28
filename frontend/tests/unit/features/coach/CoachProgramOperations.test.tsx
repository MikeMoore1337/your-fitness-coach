import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Client,
  CoachAssignedProgram,
  ProgramTemplate,
} from '../../../../src/shared/api/types';
import { CoachGroups } from '../../../../src/features/coach/CoachGroups';
import { CoachProgramOperations } from '../../../../src/features/coach/CoachProgramOperations';
import { setAccessToken, switchAuthenticatedAccount } from '../../../../src/shared/api/client';
import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';

const template = {
  id: 15,
  title: 'Базовая программа',
  default_duration_weeks: 6,
  goal: 'recomposition',
  level: 'intermediate',
  days: [],
} as unknown as ProgramTemplate;

const clients = [
  { id: 71, status: 'active', full_name: 'Анна', program_status: 'none' },
  { id: 72, status: 'active', full_name: 'Иван', program_status: 'none' },
] as Client[];

function renderOperations(programs: CoachAssignedProgram[] = [], roster = clients) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <CoachProgramOperations clients={roster} programs={programs} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('CoachProgramOperations', () => {
  it('drops the private library immediately when its owner leaves the roster', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify([template])))
      .mockResolvedValueOnce(
        new Response(JSON.stringify([{ ...template, id: 17, title: 'Другой план' }])),
      );
    const cache = new QueryClient();
    const form = (roster: Client[]) => (
      <QueryClientProvider client={cache}>
        <FeedbackProvider>
          <CoachProgramOperations clients={roster} programs={[]} />
        </FeedbackProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(form(clients));
    fireEvent.change(await screen.findByLabelText('Базовый шаблон'), { target: { value: '15' } });
    expect(screen.getByText(/Базовая программа/)).toBeInTheDocument();
    rerender(form(clients.slice(1)));
    expect(screen.queryByText(/Базовая программа/)).not.toBeInTheDocument();
    expect(await screen.findByText(/Другой план/)).toBeInTheDocument();
    expect(screen.getByLabelText('Базовый шаблон')).toHaveValue('');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['personal', 'Есть личная программа'],
    ['coach', 'Есть программа тренера'],
    ['unavailable', 'Назначение недоступно'],
    [null, 'Нет данных о программе'],
    [undefined, 'Нет данных о программе'],
  ] as const)(
    'does not infer eligibility from missing assignment details (%s)',
    async (status, label) => {
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response(JSON.stringify([template])));
      renderOperations([], [{ ...clients[0]!, program_status: status }]);
      fireEvent.change(await screen.findByLabelText('Базовый шаблон'), { target: { value: '15' } });
      fireEvent.click(screen.getByRole('checkbox', { name: new RegExp(label) }));
      const submit = screen.getByRole('button', { name: /Назначить выбранным/ });
      expect(submit).toBeDisabled();
      fireEvent.submit(submit.closest('form')!);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  it('reviews shared template assignment and reports each client result', async () => {
    const keys: Array<string | null> = [];
    const assignmentRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/v1/programs/templates/mine')) {
        return new Response(JSON.stringify([template]), { status: 200 });
      }
      if (url.endsWith('/coach/bulk/preview')) {
        const ids = JSON.parse(String(init?.body)).client_ids as number[];
        return Response.json(
          ids.map((id) => ({ client_id: id, link_id: id + 100, eligible: true })),
        );
      }
      if (url.includes('/api/v1/coach/clients/72/templates/15/assign')) {
        keys.push(new Headers(init?.headers).get('Idempotency-Key'));
        assignmentRequests.push({ url, body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify({ detail: 'У клиента уже есть активная программа' }), {
          status: 409,
        });
      }
      if (url.includes('/api/v1/coach/clients/71/templates/15/assign')) {
        keys.push(new Headers(init?.headers).get('Idempotency-Key'));
        assignmentRequests.push({ url, body: JSON.parse(String(init?.body)) });
        return new Response(
          JSON.stringify({
            user_program_id: 501,
            workouts_created: 18,
            status: 'scheduled',
            start_date: '2026-09-30',
            duration_weeks: 6,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ detail: `Unexpected request: ${url}` }), {
        status: 500,
      });
    });
    renderOperations();

    fireEvent.change(await screen.findByLabelText('Базовый шаблон'), {
      target: { value: '15' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: /Анна/ }));
    fireEvent.click(screen.getByRole('checkbox', { name: /Иван/ }));
    expect(screen.getByText(/активная программа автоматически не заменяется/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назначить выбранным · 2' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Назначить 2' }));

    expect(await screen.findByText('программа назначена')).toBeInTheDocument();
    expect(await screen.findByText(/У клиента уже есть активная программа/)).toBeInTheDocument();
    await waitFor(() => expect(assignmentRequests).toHaveLength(2));
    expect(assignmentRequests.map(({ body }) => body)).toEqual([
      { duration_weeks: 6, replace_active: false, link_id: 171, groups: {} },
      { duration_weeks: 6, replace_active: false, link_id: 172, groups: {} },
    ]);
    expect(screen.getByRole('checkbox', { name: /Иван/ })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Анна/ })).not.toBeChecked();
    expect(keys.every(Boolean)).toBe(true);
    expect(new Set(keys).size).toBe(2);
    fireEvent.click(screen.getByRole('button', { name: 'Назначить выбранным · 1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Назначить 1' }));
    await waitFor(() => expect(assignmentRequests).toHaveLength(3));
    expect(assignmentRequests[2]?.url).toContain('/clients/72/');
    expect(keys[2]).toBe(keys[assignmentRequests.findIndex((r) => r.url.includes('/clients/72/'))]);
  });

  it('does not open a confirmation if the server excluded the last recipient', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json([template]))
      .mockResolvedValueOnce(
        Response.json([
          { client_id: 71, link_id: 8, eligible: false, reason: 'Назначение недоступно' },
        ]),
      );
    renderOperations();
    fireEvent.click(screen.getByText('Подготовить и назначить программу'));
    fireEvent.change(await screen.findByLabelText('Базовый шаблон'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Анна/ }));
    const submit = screen.getByRole('button', { name: /Назначить выбранным/ });
    fireEvent.click(submit);
    await screen.findByText(/Нет доступных получателей/);
    expect(screen.getByText('Пропущено. Назначение недоступно')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(submit).toHaveTextContent('· 0');
    expect(submit).toBeDisabled();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each(['truncated', 'abort'])(
    'replays only the unknown receipt across a roster failure and blocks duplicate confirmation (%s)',
    async (failure) => {
      const keys: string[] = [];
      const assigned = vi.fn();
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, options) => {
        const url = String(path);
        if (url.endsWith('/mine')) return Response.json([template]);
        if (url.endsWith('/bulk/preview'))
          return Response.json(
            clients.map((c) => ({ client_id: c.id, link_id: c.id, eligible: true })),
          );
        if (url.includes('/71/templates/')) {
          assigned();
          return Response.json({ user_program_id: 301 });
        }
        if (url.includes('/72/templates/')) {
          keys.push(new Headers(options?.headers).get('Idempotency-Key')!);
          if (failure === 'abort' && keys.length === 1) {
            // The first response has already been processed when another tab
            // refreshes this account's token during the second response.
            await new Promise((resolve) => setTimeout(resolve, 0));
            setAccessToken('synthetic-refreshed');
            return Response.json({ user_program_id: 302 });
          }
          if (keys.length === 1) return new Response('{"user_program_id":');
          if (keys.length === 2)
            return Response.json(
              { detail: 'Данные клиента меняются. Повторите проверку.' },
              { status: 409 },
            );
          return Response.json({ user_program_id: 302 });
        }
        throw new Error('Unexpected request');
      });
      const cache = new QueryClient();
      const form = (roster?: Client[]) => (
        <QueryClientProvider client={cache}>
          <FeedbackProvider>
            <CoachProgramOperations clients={roster} programs={[]} retryRoster={() => undefined} />
          </FeedbackProvider>
        </QueryClientProvider>
      );
      const { rerender } = render(form(clients));
      fireEvent.change(await screen.findByLabelText('Базовый шаблон'), { target: { value: '15' } });
      fireEvent.click(screen.getByRole('button', { name: 'Выбрать всех' }));
      fireEvent.click(screen.getByRole('button', { name: /Назначить выбранным/ }));
      const confirm = await screen.findByRole('button', { name: 'Назначить 2' });
      fireEvent.click(confirm);
      fireEvent.click(confirm);
      await screen.findByText(/Ответ не получен/);
      rerender(form());
      expect(screen.queryByText(/Анна|Иван/)).toBeNull();
      rerender(form(clients));
      fireEvent.click(await screen.findByRole('button', { name: /Повторить без ответа · 1/ }));
      if (failure === 'abort') {
        await waitFor(() => expect(keys).toHaveLength(2));
        const retry = await screen.findByRole('button', { name: /Повторить без ответа · 1/ });
        await waitFor(() => expect(retry).toBeEnabled());
        fireEvent.click(retry);
      }
      await waitFor(() => expect(screen.getAllByText('программа назначена')).toHaveLength(2));
      expect(assigned).toHaveBeenCalledOnce();
      expect(keys).toHaveLength(3);
      expect(keys[0]).toBeTruthy();
      expect(new Set(keys).size).toBe(1);
      expect(screen.queryByText(/Повторить без ответа/)).toBeNull();
    },
  );

  it('stops the batch if a different account signs in between writes', async () => {
    const roster = Array.from({ length: 5 }, (_, i) => ({
      ...clients[0]!,
      id: i + 1,
      full_name: 'Клиент ' + i,
    }));
    const sent: string[] = [];
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) => {
      const url = String(path);
      if (url.endsWith('/mine')) return Response.json([template]);
      if (url.endsWith('/bulk/preview'))
        return Response.json(
          roster.map((c) => ({ client_id: c.id, link_id: c.id, eligible: true })),
        );
      sent.push(url);
      await pending;
      return Response.json({ user_program_id: 123 });
    });
    renderOperations([], roster);
    fireEvent.change(await screen.findByLabelText('Базовый шаблон'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать всех' }));
    fireEvent.click(screen.getByRole('button', { name: /Назначить выбранным/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Назначить 5' }));
    await waitFor(() => expect(sent).toHaveLength(4));
    switchAuthenticatedAccount(9999);
    release();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Назначить выбранным/ })).toBeEnabled(),
    );
    expect(sent).toHaveLength(4);
    expect(screen.queryByText(/Назначено:|программа назначена/)).toBeNull();
  });

  it('pins the reviewed participants and asks for a fresh check when a skipped plan ends', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json([template]))
      .mockResolvedValueOnce(
        Response.json([
          { client_id: 71, link_id: 8, eligible: true },
          { client_id: 72, link_id: 9, eligible: false, reason: 'Есть личная программа' },
        ]),
      );
    const cache = new QueryClient();
    const form = (roster: Client[]) => (
      <QueryClientProvider client={cache}>
        <FeedbackProvider>
          <CoachProgramOperations clients={roster} programs={[]} />
        </FeedbackProvider>
      </QueryClientProvider>
    );
    const { rerender } = render(
      form([clients[0]!, { ...clients[1]!, program_status: 'personal' }]),
    );
    fireEvent.click(screen.getByText('Подготовить и назначить программу'));
    fireEvent.change(await screen.findByLabelText('Базовый шаблон'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать всех' }));
    fireEvent.click(screen.getByRole('button', { name: 'Назначить выбранным · 1' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Получат программу: 1. Пропущено: 1.');
    expect(dialog).toHaveTextContent('Есть личная программа');
    rerender(form(clients));
    expect(dialog).not.toHaveTextContent('Есть личная программа');
    expect(dialog).toHaveTextContent('Список изменился');
    expect(screen.getByRole('button', { name: 'Назначить 1' })).toBeDisabled();
    cache.setQueryData(
      ['templates', 'coach', [71, 72]],
      [{ ...template, default_duration_weeks: 7 }],
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText(/Шаблон изменился/)).toBeVisible();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('pins the group selection while checking it and removes the last revoked recipient', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const onPrograms = vi.fn();
    const cache = new QueryClient();
    const form = (roster: Client[]) => (
      <QueryClientProvider client={cache}>
        <FeedbackProvider>
          <CoachGroups owner={42} clients={roster} onPrograms={onPrograms} onFilter={vi.fn()} />
        </FeedbackProvider>
      </QueryClientProvider>
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (path, options) => {
      if (String(path).includes('/coach/groups?'))
        return Response.json([{ id: 4, name: 'Группа', count: 1, version: 3, client_ids: [71] }]);
      expect(String(path)).toContain('/coach/bulk/preview');
      expect(JSON.parse(String(options?.body))).toEqual({
        groups: { '4': 3 },
        client_ids: [],
        action: 'program',
      });
      await pending;
      return Response.json([{ client_id: 71, link_id: 8, eligible: true }]);
    });
    const { rerender } = render(form(clients));
    fireEvent.click(await screen.findByRole('button', { name: 'Выбрать нескольких' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Программа' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /Группа/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Проверить получателей' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: /Анна/ })).toBeDisabled());
    expect(screen.getByRole('tab', { name: 'Задание' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: /Группа/ })).toBeDisabled();
    release();
    expect(await screen.findByRole('button', { name: /Перейти к программам/ })).toBeEnabled();
    rerender(form([]));
    expect(screen.queryByRole('button', { name: /Перейти к программам/ })).toBeNull();
    expect(screen.queryByText(/Анна/)).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Можно назначить: 0. Пропущено: 1.');
    expect(onPrograms).not.toHaveBeenCalled();
  });

  it('clones the selected template through the provenance-preserving endpoint', async () => {
    const cloneRequest = vi.fn();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const clonedTemplate = { ...template, id: 16, title: 'Базовая программа (копия)' };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/v1/programs/templates/mine')) {
        return new Response(JSON.stringify([template, clonedTemplate]), { status: 200 });
      }
      if (url.endsWith('/api/v1/programs/templates/15/clone')) {
        cloneRequest(init);
        await pending;
        return new Response(JSON.stringify(clonedTemplate), { status: 201 });
      }
      return new Response(JSON.stringify({ detail: `Unexpected request: ${url}` }), {
        status: 500,
      });
    });
    renderOperations();

    fireEvent.change(await screen.findByLabelText('Базовый шаблон'), {
      target: { value: '15' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Создать копию выбранного шаблона' }));
    expect(
      screen.getByText(/Исходная программа и назначения клиентов не изменятся/),
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Создать копию' }));
    await waitFor(() => expect(screen.getByLabelText('Базовый шаблон')).toBeDisabled());
    expect(screen.getByRole('button', { name: /Назначить выбранным/ })).toBeDisabled();
    release();

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Создана копия «Базовая программа (копия)»',
    );
    expect(cloneRequest).toHaveBeenCalledWith(expect.objectContaining({ method: 'POST' }));
    expect(await screen.findByLabelText('Базовый шаблон')).toHaveValue('16');
  });
});
