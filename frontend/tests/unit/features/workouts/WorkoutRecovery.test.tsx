import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkoutRecovery } from '../../../../src/features/workouts/WorkoutRecovery';
import type { WorkoutRecoveryPreview, WorkoutScheduleItem } from '../../../../src/shared/api/types';
import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';

const workout: WorkoutScheduleItem = {
  id: 42,
  scheduled_date: '2030-01-10',
  scheduled_time: '18:30:00',
  title: 'Тренировка A',
  status: 'planned',
  day_number: 1,
  week_number: 1,
};

const preview: WorkoutRecoveryPreview = {
  status: 'preview',
  workout,
  action: 'move',
  ruleset_version: 'schedule-recovery-v2',
  changes: [
    {
      kind: 'moved',
      from_scheduled_date: '2030-01-10',
      from_scheduled_time: '18:30:00',
      to_scheduled_date: '2030-01-12',
      to_scheduled_time: '19:15:00',
    },
  ],
  remaining_workouts: [],
  warnings: [],
  message: 'Перенесём только эту тренировку.',
  preview_token: 'a'.repeat(64),
};

function renderRecovery() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <WorkoutRecovery workout={workout} />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

describe('WorkoutRecovery', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('refuses a preview for a different workout even if it has a token', async () => {
    const fetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () =>
        Response.json({ ...preview, workout: { ...workout, id: 43 } }),
      );
    const user = userEvent.setup();
    renderRecovery();
    await user.click(screen.getByRole('button', { name: 'Изменить план' }));
    await user.click(screen.getByRole('button', { name: 'Показать изменения' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Проверьте тренировку');
    expect(screen.queryByRole('button', { name: 'Подтвердить' })).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('requires preview before applying a schedule change', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = String(input);
      if (path.endsWith('/recovery/preview')) {
        return new Response(JSON.stringify(preview), { status: 200 });
      }
      if (path.endsWith('/recovery/apply')) {
        return new Response(
          JSON.stringify({
            applied_at: '2030-01-10T12:00:00',
            workout: { ...workout, scheduled_date: '2030-01-12', scheduled_time: '19:15:00' },
            remaining_workouts: [],
            next_workout: null,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ detail: 'Unexpected request' }), { status: 500 });
    });
    const user = userEvent.setup();
    renderRecovery();

    await user.click(screen.getByRole('button', { name: 'Изменить план' }));
    await user.click(screen.getByLabelText('Новая дата'));
    await user.clear(screen.getByLabelText('Новая дата'));
    await user.type(screen.getByLabelText('Новая дата'), '2030-01-12');
    await user.click(screen.getByRole('button', { name: 'Показать изменения' }));

    expect(await screen.findByRole('heading', { name: 'Что изменится' })).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).endsWith('/recovery/apply')),
    ).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Подтвердить' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/recovery/apply'),
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"preview_token"'),
        }),
      ),
    );
  });

  it('previews both eligible workouts and requires a fresh confirmation after a conflict', async () => {
    const other: WorkoutScheduleItem = {
      ...workout,
      id: 43,
      title: 'Тренировка B',
      scheduled_date: '2030-01-12',
      scheduled_time: '10:00:00',
    };
    const after = [
      { ...workout, scheduled_date: other.scheduled_date, scheduled_time: other.scheduled_time },
      { ...other, scheduled_date: workout.scheduled_date, scheduled_time: workout.scheduled_time },
    ];
    let attempts = 0;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = String(input);
      if (path.endsWith('/swap/candidates')) {
        return new Response(JSON.stringify([other]));
      }
      if (path.endsWith('/swap/preview')) {
        return new Response(
          JSON.stringify({
            ruleset_version: 'schedule-swap-v1',
            before: [workout, other],
            after,
            warnings: ['Проверьте доступность оборудования на обе даты.'],
            preview_token: attempts ? 'b'.repeat(64) : 'a'.repeat(64),
          }),
        );
      }
      if (path.endsWith('/swap/apply')) {
        attempts += 1;
        if (attempts === 1)
          return new Response(JSON.stringify({ detail: 'Расписание изменилось' }), { status: 409 });
        return new Response(JSON.stringify({ workouts: after, revision_number: 4 }));
      }
      return new Response(JSON.stringify({ detail: 'Unexpected request' }), { status: 500 });
    });
    const user = userEvent.setup();
    renderRecovery();
    await user.click(screen.getByRole('button', { name: 'Изменить план' }));
    await user.selectOptions(screen.getByLabelText('Что сделать с этой тренировкой'), 'swap');
    await user.selectOptions(await screen.findByLabelText('С какой тренировкой обменять'), '43');
    await user.click(screen.getByRole('button', { name: 'Предпросмотр обмена' }));
    expect(await screen.findByRole('heading', { name: 'До и после' })).toBeVisible();
    expect(screen.getByRole('heading', { name: 'До и после' })).toHaveFocus();
    expect(screen.getAllByText('Было')).toHaveLength(2);
    expect(screen.getAllByText('Будет')).toHaveLength(2);
    expect(screen.getByText('Проверьте доступность оборудования на обе даты.')).toBeVisible();
    expect(attempts).toBe(0);
    await user.click(screen.getByRole('button', { name: 'Подтвердить обмен' }));
    expect(await screen.findByText(/Сформируйте новый предпросмотр/)).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Подтвердить обмен' })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Предпросмотр обмена' })).toBeEnabled(),
    );
    await user.click(screen.getByRole('button', { name: 'Предпросмотр обмена' }));
    await user.click(await screen.findByRole('button', { name: 'Подтвердить обмен' }));
    expect(await screen.findByText('Обмен выполнен. Расписание обновлено')).toBeVisible();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/swap/apply'),
      expect.objectContaining({
        body: JSON.stringify({ other_workout_id: 43, preview_token: 'b'.repeat(64) }),
      }),
    );
    expect(attempts).toBe(2);
  });
});
