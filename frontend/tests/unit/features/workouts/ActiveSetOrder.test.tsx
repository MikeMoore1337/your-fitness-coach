import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, screen, fireEvent, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Workout } from '../../../../src/shared/api/types';
import { TodayWorkout } from '../../../../src/features/workouts/TodayWorkout';
import { ActiveWorkoutSyncProvider } from '../../../../src/features/workouts/ActiveWorkoutSync';
import { queueContextId } from '../../../../src/features/workouts/activeWorkoutQueue';

const mocks = vi.hoisted(() => ({
  enqueue: vi.fn().mockResolvedValue(true),
  api: vi.fn(),
  acceptedVersions: {} as Record<string, { origin_id: string; version: number }>,
}));

vi.mock('../../../../src/app/AuthProvider', () => ({ useAuth: () => ({ user: { id: 1 } }) }));
vi.mock('../../../../src/shared/api/client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  api: mocks.api,
}));
vi.mock('../../../../src/shared/ui/FeedbackProvider', () => ({
  useFeedback: () => ({ toast: vi.fn(), confirm: vi.fn().mockResolvedValue(true) }),
}));
vi.mock('../../../../src/features/workouts/useScreenWakeLock', () => ({
  useScreenWakeLock: vi.fn(),
}));
vi.mock('../../../../src/features/workouts/useActiveWorkoutQueue', () => ({
  useActiveWorkoutQueue: () => ({
    pendingBySet: new Map(),
    acceptedVersions: mocks.acceptedVersions,
    pendingCount: 0,
    durable: true,
    syncState: 'synced',
    enqueue: mocks.enqueue,
    clear: vi.fn(),
    flushNow: vi.fn().mockResolvedValue(true),
    retry: vi.fn(),
  }),
}));
vi.mock('../../../../src/features/ai/AiCoachContextualEntry', () => ({
  AiCoachContextualEntry: () => null,
}));
vi.mock('../../../../src/features/workouts/WorkoutAdaptation', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  WorkoutAdaptation: () => null,
}));
vi.mock('../../../../src/features/workouts/ExerciseSetupMemory', () => ({
  ExerciseSetupMemory: () => null,
}));

function renderWorkout(
  withPrevious: boolean,
  hasPast = true,
  previousValues: { actual_reps: number | null; actual_weight: number | null } = {
    actual_reps: 8,
    actual_weight: 40,
  },
  mode: 'bilateral' | 'per_side' | 'alternating' = 'bilateral',
  metric: 'strength' | 'cardio' = 'strength',
) {
  const previous = {
    id: 201,
    set_number: 1,
    ...(metric === 'cardio'
      ? { actual_reps: null, actual_weight: null, duration_minutes: 22, distance_km: 3 }
      : previousValues),
    is_completed: true,
    version: 1,
  };
  const current = {
    id: 202,
    execution_mode: mode,
    set_number: 2,
    actual_reps: null,
    actual_weight: null,
    rir: null,
    is_completed: false,
    version: 1,
  };
  const workout: Workout = {
    id: 42,
    scheduled_date: '2030-01-10',
    title: 'Тренировка A',
    status: 'in_progress',
    day_number: 1,
    week_number: 1,
    exercises: [
      {
        id: 101,
        exercise_id: 11,
        exercise_title: 'Жим штанги лёжа',
        metric_type: metric,
        sort_order: 1,
        prescribed_sets: 2,
        prescribed_reps: '8-10',
        rest_seconds: 90,
        source_template_exercise_id: 71,
        has_guide: false,
        progression_guidance: null,
        sets: withPrevious ? [previous, current] : [current],
      },
    ],
  };
  mocks.api.mockImplementation(async (path: string) => {
    if (path === '/api/v1/workouts/42/set-history') {
      return {
        workout_id: 42,
        user_program_id: 4,
        program_revision_number: 2,
        sets: workout.exercises[0]!.sets.map((set) => ({
          set_id: set.id,
          set_number: set.set_number,
          set_version: set.version,
          workout_exercise_id: 101,
          exercise_id: 11,
          source_template_exercise_id: 71,
          history_status: hasPast ? 'matched' : 'no_matching_set',
          previous_workout: hasPast
            ? {
                set_id: set.id + 100,
                set_number: set.set_number,
                set_version: 1,
                workout_id: 41,
                workout_exercise_id: 100,
                completed_at: '2030-01-03T12:00:00',
                performed_on: '2030-01-03',
                actual_weight: 55,
                actual_reps: 5,
              }
            : null,
        })),
      };
    }
    throw new Error(`Unexpected request: ${path}`);
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  client.setQueryData(['workout', 'today'], workout);
  client.setQueryData(['workout', 'exercise-history', 11], { recent_sessions: [] });
  const view = (visible: boolean, userId = 1) => (
    <QueryClientProvider client={client}>
      <ActiveWorkoutSyncProvider enabled userId={userId}>
        {visible && <TodayWorkout />}
      </ActiveWorkoutSyncProvider>
    </QueryClientProvider>
  );
  const { container, rerender } = render(view(true));
  const row = container.querySelector<HTMLElement>('[data-workout-set-id="202"]');
  if (!row) throw new Error('Current set is missing');
  return {
    row,
    controls: within(row),
    container,
    client,
    workout,
    show: (visible: boolean, userId?: number) => rerender(view(visible, userId)),
  };
}

async function openHistory(controls: ReturnType<typeof within>) {
  await userEvent.click(controls.getByRole('button', { name: 'История подхода' }));
  return within(screen.getByRole('dialog', { name: 'История' }));
}
const editDialog = () => within(screen.getByRole('dialog', { name: 'Изменить подход 1' }));

function expectDomOrder(elements: HTMLElement[]) {
  for (let index = 0; index < elements.length - 1; index += 1) {
    expect(elements[index]!.compareDocumentPosition(elements[index + 1]!)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  }
}

beforeEach(() => {
  mocks.enqueue.mockClear();
  mocks.api.mockReset();
  mocks.acceptedVersions = {};
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('workout weight validation', () => {
  it('keeps the rejected draft, explains precision at the focused input and completes once after correction', async () => {
    const user = userEvent.setup();
    const { controls } = renderWorkout(true);
    const weight = controls.getByLabelText(/^Вес,/);
    const reps = controls.getByLabelText(/^Повторы,/);
    const done = controls.getByRole('button', { name: /^Завершить:/ });
    const rir = controls.getByRole('button', { name: /^2 —/ });
    fireEvent.change(weight, { target: { value: '12,345' } });
    await user.type(reps, '10');
    await user.click(rir);
    await user.click(controls.getByText('Дополнительно'));
    await user.click(controls.getByLabelText('Подход до отказа'));
    expect(controls.getByRole('button', { name: /^Повторить и записать/ })).toBeDisabled();
    done.focus();
    await user.keyboard('{Enter}');
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(done).toHaveAttribute('aria-pressed', 'false');
    expect(weight).toHaveValue('12,345');
    expect(reps).toHaveValue(10);
    expect(rir).toHaveAttribute('aria-pressed', 'true');
    expect(weight).toHaveFocus();
    expect(weight).toHaveAttribute('aria-invalid', 'true');
    expect(weight).toHaveAccessibleDescription('До двух знаков после запятой');
    expect(controls.getByText('До двух знаков после запятой')).toHaveAttribute('role', 'alert');
    fireEvent.change(weight, { target: { value: '12,5' } });
    expect(weight).not.toHaveAttribute('aria-invalid', 'true');
    expect(weight).not.toHaveAttribute('aria-describedby');
    expect(controls.queryByText('До двух знаков после запятой')).toBeNull();
    await user.dblClick(done);
    expect(mocks.enqueue.mock.calls.filter(([, , values]) => values.is_completed)).toEqual([
      [
        202,
        1,
        expect.objectContaining({
          actual_weight: 12.5,
          actual_reps: 10,
          rir: '2',
          reached_failure: true,
        }),
        true,
      ],
    ]);
  });

  it.each([
    ['', null],
    ['0', 0],
    ['0,01', 0.01],
    ['12,5', 12.5],
    ['12.5', 12.5],
    ['12.34', 12.34],
    ['99999999,99', 99999999.99],
  ])('accepts optional weight "%s" without inventing a value', async (draft, expected) => {
    const user = userEvent.setup();
    const { controls } = renderWorkout(false);
    fireEvent.change(controls.getByLabelText(/^Вес,/), { target: { value: draft } });
    await user.type(controls.getByLabelText(/^Повторы,/), '10');
    await user.click(controls.getByRole('button', { name: /^Завершить:/ }));
    expect(controls.getByLabelText(/^Вес,/)).not.toHaveAttribute('aria-invalid', 'true');
    expect(mocks.enqueue).toHaveBeenLastCalledWith(
      202,
      1,
      expect.objectContaining({ actual_weight: expected, actual_reps: 10, is_completed: true }),
      true,
    );
  });

  it.each(['12.345', '12,', '1e3', '-1', '100000000'])(
    'rejects "%s" before autosave or completion',
    async (draft) => {
      const user = userEvent.setup();
      const { controls } = renderWorkout(false);
      const weight = controls.getByLabelText(/^Вес,/);
      fireEvent.change(weight, { target: { value: draft } });
      await user.click(controls.getByRole('button', { name: /^Завершить:/ }));
      expect(mocks.enqueue).not.toHaveBeenCalled();
      expect(weight).toHaveFocus();
      expect(weight).toHaveAccessibleDescription(/\S+/);
    },
  );

  it('keeps completed edits local until valid and clears the error on cancel', async () => {
    const user = userEvent.setup();
    const { container } = renderWorkout(true);
    const previous = within(container.querySelector<HTMLElement>('[data-workout-set-id="201"]')!);
    expect(previous.queryByLabelText(/^Вес,/)).toBeNull();
    await user.click(previous.getByRole('button', { name: /^Подход 1,/ }));
    await user.click(previous.getByRole('button', { name: 'Редактировать' }));
    const weight = editDialog().getByLabelText(/^Вес,/);
    fireEvent.change(weight, { target: { value: '12.345' } });
    await user.click(editDialog().getByRole('button', { name: 'Сохранить' }));
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(weight).toHaveFocus();
    expect(weight).toHaveAccessibleDescription('До двух знаков после запятой');
    await user.click(editDialog().getByRole('button', { name: 'Отмена' }));
    expect(previous.getByRole('button', { name: /^Подход 1,/ })).toHaveTextContent('40 кг × 8');
    expect(previous.queryByText('До двух знаков после запятой')).toBeNull();
    expect(previous.queryByLabelText(/^Вес,/)).toBeNull();
  });

  it.each(['bilateral', 'per_side'] as const)(
    'protects a %s draft from earlier autosave replies before the first confirmation',
    async (mode) => {
      const user = userEvent.setup();
      const { controls, container, client, workout } = renderWorkout(false, false, undefined, mode);
      const weight = controls.getByLabelText(/^Вес,/);
      const reps = controls.getByLabelText(/^Повторы,/);
      const rir = controls.getByRole('button', { name: /^2 —/ });
      await user.type(weight, '12,345');
      await user.type(reps, '10');
      await user.click(rir);
      const exercise = workout.exercises[0]!;
      for (const [version, actual_weight] of [
        [2, 12.3],
        [3, 12.34],
      ] as const) {
        const side = { actual_weight, is_completed: false };
        const values =
          mode === 'bilateral' ? { actual_weight } : { sides: { left: side, right: side } };
        const title = `Версия ${version}`;
        client.setQueryData(['workout', 'today'], {
          ...workout,
          title,
          exercises: [{ ...exercise, sets: [{ ...exercise.sets[0], version, ...values }] }],
        });
        await within(container).findByRole('heading', { name: title });
        expect(weight).toHaveValue('12,345');
        expect(reps).toHaveValue(10);
        expect(rir).toHaveAttribute('aria-pressed', 'true');
      }
      mocks.enqueue.mockClear();
      await user.click(controls.getByRole('button', { name: /^Завершить/ }));
      expect(mocks.enqueue).not.toHaveBeenCalled();
      expect(weight).toHaveFocus();
      expect(weight).toHaveAccessibleDescription('До двух знаков после запятой');
    },
  );

  it.each(['per_side', 'alternating'] as const)(
    'leaves invalid %s weights editable on confirmation',
    async (mode) => {
      const user = userEvent.setup();
      const { controls } = renderWorkout(false, false, undefined, mode);
      await user.click(controls.getByRole('button', { name: 'Указать раздельно' }));
      const right = within(controls.getByRole('region', { name: 'Правая сторона' }));
      const weight = right.getByLabelText(/^Вес,/);
      fireEvent.change(weight, { target: { value: '12,345' } });
      await user.click(right.getByRole('button', { name: 'Отметить выполненной' }));
      expect(mocks.enqueue).not.toHaveBeenCalled();
      expect(weight).toBeEnabled();
      expect(weight).toHaveFocus();
      expect(weight).toHaveAccessibleDescription('До двух знаков после запятой');
      expect(right.getByRole('button', { name: 'Отметить выполненной' })).toBeEnabled();
    },
  );
});

describe('active workout drafts across quick actions', () => {
  it.each(['strength', 'cardio'] as const)(
    'keeps a %s prefill local until confirmation',
    async (metric) => {
      const user = userEvent.setup();
      const { controls, container, show } = renderWorkout(
        true,
        false,
        undefined,
        'bilateral',
        metric,
      );
      const source = metric === 'strength' ? await openHistory(controls) : controls;
      await user.click(source.getByRole('button', { name: /^Подставить предыдущий/ }));
      show(false);
      show(true);
      const current = within(container.querySelector<HTMLElement>('[data-workout-set-id="202"]')!);
      if (metric === 'strength') {
        expect(current.getByLabelText(/^Вес,/)).toHaveValue('40');
        expect(current.getByLabelText(/^Повторы,/)).toHaveValue(8);
      } else {
        expect(current.getByLabelText(/^Длительность,/)).toHaveValue(22);
        expect(current.getByLabelText(/^Дистанция,/)).toHaveValue('3');
      }
      expect(mocks.enqueue).not.toHaveBeenCalled();
    },
  );

  it('keeps raw cardio distance and duration out of the queue while away', () => {
    const { controls, container, show } = renderWorkout(
      false,
      false,
      undefined,
      'bilateral',
      'cardio',
    );
    fireEvent.change(controls.getByLabelText(/^Дистанция,/), { target: { value: '1,234' } });
    fireEvent.change(controls.getByLabelText(/^Длительность,/), { target: { value: '22' } });
    show(false);
    show(true);
    expect(within(container).getByLabelText(/^Дистанция,/)).toHaveValue('1,234');
    expect(within(container).getByLabelText(/^Длительность,/)).toHaveValue(22);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it.each(['bilateral', 'per_side', 'alternating'] as const)(
    'restores the rejected %s input without submitting or carrying it to another user',
    async (mode) => {
      const user = userEvent.setup();
      const { controls, container, show } = renderWorkout(false, false, undefined, mode);
      fireEvent.change(controls.getByLabelText(/^Вес,/), { target: { value: '12,345' } });
      await user.type(controls.getByLabelText(/^Повторы,/), '10');
      await user.click(controls.getByRole('button', { name: /^2 —/ }));
      await user.click(controls.getByRole('button', { name: /^Завершить/ }));
      show(false);
      show(true);
      const current = within(container);
      expect(current.getByLabelText(/^Вес,/)).toHaveValue('12,345');
      expect(current.getByLabelText(/^Вес,/)).toHaveAccessibleDescription(
        'До двух знаков после запятой',
      );
      expect(current.getByLabelText(/^Повторы,/)).toHaveValue(10);
      expect(current.getByRole('button', { name: /^2 —/ })).toHaveAttribute('aria-pressed', 'true');
      expect(mocks.enqueue).not.toHaveBeenCalled();
      show(false);
      show(true, 2);
      expect(current.getByLabelText(/^Вес,/)).toHaveValue('');
    },
  );

  it.each([true, false])(
    'keeps unsent input only across our own delayed autosave (own: %s)',
    (own) => {
      const { controls, container, show, workout, client } = renderWorkout(false);
      fireEvent.change(controls.getByLabelText(/^Вес,/), { target: { value: '12,345' } });
      show(false);
      mocks.acceptedVersions['202'] = {
        origin_id: own ? queueContextId : 'another-tab',
        version: 2,
      };
      const exercise = workout.exercises[0]!;
      client.setQueryData(['workout', 'today'], {
        ...workout,
        exercises: [
          { ...exercise, sets: [{ ...exercise.sets[0], version: 2, actual_weight: 12.34 }] },
        ],
      });
      show(true);
      expect(within(container).getByLabelText(/^Вес,/)).toHaveValue(own ? '12,345' : '12.34');
      expect(mocks.enqueue).not.toHaveBeenCalled();
    },
  );

  it('retains a completed edit until explicitly cancelled, then restores the original result', async () => {
    const user = userEvent.setup();
    const { container, show, workout, client } = renderWorkout(true);
    const previous = () =>
      within(container.querySelector<HTMLElement>('[data-workout-set-id="201"]')!);
    await user.click(previous().getByRole('button', { name: /^Подход 1,/ }));
    await user.click(previous().getByRole('button', { name: 'Редактировать' }));
    fireEvent.change(editDialog().getByLabelText(/^Вес,/), { target: { value: '25,5' } });
    show(false);
    // The offline completion is accepted while a later edit is still local.
    mocks.acceptedVersions['201'] = { origin_id: queueContextId, version: 2 };
    const exercise = workout.exercises[0]!;
    client.setQueryData(['workout', 'today'], {
      ...workout,
      exercises: [{ ...exercise, sets: [{ ...exercise.sets[0], version: 2 }, exercise.sets[1]] }],
    });
    show(true);
    expect(editDialog().getByLabelText(/^Вес,/)).toHaveValue('25,5');
    await user.click(editDialog().getByRole('button', { name: 'Отмена' }));
    show(false);
    show(true);
    expect(previous().getByRole('button', { name: /^Подход 1,/ })).toHaveTextContent('40 кг × 8');
    expect(previous().queryByLabelText(/^Вес,/)).toBeNull();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});

describe('active set action order', () => {
  it('repeats and completes the previous set in one action while keeping RIR', async () => {
    const user = userEvent.setup();
    const { controls } = renderWorkout(true);
    await user.click(controls.getByRole('button', { name: '2 — ещё примерно 2 повтора' }));
    mocks.enqueue.mockClear();

    const quick = controls.getByRole('button', { name: /^Повторить и записать/ });
    expect(quick).toHaveAccessibleName(
      'Повторить и записать Сегодня · подход 1 · 40 кг × 8. Завершить подход 2, Жим штанги лёжа',
    );
    expect(quick).toHaveTextContent('Сегодня · подход 1 · 40 кг × 8');
    expect(quick).toHaveTextContent('Повторить и записать');
    await user.click(quick);

    expect(controls.getByLabelText('Вес, Жим штанги лёжа, подход 2')).toHaveValue('40');
    expect(controls.getByLabelText('Повторы, Жим штанги лёжа, подход 2')).toHaveValue(8);
    await waitFor(() =>
      expect(mocks.enqueue).toHaveBeenCalledWith(
        202,
        1,
        expect.objectContaining({
          actual_weight: 40,
          actual_reps: 8,
          rir: '2',
          is_completed: true,
        }),
        true,
      ),
    );
    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
  });

  it('disables one-action repeat when a value was entered manually without shifting the controls', async () => {
    const user = userEvent.setup();
    const { controls } = renderWorkout(true);
    await user.type(controls.getByLabelText('Вес, Жим штанги лёжа, подход 2'), '35');
    expect(controls.getByRole('button', { name: /^Повторить и записать/ })).toBeDisabled();
    expect(controls.getByLabelText('Вес, Жим штанги лёжа, подход 2')).toHaveValue('35');
  });

  it('does not offer one-action repeat when the previous set has an unknown value', async () => {
    const { controls } = renderWorkout(true, false, { actual_reps: 8, actual_weight: null });
    expect(
      controls.queryByRole('button', { name: /^Повторить и записать/ }),
    ).not.toBeInTheDocument();
    const history = await openHistory(controls);
    expect(
      history.getByRole('button', { name: 'Подставить предыдущий подход сегодня' }),
    ).toBeEnabled();
  });

  it('puts history after completion with both prefill actions and preserves RIR', async () => {
    const user = userEvent.setup();
    const { controls } = renderWorkout(true);
    const weight = controls.getByLabelText('Вес, Жим штанги лёжа, подход 2');
    const reps = controls.getByLabelText('Повторы, Жим штанги лёжа, подход 2');
    const rir = controls.getByRole('button', { name: '2 — ещё примерно 2 повтора' });
    const done = controls.getByRole('button', { name: 'Завершить: Жим штанги лёжа, подход 2' });
    await user.click(rir);
    const history = await openHistory(controls);
    const prefill = history.getByRole('button', { name: 'Подставить предыдущий подход сегодня' });
    const past = await history.findByRole('button', { name: 'Подставить из прошлой тренировки' });
    await waitFor(() => expect(past).toBeEnabled());
    expect(history.getByRole('group', { name: 'История подхода 2' })).toBeInTheDocument();
    expect(history.getByText('Справочно: тип недели может отличаться')).toBeInTheDocument();
    expectDomOrder([
      history.getByText('Предыдущий сегодня'),
      history.getByText('Прошлая тренировка'),
      prefill,
      past,
    ]);
    expectDomOrder([
      screen.getByText(/Выполнено 1 из 2 · Отдых 90 с/),
      weight,
      reps,
      rir,
      done,
      controls.getByRole('button', { name: 'История подхода' }),
      controls.getByText('Что такое RIR?', { exact: true }),
      controls.getByText('Разминка и блины', { exact: true }),
      controls.getByText('Дополнительно', { exact: true }),
    ]);

    await user.click(prefill);
    expect(weight).toHaveValue('40');
    expect(reps).toHaveValue(8);
    expect(rir).toHaveAttribute('aria-pressed', 'true');
    const reopened = await openHistory(controls);
    expect(
      reopened.getByRole('button', { name: 'Подставить предыдущий подход сегодня' }),
    ).toBeDisabled();
    expect(
      reopened.getByRole('button', { name: 'Подставить из прошлой тренировки' }),
    ).toBeDisabled();
    await user.click(reopened.getByRole('button', { name: 'Закрыть' }));
    await user.click(done);
    await waitFor(() =>
      expect(mocks.enqueue).toHaveBeenCalledWith(
        202,
        1,
        expect.objectContaining({
          actual_weight: 40,
          actual_reps: 8,
          rir: '2',
          is_completed: true,
        }),
        true,
      ),
    );
  });

  it('keeps both sources unavailable when there is no previous result', async () => {
    const { controls } = renderWorkout(false, false);
    const history = await openHistory(controls);
    const today = history.getByRole('button', { name: 'Подставить предыдущий подход сегодня' });
    const past = history.getByRole('button', { name: 'Подставить из прошлой тренировки' });
    await waitFor(() => expect(history.getByText('Нет прошлого результата')).toBeInTheDocument());
    expect(today).toBeDisabled();
    expect(past).toBeDisabled();
    expect(
      controls.queryByRole('button', { name: /^Повторить и записать/ }),
    ).not.toBeInTheDocument();
    expectDomOrder([
      controls.getByRole('button', { name: 'Завершить: Жим штанги лёжа, подход 2' }),
      controls.getByRole('button', { name: 'История подхода' }),
      controls.getByText('Что такое RIR?', { exact: true }),
      controls.getByText('Разминка и блины', { exact: true }),
      controls.getByText('Дополнительно', { exact: true }),
    ]);
    expectDomOrder([today, past]);
  });

  it.each([null, '0', '1', '2', '3', '4+'] as const)(
    'fills the matching past result without completing and preserves RIR %s on explicit completion',
    async (rir) => {
      const user = userEvent.setup();
      const { controls } = renderWorkout(true);
      if (rir !== null) {
        const option = controls.getByText(rir, { selector: '.active-workout-rir__options button' });
        await user.click(option);
      }
      const history = await openHistory(controls);
      const past = await history.findByRole('button', {
        name: 'Подставить из прошлой тренировки',
      });
      await waitFor(() => expect(past).toBeEnabled());
      mocks.enqueue.mockClear();
      await user.click(past);
      await waitFor(() =>
        expect(mocks.enqueue).toHaveBeenCalledWith(
          202,
          1,
          expect.objectContaining({ actual_weight: 55, actual_reps: 5, rir, is_completed: false }),
          false,
        ),
      );
      expect(
        controls.getByRole('button', { name: 'Завершить: Жим штанги лёжа, подход 2' }),
      ).toHaveAttribute('aria-pressed', 'false');
      await user.click(
        controls.getByRole('button', { name: 'Завершить: Жим штанги лёжа, подход 2' }),
      );
      await waitFor(() =>
        expect(mocks.enqueue).toHaveBeenCalledWith(
          202,
          1,
          expect.objectContaining({ actual_weight: 55, actual_reps: 5, rir, is_completed: true }),
          true,
        ),
      );
    },
  );

  it('does not overwrite a manually entered value when filling from the past workout', async () => {
    const user = userEvent.setup();
    const { controls } = renderWorkout(true);
    const weight = controls.getByLabelText('Вес, Жим штанги лёжа, подход 2');
    const reps = controls.getByLabelText('Повторы, Жим штанги лёжа, подход 2');
    await user.type(weight, '35');
    const history = await openHistory(controls);
    const past = history.getByRole('button', { name: 'Подставить из прошлой тренировки' });
    await waitFor(() => expect(past).toBeEnabled());
    await user.click(past);
    expect(weight).toHaveValue('35');
    expect(reps).toHaveValue(5);
  });
});

it('replaces explicit fields locally and undoes both without submitting', async () => {
  const user = userEvent.setup();
  const { controls } = renderWorkout(true);
  const weight = controls.getByLabelText(/^Вес,/);
  const reps = controls.getByLabelText(/^Повторы,/);
  fireEvent.change(weight, { target: { value: '12,5' } });
  fireEvent.change(reps, { target: { value: '4' } });
  const calls = mocks.enqueue.mock.calls.length;
  await user.click(controls.getByRole('button', { name: /^Сегодня · подход 1/ }));
  expect(weight).toHaveValue('40');
  expect(reps).toHaveValue(4);
  await user.click(controls.getByText('Отменить подстановку'));
  expect(weight).toHaveValue('12,5');
  await user.click(controls.getByLabelText('И повторы'));
  await user.click(await controls.findByRole('button', { name: /^Прошлая тренировка 55/ }));
  expect(weight).toHaveValue('55');
  expect(reps).toHaveValue(5);
  await user.click(controls.getByText('Отменить подстановку'));
  expect(weight).toHaveValue('12,5');
  expect(reps).toHaveValue(4);
  expect(mocks.enqueue).toHaveBeenCalledTimes(calls);
});
