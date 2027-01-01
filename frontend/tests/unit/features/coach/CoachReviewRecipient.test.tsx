import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { CoachReviewWorkspace } from '../../../../src/features/coach/CoachReviewWorkspace';
import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';
import { NavigationProvider } from '../../../../src/shared/navigation/router';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function report(
  client: number,
  week: number,
  review_response: string | null = null,
  reviewed_at: string | null = null,
) {
  return Response.json({
    client_id: client,
    state: 'available',
    current_check_in: { id: week, week_start: '2026-12-07', week_end: '2026-12-13' },
    selected_check_in_note: `Анкета ${client} / ${week}`,
    actions: { review_response, reviewed_at },
    training_actuals: {},
    measurements: {},
    nutrition: {},
    progression_facts: {},
  });
}
function mount() {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
  const page = (clientId: number, checkInId: number) => (
    <QueryClientProvider client={cache}>
      <NavigationProvider>
        <FeedbackProvider>
          <CoachReviewWorkspace clientId={clientId} checkInId={checkInId} />
        </FeedbackProvider>
      </NavigationProvider>
    </QueryClientProvider>
  );
  const view = render(page(1, 11));
  return (client: number, week: number) => view.rerender(page(client, week));
}
const draft = 'Зафиксируйте следующий шаг…';
const follow = 'Например, проверить следующую тренировку';
const submit = 'Отметить итог проверенным';
function deferredResponse() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function expectNoActions() {
  expect(screen.queryByPlaceholderText(draft)).toBeNull();
  expect(screen.queryByRole('button', { name: submit })).toBeNull();
}
it('hides the old report and all drafts, ignores a late client response and revalidates cached weeks', async () => {
  const delayed = deferredResponse();
  const cached = deferredResponse();
  const requests = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(report(1, 11))
    .mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce(report(1, 12))
    .mockReturnValueOnce(cached.promise);
  const open = mount();
  fireEvent.change(await screen.findByPlaceholderText(draft), {
    target: { value: 'Личный черновик' },
  });
  fireEvent.change(screen.getByPlaceholderText(follow), {
    target: { value: 'Срок первой недели' },
  });
  open(2, 21);
  expectNoActions();
  expect(screen.queryByText('Анкета 1 / 11')).toBeNull();
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  open(1, 12);
  await screen.findByText('Анкета 1 / 12');
  await act(async () => delayed.resolve(report(2, 21)));
  expect(screen.queryByText('Анкета 2 / 21')).toBeNull();
  expect(screen.getByPlaceholderText(draft)).toHaveValue('');
  expect(screen.getByPlaceholderText(follow)).toHaveValue('');
  open(1, 11);
  expectNoActions();
  expect(screen.queryByText('Анкета 1 / 11')).toBeNull();
  await act(async () => cached.resolve(new Response('{}', { status: 404 })));
  await screen.findByRole('link', { name: 'К событиям' });
  expectNoActions();
});
it('does not post after leaving while the pre-save request is pending', async () => {
  const delayed = deferredResponse();
  const requests = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(report(1, 11))
    .mockReturnValueOnce(delayed.promise)
    .mockResolvedValueOnce(report(2, 21));
  const open = mount();
  fireEvent.change(await screen.findByPlaceholderText(draft), {
    target: { value: 'Только первому' },
  });
  fireEvent.click(screen.getByRole('button', { name: submit }));
  await waitFor(() => expect(requests).toHaveBeenCalledTimes(2));
  open(2, 21);
  await screen.findByText('Анкета 2 / 21');
  await act(async () => delayed.resolve(report(1, 11)));
  expect(requests.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0);
  expect(screen.getByPlaceholderText(draft)).toHaveValue('');
});
it.each([
  [1, 12],
  [2, 11],
])('rejects a response with the wrong client or report (%i, %i)', async (client, week) => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(report(client, week));
  mount();
  await screen.findByRole('link', { name: 'К событиям' });
  expectNoActions();
});

it('loads the private note and discards a draft without sending a deletion', async () => {
  const saved = () => report(1, 11, 'Проверить технику', '2026-12-30T12:00:00');
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => saved());
  mount();
  const field = await screen.findByPlaceholderText(draft);
  expect(field).toHaveValue('Проверить технику');
  fireEvent.change(field, { target: { value: 'Не сохранять' } });
  fireEvent.click(screen.getByText('Отклонить черновик'));
  expect(field).toHaveValue('Проверить технику');
  fireEvent.click(screen.getByRole('button', { name: submit }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
  const post = fetch.mock.calls.find(([, init]) => init?.method === 'POST');
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({ client_id: 1 });
});
it.each(['', 'Моя правка'])(
  'keeps the original version for a stale draft "%s" after refetch',
  async (text) => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(report(1, 11, 'Сохранено', '2026-12-30T12:00:00'))
      .mockResolvedValueOnce(report(1, 11, 'Другая вкладка', '2026-12-30T12:00:01'))
      .mockResolvedValueOnce(Response.json({ detail: 'Заметка изменилась' }, { status: 409 }))
      .mockImplementation(async () => report(1, 11, 'Другая вкладка', '2026-12-30T12:00:01'));
    mount();
    const field = await screen.findByPlaceholderText(draft);
    fireEvent.change(field, { target: { value: text } });
    fireEvent.click(screen.getByRole('button', { name: submit }));
    await waitFor(() =>
      expect(fetch.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true),
    );
    expect(JSON.parse(String(fetch.mock.calls[2]?.[1]?.body))).toEqual({
      client_id: 1,
      response: text || null,
      expected_reviewed_at: '2026-12-30T12:00:00',
    });
    await screen.findByText(/Заметка изменилась/, { exact: false });
    expect(field).toHaveValue(text);
    fireEvent.click(screen.getByText('Отклонить черновик'));
    expect(field).toHaveValue('Другая вкладка');
  },
);

it.each([
  ['Проверить технику', '', 'due'],
  ['', '2030-01-10T12:00', 'title'],
  ['   ', '2030-01-10T12:00', 'title'],
])(
  'focuses the missing follow-up field and requires an explicit skip (%s, %s)',
  async (text, date, missing) => {
    const requests = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => report(1, 11, 'Личная заметка'));
    mount();
    const title = await screen.findByPlaceholderText(follow);
    const due = screen.getByLabelText(/Срок · /);
    fireEvent.change(title, { target: { value: text } });
    fireEvent.change(due, { target: { value: date } });
    fireEvent.click(screen.getByRole('button', { name: submit }));
    const field = missing === 'title' ? title : due;
    expect(field.closest('details')).toHaveAttribute('open');
    expect(field).toHaveFocus();
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(screen.getByRole('alert').textContent!);
    expect(title).toHaveValue(text);
    expect(due).toHaveValue(date);
    expect(requests).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Проверка недельного итога сохранена')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Продолжить без задачи' }));
    await screen.findByText('Проверка недельного итога сохранена');
    const posts = requests.mock.calls.filter(([, init]) => init?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(String(posts[0]?.[1]?.body))).toEqual({ client_id: 1 });
    expect(screen.getByPlaceholderText(draft)).toHaveValue('Личная заметка');
    expect(title).toHaveValue('');
    expect(due).toHaveValue('');
  },
);

it('preserves both drafts on invalid local time, then confirms one linked task', async () => {
  const posts: unknown[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_, init) => {
    if (init?.method !== 'POST') return report(1, 11);
    posts.push(JSON.parse(String(init.body)));
    return posts.length === 1
      ? Response.json({ detail: 'Проверьте время' }, { status: 422 })
      : Response.json({
          client_id: 1,
          check_in_id: 11,
          follow_up: { id: 42, client_id: 1, source_id: 11, source_kind: 'weekly_check_in' },
        });
  });
  mount();
  const title = await screen.findByPlaceholderText(follow);
  const due = screen.getByLabelText(/Срок · /);
  fireEvent.change(screen.getByPlaceholderText(draft), { target: { value: 'Личное' } });
  fireEvent.change(title, { target: { value: '  Проверить  ' } });
  fireEvent.change(due, { target: { value: '2030-01-10T12:00' } });
  const save = screen.getByRole('button', { name: submit });
  fireEvent.click(save);
  await waitFor(() => expect(due).toHaveFocus());
  expect(screen.getByPlaceholderText(draft)).toHaveValue('Личное');
  expect(title).toHaveValue('  Проверить  ');
  expect(due).toHaveValue('2030-01-10T12:00');
  fireEvent.change(due, { target: { value: '2030-01-11T13:00' } });
  fireEvent.click(save);
  fireEvent.click(save);
  await waitFor(() => expect(title).toHaveValue(''));
  expect(due).toHaveValue('');
  expect(posts).toHaveLength(2);
  expect(posts[1]).toEqual({
    client_id: 1,
    response: 'Личное',
    expected_reviewed_at: null,
    follow_up_title: 'Проверить',
    follow_up_due_at: '2030-01-11T13:00',
    follow_up_timezone: 'Europe/Moscow',
  });
});

it('shows only the selected snapshot, including zeros, partial dates and unknown legacy counts', async () => {
  const saved = await report(1, 11).json();
  const partial = {
    ...saved.current_check_in,
    period_start: '2026-12-07',
    period_end: '2026-12-09',
  };
  const full = {
    ...saved,
    training_actuals: {
      completed_workouts: 1,
      planned_workouts: 1,
      performed_sets: 2,
      planned_sets: 21,
      warmup_sets: 1,
      additional_sets: 1,
    },
    nutrition: {
      eligible_days: 7,
      sample_days: { calories: 4, protein_g: 2, fat_g: 3, carbs_g: 0 },
    },
  };
  vi.spyOn(globalThis, 'fetch')
    .mockResolvedValueOnce(Response.json(full))
    .mockResolvedValueOnce(
      Response.json({
        ...saved,
        current_check_in: { ...partial, id: 12 },
        training_actuals: { completed_workouts: 1 },
      }),
    );
  const open = mount();
  const facts = await screen.findByTestId('weekly-report-facts');
  for (const value of [
    '1/1',
    '2/21',
    '4/7',
    '2/7',
    '3/7',
    '0/7',
    'разминочных — 1',
    'дополнительных — 1',
  ]) {
    expect(facts).toHaveTextContent(value);
  }
  open(1, 12);
  await screen.findByText(/Данные за период/);
  expect(screen.getByTestId('weekly-report-facts')).toHaveTextContent('1/—');
  expect(screen.getByTestId('weekly-report-facts')).toHaveTextContent('ПодходыНет данных');
  expect(screen.queryByRole('group', { name: 'Дни с записями о питании' })).toBeNull();
  expect(screen.queryByText('2/21')).toBeNull();
});
