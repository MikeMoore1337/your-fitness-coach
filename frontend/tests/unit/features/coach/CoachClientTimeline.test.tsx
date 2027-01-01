import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { CoachClientTimeline } from '../../../../src/features/coach/CoachClientTimeline';
import {
  PRODUCTION_CAPABILITIES,
  resetApiRuntime,
  setApiRuntime,
} from '../../../../src/shared/runtime/runtime';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetApiRuntime();
});
function mount(status: number) {
  setApiRuntime({ kind: 'production', capabilities: PRODUCTION_CAPABILITIES });
  const calls = { measurements: 0, workouts: 0, history: 0 };
  const report = {
    id: 17,
    user_id: 7,
    week_start: '2026-10-05',
    week_end: '2026-10-11',
    submitted_on: '2026-10-11',
    status: 'completed',
    reviewed: true,
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (path) => {
    if (String(path).includes('/measurements')) {
      calls.measurements++;
      return calls.measurements === 1
        ? Response.json({ detail: 'Ошибка' }, { status })
        : Response.json([{ id: 9, measured_on: '2026-10-12', weight_kg: 75 }]);
    }
    if (String(path).includes('/workouts')) {
      calls.workouts++;
      return Response.json([
        {
          id: 12,
          scheduled_date: '2026-10-11',
          title: 'Жим',
          status: 'completed',
          completed_sets: 2,
        },
      ]);
    }
    calls.history++;
    return Response.json({
      items: [
        report,
        report,
        { ...report, id: 16, status: 'skipped' },
        { ...report, id: 11, user_id: 8 },
      ],
    });
  });
  const open = vi.fn(),
    deny = vi.fn(),
    cache = new QueryClient();
  const view = (nutrition: boolean) => (
    <QueryClientProvider client={cache}>
      <CoachClientTimeline
        enabled
        clientId={7}
        nutrition={nutrition}
        onAccessDenied={deny}
        onOpenCheckIn={open}
        onOpenWorkout={vi.fn()}
        onOpenProgress={vi.fn()}
      />
    </QueryClientProvider>
  );
  const { rerender } = render(view(true));
  return { calls, deny, open, restrict: () => rerender(view(false)) };
}
it('retries only the failed source and never opens a skipped, duplicate or foreign report', async () => {
  const { calls, deny, open, restrict } = mount(503);
  await screen.findByText('Замеры временно недоступны.');
  expect(await screen.findByText('Тренировка завершена')).toBeVisible();
  expect(await screen.findByText('Недельный итог пропущен')).toBeVisible();
  expect(screen.getAllByRole('button', { name: 'Открыть итог' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Открыть итог' }));
  expect(open).toHaveBeenCalledWith(17);
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(await screen.findByText('Замер сохранён')).toBeVisible();
  expect(calls).toEqual({ measurements: 2, workouts: 1, history: 1 });
  expect(deny).not.toHaveBeenCalled();
  restrict();
  expect(screen.queryByText('Недельный итог отправлен')).toBeNull();
  expect(screen.getByText('Нет доступа к недельным итогам.')).toBeVisible();
  expect(screen.getByText('Тренировка завершена')).toBeVisible();
});
it.each([401, 403, 404])(
  'fails closed on %i and requests a fresh relationship check',
  async (status) => {
    const { deny } = mount(status);
    await waitFor(() => expect(deny).toHaveBeenCalled());
    expect(screen.queryByText('Тренировка завершена')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull();
  },
);
