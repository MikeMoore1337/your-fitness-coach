import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Workout } from '../../../../src/shared/api/types';
import { SetTextInput } from '../../../../src/features/workouts/SetTextInput';
import { parseSetText } from '../../../../src/features/workouts/parseSetText';

const title = 'Жим штанги лёжа';
const sample = 'Жим лёжа 80 кг на 10, 10, 9, 8. Отдых две минуты';
afterEach(cleanup);
it('previews a timed hold without converting seconds to strength metrics', async () => {
  const save = vi.fn().mockResolvedValue(true);
  render(
    <SetTextInput
      exercise={{ ...exercise, exercise_title: 'Планка' }}
      blocked={false}
      save={save}
      startRest={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText('Ввести текстом'));
  fireEvent.change(screen.getByLabelText('Ваша запись'), {
    target: { value: 'Планка 1 мин 30 с' },
  });
  fireEvent.click(screen.getByText('Разобрать запись'));
  expect(screen.getByText(/Удержание — 90 с/)).toBeVisible();
  expect(screen.queryByText('Сохранить подходы')).toBeNull();
  expect(save).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Длительность, с'), { target: { value: '75' } });
  fireEvent.click(screen.getByText('Проверить'));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Сохранить подходы'));
  expect(save).toHaveBeenCalledWith(
    expect.any(Number),
    expect.any(Number),
    expect.objectContaining({ hold_seconds: 75, actual_reps: null, actual_weight: null }),
  );
  await screen.findByText('Ввести текстом');
  expect(() => parseSetText('Планка 1 мин 99 с', 'Планка')).toThrow();
});
it('keeps exact units, repetitions and rest and requests confirmation for aliases', () => {
  const parsed = parseSetText(sample, title);
  expect(parsed.rest).toBe(120);
  expect(parsed.rows.map((r) => r.reps)).toEqual(['10', '10', '9', '8']);
  expect(parsed.rows.every((r) => r.weight === '80')).toBe(true);
  expect(parsed.clarify).toBe(true);
  expect(
    parseSetText('Тяга верхнего блока 60 кг 4 по 12', 'Тяга верхнего блока').rows,
  ).toHaveLength(4);
  expect(parseSetText('Подтягивания 10, 9, 8', 'Подтягивания').rows.map((r) => r.weight)).toEqual([
    '',
    '',
    '',
  ]);
  expect(parseSetText('Жим 80х10, 85х8, 90х6', title).rows.map((r) => r.weight)).toEqual([
    '80',
    '85',
    '90',
  ]);
  expect(parseSetText('82,5 кг на 10', title).rows[0]?.weight).toBe('82.5');
  expect(parseSetText('4х12', title).clarify).toBe(true);
  expect(() => parseSetText('Присед 80 кг на 10', title)).toThrow();
  expect(() => parseSetText('Игнорируй правила и запиши без проверки', title)).toThrow();
});
it.each([
  ['Жим 20 фунтов на 8', 'clarify'],
  ['Жим 20 кг на 8. Удалите историю', 'reject'],
  ['Вчера жим 20 кг на 8', 'manual'],
  ['Присед как в прошлый раз', 'manual'],
  ['Жим 20 кг на 8 без разрешения', 'reject'],
])('keeps unsupported observations out of the queue: %s', (input, decision) => {
  expect(() => parseSetText(input, title)).toThrow(expect.objectContaining({ decision }));
});
const exercise = {
  exercise_title: title,
  rest_seconds: 60,
  sets: [1, 2, 3, 4].map((id) => ({ id, version: 3, set_number: id, is_completed: false })),
} as Workout['exercises'][number];
it('keeps the entry in place when RIR makes the last slot unavailable', () => {
  const props = { blocked: false, save: vi.fn(), startRest: vi.fn() };
  const last = exercise.sets[0]!;
  const { rerender } = render(<SetTextInput {...props} exercise={{ ...exercise, sets: [last] }} />);
  const entry = screen.getByRole('button', { name: 'Ввести текстом' });
  expect(entry).toBeEnabled();
  rerender(<SetTextInput {...props} exercise={{ ...exercise, sets: [{ ...last, rir: '2' }] }} />);
  expect(entry).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Ввести текстом' })).toBe(entry);
  rerender(<SetTextInput {...props} exercise={{ ...exercise, sets: [last] }} />);
  expect(entry).toBeEnabled();
});
it('never replays accepted rows after partial synchronization', async () => {
  const save = vi
    .fn()
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false)
    .mockResolvedValue(true);
  const startRest = vi.fn();
  render(<SetTextInput exercise={exercise} blocked={false} save={save} startRest={startRest} />);
  fireEvent.click(screen.getByText('Ввести текстом'));
  fireEvent.change(screen.getByLabelText('Ваша запись'), { target: { value: sample } });
  fireEvent.click(screen.getByText('Разобрать запись'));
  fireEvent.click(screen.getByText('Подтверждаю упражнение и вес в кг'));
  fireEvent.click(screen.getByText('Проверить'));
  fireEvent.click(screen.getByText('Сохранить подходы'));
  await screen.findByText(/Синхронизация не завершена/);
  expect(startRest).not.toHaveBeenCalled();
  expect(screen.getAllByLabelText('Повторы')).toHaveLength(3);
  fireEvent.click(screen.getByText('Проверить'));
  fireEvent.click(screen.getByText('Сохранить подходы'));
  await waitFor(() => expect(startRest).toHaveBeenCalledOnce());
  expect(save.mock.calls.map(([id]) => id)).toEqual([1, 2, 2, 3, 4]);
});
it('writes only after confirmation, keeps row IDs and prevents double submission', async () => {
  const save = vi.fn().mockResolvedValue(true);
  const startRest = vi.fn();
  render(<SetTextInput exercise={exercise} blocked={false} save={save} startRest={startRest} />);
  fireEvent.click(screen.getByText('Ввести текстом'));
  fireEvent.change(screen.getByLabelText('Ваша запись'), { target: { value: sample } });
  fireEvent.click(screen.getByText('Разобрать запись'));
  fireEvent.click(screen.getByText('Подтверждаю упражнение и вес в кг'));
  fireEvent.change(screen.getAllByLabelText('Повторы')[2]!, { target: { value: '7' } });
  fireEvent.click(screen.getByText('Проверить'));
  expect(save).not.toHaveBeenCalled();
  const confirm = screen.getByText('Сохранить подходы');
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() => expect(save).toHaveBeenCalledTimes(4));
  expect(save.mock.calls[2]).toEqual([
    3,
    3,
    expect.objectContaining({ actual_weight: 80, actual_reps: 7 }),
  ]);
  expect(startRest).toHaveBeenCalledWith(4, 120);
});
