import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { CoachCheckInReviews } from '../../../../src/features/coach/CoachCheckInReviews';
import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';
import { NavigationProvider } from '../../../../src/shared/navigation/router';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it.each([true, false])(
  'requires explicit publication before drafting (publish=%s)',
  async (publish) => {
    const item = {
      id: 1,
      check_in_id: 1,
      relationship_id: 42,
      client_name: 'Ирина',
      client_id: 2,
      week_start: '2026-12-14',
      submitted_on: '2026-12-20',
      summary: {},
    };
    const request = vi.spyOn(globalThis, 'fetch');
    for (const data of [{ items: [item], total: 1 }, item, { items: [], total: 0 }])
      request.mockResolvedValueOnce(new Response(JSON.stringify(data), { status: 200 }));
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <NavigationProvider>
          <FeedbackProvider>
            <CoachCheckInReviews />
          </FeedbackProvider>
        </NavigationProvider>
      </QueryClientProvider>,
    );
    const box = await screen.findByRole('checkbox', { name: /Отправить ответ/ });
    if (publish) fireEvent.click(box);
    fireEvent.change(screen.getByLabelText('Ответ тренера'), { target: { value: 'Проверено' } });
    expect(box).toBeDisabled();
    fireEvent.click(
      screen.getByRole('button', {
        name: publish ? 'Отправить и отметить проверенным' : 'Отметить проверенным',
      }),
    );
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toEqual(
      publish
        ? { client_id: 2, response: 'Проверено', publish_to_relationship_id: 42 }
        : { client_id: 2, response: 'Проверено' },
    );
  },
);
