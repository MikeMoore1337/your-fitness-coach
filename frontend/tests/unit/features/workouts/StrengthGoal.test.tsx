import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PersonalGoals } from '../../../../src/features/workouts/PersonalGoals';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('requires confirmation, clears stale sources, preserves a manual value on validation and never sends edit metadata', async () => {
  const writes: unknown[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      if (init.method === 'POST') {
        writes.push(JSON.parse(String(init.body)));
        return Response.json({ detail: 'Проверьте цель' }, { status: 422 });
      }
      if (url.includes('strength-baseline'))
        return Response.json(
          url.includes('condition_value=8')
            ? {
                day: '2025-12-30',
                value: '60',
                set_id: 41,
                set_number: 2,
                workout_title: 'Силовая',
              }
            : null,
        );
      if (url.endsWith('/exercises')) return Response.json([{ id: 9, title: 'Жим лёжа' }]);
      return Response.json([]);
    }),
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PersonalGoals
        page={9}
        today="2026-01-03"
        editing={null}
        go={vi.fn()}
        selected=""
        select={vi.fn()}
        onEdit={vi.fn()}
        onChange={vi.fn()}
      />
    </QueryClientProvider>,
  );
  const fill = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fill('Показатель', 'working_kg');
  await screen.findByText('Жим лёжа');
  fill('Упражнение', '9');
  fill('Число повторений', '8');
  const use = await screen.findByText(/Взять из истории/);
  const input = screen.getByLabelText('Начало, кг');
  expect(input).toHaveValue(null);
  fireEvent.click(use);
  expect(input).toHaveValue(60);
  const submit = () => fireEvent.submit(screen.getByText('Сохранить цель').closest('form')!);
  submit();
  await screen.findByRole('alert');
  expect(writes[0]).toMatchObject({ baseline_set_id: 41, baseline: '60' });
  expect(writes[0]).not.toHaveProperty('version');
  expect(writes[0]).not.toHaveProperty('goal_id');
  fill('Число повторений', '7');
  expect(input).toHaveValue(null);
  await screen.findByText(/Введите значение вручную/);
  fill('Начало, кг', '55');
  submit();
  await screen.findByRole('alert');
  expect(writes[1]).not.toHaveProperty('baseline_set_id');
  expect(input).toHaveValue(55);
});
