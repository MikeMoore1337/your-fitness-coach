import { NavigationProvider } from '../../../../src/shared/navigation/router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CoachInvites } from '../../../../src/features/profile/CoachInvites';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/shared/api/client', () => ({ api: apiMock }));
vi.mock('../../../../src/app/AuthProvider', () => ({
  useAuth: () => ({ user: { trainer: { id: 1, full_name: 'Тренер' } }, reloadUser: vi.fn() }),
}));
vi.mock('../../../../src/shared/ui/FeedbackProvider', () => ({
  useFeedback: () => ({ toast: vi.fn(), confirm: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  apiMock.mockReset();
});

it('отзывает доступ только после успешного ответа сервера', async () => {
  apiMock.mockImplementation((path: string, options?: { method?: string }) => {
    if (path === '/api/v1/check-ins/trainer-feedback')
      return Promise.resolve([
        {
          id: 1,
          relationship_id: 1,
          response: 'Ответ за неделю',
          created_at: '2026-12-19T13:00:00Z',
        },
      ]);
    if (path === '/api/v1/me/trainer/meetings')
      return Promise.resolve([
        {
          id: 2,
          starts_at: '2026-12-22T13:00:00Z',
          duration_minutes: 60,
          format: 'online',
          status: 'scheduled',
        },
      ]);
    if (path !== '/api/v1/me/trainer/nutrition-access') throw new Error(path);
    return Promise.resolve({ relationship_id: 1, nutrition_access: options?.method !== 'PUT' });
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <NavigationProvider>
        <CoachInvites />
      </NavigationProvider>
    </QueryClientProvider>,
  );
  const control = await screen.findByRole('checkbox', {
    name: 'Разрешить тренеру доступ к питанию',
  });
  await waitFor(() => expect(control).toBeChecked());
  expect(await screen.findByText(/Онлайн · 60 мин · Запланирована/)).toBeVisible();
  fireEvent.click(await screen.findByText('Предыдущие ответы'));
  expect(await screen.findByText('Ответ за неделю')).toBeVisible();
  fireEvent.click(control);
  await waitFor(() => expect(control).not.toBeChecked());
  expect(screen.queryByText('Ответ за неделю')).not.toBeInTheDocument();
  expect(screen.getByText(/Онлайн · 60 мин · Запланирована/)).toBeVisible();
  expect(apiMock).toHaveBeenCalledWith('/api/v1/me/trainer/nutrition-access', {
    method: 'PUT',
    body: { nutrition_access: false, relationship_id: 1 },
  });
});
