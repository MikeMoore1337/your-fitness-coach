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
function report(client: number, week: number) {
  return Response.json({
    client_id: client,
    state: 'available',
    current_check_in: { id: week, week_start: '2026-12-07', week_end: '2026-12-13' },
    selected_check_in_note: `Анкета ${client} / ${week}`,
    actions: {},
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
