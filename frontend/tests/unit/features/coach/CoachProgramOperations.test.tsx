import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Client,
  CoachAssignedProgram,
  ProgramTemplate,
} from '../../../../src/shared/api/types';
import { CoachProgramOperations } from '../../../../src/features/coach/CoachProgramOperations';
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
      { duration_weeks: 6, replace_active: false },
      { duration_weeks: 6, replace_active: false },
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

  it('clones the selected template through the provenance-preserving endpoint', async () => {
    const cloneRequest = vi.fn();
    const clonedTemplate = { ...template, id: 16, title: 'Базовая программа (копия)' };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/v1/programs/templates/mine')) {
        return new Response(JSON.stringify([template, clonedTemplate]), { status: 200 });
      }
      if (url.endsWith('/api/v1/programs/templates/15/clone')) {
        cloneRequest(init);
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

    expect(await screen.findByRole('status')).toHaveTextContent(
      'Создана копия «Базовая программа (копия)»',
    );
    expect(cloneRequest).toHaveBeenCalledWith(expect.objectContaining({ method: 'POST' }));
    expect(await screen.findByLabelText('Базовый шаблон')).toHaveValue('16');
  });
});
