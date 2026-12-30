import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ApiSchemas } from '../../../../src/shared/api/types';
import { WeeklyWork } from '../../../../src/features/workouts/WeeklyWork';

afterEach(cleanup);

const counts = {
  planned_sets: 21,
  performed_sets: 2,
  repetitions: 15,
  partial_repetitions: false,
  warmup_sets: 0,
  additional_sets: 0,
  unfinished_sets: 19,
};
const weekly: ApiSchemas['WeeklyWork'] = {
  ...counts,
  start: '2026-08-17',
  end: '2026-08-19',
  planned_workouts: 1,
  completed_workouts: 1,
  sessions: [
    {
      ...counts,
      workout_id: 501,
      day: '2026-08-19',
      title: 'Ноги и корпус',
      status: 'completed',
      sets: [8, 7].map((reps) => ({ weight_kg: 12.5, reps, warmup: false })),
    },
  ],
};
it('keeps the session count separate and opens only the selected session', () => {
  const { rerender } = render(<WeeklyWork work={weekly} />);
  expect(screen.getByText('1 из 1')).toBeVisible();
  expect(screen.getByText('2 из 21')).toBeVisible();
  expect(screen.getByText('15')).toBeVisible();
  expect(screen.getByText(/В 19 подходах/)).toBeVisible();
  const link = screen.getByRole('button', { name: /Ноги и корпус/ });
  link.focus();
  fireEvent.click(link);
  expect(screen.getByRole('dialog', { name: 'Ноги и корпус' })).toHaveTextContent('12,5 кг × 8');
  expect(screen.getByRole('dialog')).toHaveTextContent('12,5 кг × 7');
  fireEvent.click(screen.getByRole('button', { name: 'К итогу недели' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  const open = vi.fn();
  rerender(<WeeklyWork work={weekly} onOpen={open} />);
  fireEvent.click(link);
  expect(open).toHaveBeenCalledWith(501);
  expect(screen.queryByRole('dialog')).toBeNull();
});
it('does not imply a plan for historical data or credit extra sets to the plan', () => {
  const historical = {
    ...weekly,
    planned_workouts: null,
    planned_sets: null,
    unfinished_sets: 0,
    sessions: weekly.sessions.map((session) => ({
      ...session,
      planned_sets: null,
      unfinished_sets: 0,
    })),
  };
  const { rerender } = render(<WeeklyWork work={historical} />);
  expect(screen.queryByText(/из \d/)).toBeNull();
  expect(screen.queryByText(/досрочно/)).toBeNull();
  expect(screen.getByText('2')).toBeVisible();
  rerender(
    <WeeklyWork work={{ ...weekly, performed_sets: 5, additional_sets: 3, warmup_sets: 3 }} />,
  );
  expect(screen.getByText(/По плану выполнено 2 из 21/)).toHaveTextContent('Дополнительно — 3.');
  expect(screen.getByText('5')).toBeVisible();
  expect(screen.queryByText('5 из 21')).toBeNull();
});
