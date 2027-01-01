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
      week_end: '2026-12-20',
      submitted_on: '2026-12-20',
      summary: {},
    };
    const request = vi.spyOn(globalThis, 'fetch');
    for (const data of [
      { items: [item], total: 1 },
      { ...item, shared_feedback: { id: 5, response: 'Проверено' } },
      { items: [], total: 0 },
    ])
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
    fireEvent.click(await screen.findByRole('button', { name: 'Заметка только мне' }));
    fireEvent.change(screen.getByLabelText('Эту запись видите только вы'), {
      target: { value: 'Личное' },
    });
    if (publish) {
      fireEvent.click(screen.getByRole('button', { name: 'Ответить клиенту' }));
      expect(screen.getByLabelText('Клиент получит этот ответ')).toHaveValue('');
      fireEvent.change(screen.getByLabelText('Клиент получит этот ответ'), {
        target: { value: 'Проверено' },
      });
      fireEvent.click(screen.getByText('Добавить задание'));
      fireEvent.click(screen.getByText('Проверить ответ'));
      expect(screen.getByRole('alert')).toHaveTextContent('Укажите задание и срок вместе');
      fireEvent.click(screen.getByText('Убрать задание'));
      fireEvent.click(screen.getByText('Проверить ответ'));
      expect(screen.queryByDisplayValue('Личное')).toBeNull();
      expect(screen.getByText(/Клиент №2/)).toBeVisible();
      expect(request).toHaveBeenCalledTimes(1);
      const send = screen.getByRole('button', { name: 'Отправить клиенту' });
      fireEvent.click(send);
      fireEvent.click(send);
    } else fireEvent.click(screen.getByText('Сохранить заметку'));
    await waitFor(() => expect(request).toHaveBeenCalledTimes(3));
    expect(JSON.parse(String(request.mock.calls[1]?.[1]?.body))).toEqual(
      publish
        ? {
            client_id: 2,
            response: 'Проверено',
            publish_to_relationship_id: 42,
            expected_relationship_id: 42,
            expected_reviewed_at: null,
          }
        : {
            client_id: 2,
            response: 'Личное',
            expected_relationship_id: 42,
            expected_reviewed_at: null,
            save_note_only: true,
          },
    );
  },
);
