import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkoutAdaptation } from '../../../../src/features/workouts/WorkoutAdaptation';
import type { Workout } from '../../../../src/shared/api/types';
import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';

const profileFixture = vi.hoisted(() => ({
  active: null as null | { id: string; name: string; equipment_ids: string[] },
}));
vi.mock('../../../../src/features/equipment/equipmentProfileState', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../../src/features/equipment/equipmentProfileState')
  >()),
  useEquipmentProfiles: () => ({
    active: profileFixture.active ?? undefined,
    query: {
      data: {
        revision: 0,
        active_profile_id: profileFixture.active?.id ?? null,
        profiles: profileFixture.active ? [profileFixture.active] : [],
      },
      isSuccess: true,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
    },
    save: { mutate: vi.fn(), error: null, isError: false, isPending: false },
  }),
}));

const workout: Workout = {
  id: 42,
  scheduled_date: '2030-01-10',
  title: 'Тренировка A',
  status: 'planned',
  day_number: 1,
  week_number: 1,
  exercises: [
    {
      id: 101,
      exercise_id: 11,
      exercise_title: 'Жим штанги лежа',
      metric_type: 'strength',
      sort_order: 1,
      prescribed_sets: 3,
      prescribed_reps: '8-10',
      rest_seconds: 90,
      has_guide: true,
      media_state: 'approved_static',
      media_thumbnail_url: '/static/exercise-guides/bench-press.jpg',
      media_thumbnail_sources: [
        {
          url: '/static/exercise-guides/bench-press.jpg',
          mime_type: 'image/jpeg',
          width: 180,
          height: 180,
          byte_size: 1000,
        },
      ],
      sets: [{ id: 201, set_number: 1, is_completed: false, version: 1 }],
    },
    {
      id: 102,
      exercise_id: 12,
      exercise_title: 'Разведение гантелей',
      metric_type: 'strength',
      sort_order: 3,
      prescribed_sets: 3,
      prescribed_reps: '10-12',
      rest_seconds: 60,
      has_guide: true,
      sets: [{ id: 202, set_number: 1, is_completed: false, version: 1 }],
    },
  ],
};

const preview = {
  status: 'preview',
  workout_id: 42,
  reason: 'limited_time',
  ruleset_version: 'workout-adaptation-v1',
  original_estimated_minutes: 32,
  adapted_estimated_minutes: 18,
  time_budget_minutes: 20,
  changes: [
    {
      kind: 'removed',
      workout_exercise_id: 102,
      from_exercise_id: 12,
      from_title: 'Разведение гантелей',
    },
  ],
  original_exercises: [],
  adapted_exercises: [{ title: 'Жим штанги лежа' }],
  warnings: [],
  message: 'Проверьте изменения перед применением.',
  preview_token: 'a'.repeat(64),
};

function renderAdaptation(
  safetyOnly = false,
  options: { workout?: Workout; initialTargetId?: number; entryLabel?: string } = {},
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <WorkoutAdaptation
          entryLabel={options.entryLabel}
          initialTargetId={options.initialTargetId}
          safetyOnly={safetyOnly}
          workout={options.workout ?? workout}
        />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

async function openTimePreview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Адаптировать тренировку' }));
  await user.click(screen.getByRole('button', { name: '20 мин' }));
  await user.click(screen.getByRole('button', { name: 'Показать изменения' }));
  await screen.findByRole('heading', { name: 'Что изменится' });
}

describe('WorkoutAdaptation', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    profileFixture.active = null;
  });

  it('uses profile base equipment but keeps accessories out of the existing workout API', async () => {
    profileFixture.active = {
      id: 'home',
      name: 'Дом',
      equipment_ids: ['dumbbell', 'bench', 'rack', 'pullup_bar'],
    };
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
    const user = userEvent.setup();
    renderAdaptation(false, {
      initialTargetId: 101,
      entryLabel: 'Заменить только в этой тренировке',
    });
    await user.click(screen.getByRole('button', { name: 'Заменить только в этой тренировке' }));
    expect(screen.getByRole('checkbox', { name: 'Гантели' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Скамья' })).toBeChecked();
    expect(screen.getByText(/Принадлежности из профиля/)).toHaveTextContent('Турник');
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const request = String(
      fetchMock.mock.calls.find(([url]) => String(url).includes('/alternatives?'))?.[0],
    );
    expect(request).toContain('available_equipment_ids=dumbbell');
    expect(request).toContain('available_equipment_ids=bench');
    expect(request).not.toContain('pullup_bar');
    expect(request).not.toContain('rack');
  });

  it('показывает плоский diff и сохраняет выбор после отмены sheet', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify(preview), { status: 200 }));
    const user = userEvent.setup();
    renderAdaptation();

    await openTimePreview(user);

    expect(screen.getByRole('heading', { name: 'Что изменится' })).toHaveFocus();

    const comparison = screen.getByRole('list', { name: 'Сравнение тренировки' });
    expect(screen.getByText('Останутся в тренировке: Жим штанги лежа')).toBeVisible();
    expect(within(comparison).getByText('32 мин')).toBeInTheDocument();
    expect(within(comparison).getByText('18 мин')).toBeInTheDocument();
    expect(within(comparison).getByText('Разведение гантелей')).toBeInTheDocument();
    expect(within(comparison).getByText('Убрать')).toBeInTheDocument();
    expect(comparison.querySelectorAll('[data-icon="arrow-right"]')).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(screen.queryByRole('dialog', { name: 'Подстроить тренировку' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Адаптировать тренировку' }));
    expect(screen.getByRole('button', { name: '20 мин' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: 'Что изменится' })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('применяет только после preview и явного действия Применить', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = String(input);
      if (path.endsWith('/adaptations/preview')) {
        return new Response(JSON.stringify(preview), { status: 200 });
      }
      if (path.endsWith('/adaptations/apply')) {
        return new Response(
          JSON.stringify({ adaptation_id: 9, applied_at: '2030-01-10T10:00:00', workout }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ detail: 'Unexpected request' }), { status: 500 });
    });
    const user = userEvent.setup();
    renderAdaptation();

    await openTimePreview(user);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Применить' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const applyCall = fetchMock.mock.calls[1]!;
    expect(String(applyCall[0])).toContain('/adaptations/apply');
    expect(String((applyCall[1] as RequestInit).body)).toContain('"preview_token"');
    expect(
      await screen.findByText('Изменения применены только к сегодняшней тренировке'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Подстроить тренировку' })).not.toBeInTheDocument();
  });

  it('при conflict сохраняет условия и требует обновить preview', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = String(input);
      if (path.endsWith('/adaptations/preview')) {
        return new Response(JSON.stringify(preview), { status: 200 });
      }
      return new Response(
        JSON.stringify({ detail: 'Тренировка или условия изменились. Сформируйте preview заново' }),
        { status: 409 },
      );
    });
    const user = userEvent.setup();
    renderAdaptation();

    await openTimePreview(user);
    await user.click(screen.getByRole('button', { name: 'Применить' }));

    expect(await screen.findByText('Тренировка уже изменилась')).toBeInTheDocument();
    expect(screen.getByText(/Ваш выбор сохранён/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '20 мин' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Обновить изменения' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Применить' })).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('отменяет предпросмотр при отказе сервера из-за смены дня и освобождает прокрутку', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).endsWith('/adaptations/preview')) {
        return new Response(JSON.stringify(preview), { status: 200 });
      }
      return new Response(
        JSON.stringify({ detail: 'Можно адаптировать только тренировку на сегодня' }),
        { status: 409 },
      );
    });
    const user = userEvent.setup();
    renderAdaptation();
    await openTimePreview(user);
    await user.click(screen.getByRole('button', { name: 'Применить' }));

    expect(await screen.findByText(/Изменить тренировку можно только в тот день/)).toBeVisible();
    expect(screen.getByText(/Изменить тренировку можно только в тот день/)).toHaveFocus();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Адаптировать тренировку' }),
    ).not.toBeInTheDocument();
    expect(document.body.style.position).not.toBe('fixed');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('снимает старое подтверждение при отказе повторного предпросмотра', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify(preview)))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ detail: 'Программа сейчас неактивна' }), { status: 409 }),
      );
    const user = userEvent.setup();
    renderAdaptation();
    await openTimePreview(user);
    await user.click(screen.getByRole('button', { name: 'Обновить изменения' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Программа сейчас неактивна');
    expect(screen.queryByRole('button', { name: 'Применить' })).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('показывает честный missing-alternative state', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify([]), { status: 200 }));
    const user = userEvent.setup();
    renderAdaptation();

    await user.click(screen.getByRole('button', { name: 'Адаптировать тренировку' }));
    await user.click(screen.getByRole('radio', { name: /Заменить упражнение/ }));
    await user.selectOptions(screen.getByLabelText('Какое упражнение изменить?'), '101');
    await user.click(screen.getByRole('checkbox', { name: 'Гантели' }));

    expect(
      await screen.findByText(/Для выбранного оборудования нет проверенной замены/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Показать изменения' }));
    const error = screen.getByRole('alert');
    expect(error).toHaveTextContent('Для выбранного оборудования нет проверенной замены.');
    expect(error).toHaveFocus();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/adaptations/'))).toBe(false);
  });

  it('во время тренировки оставляет только controlled safety boundary', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ...preview,
          status: 'safety_stop',
          reason: 'pain_or_injury',
          changes: [],
          message: 'Приложение не подбирает медицинскую замену.',
          preview_token: null,
        }),
        { status: 200 },
      ),
    );
    const user = userEvent.setup();
    renderAdaptation(true);

    await user.click(screen.getByRole('button', { name: 'Боль или травма во время тренировки' }));
    expect(screen.queryByText('Что изменилось сегодня?')).not.toBeInTheDocument();
    expect(screen.getByText('Не подбираем «лечебную» замену')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Показать рекомендации' }));
    expect(await screen.findByText('Безопасность прежде всего')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Применить' })).not.toBeInTheDocument();
  });

  it('показывает замену для незапущенного упражнения в активной тренировке', async () => {
    const activeWorkout: Workout = {
      ...workout,
      status: 'in_progress',
      started_at: '2030-01-10T10:00:00',
      exercises: workout.exercises.map((exercise) => ({
        ...exercise,
        sets: exercise.sets.map((set) => ({
          ...set,
          actual_reps: null,
          actual_weight: null,
          duration_minutes: null,
          distance_km: null,
          average_heart_rate_bpm: null,
          heart_rate_zone: null,
          rir: null,
          reached_failure: null,
          is_completed: false,
        })),
      })),
    };
    const activePreview = {
      ...preview,
      reason: 'replace_exercise',
      changes: [
        {
          kind: 'replaced',
          workout_exercise_id: 101,
          from_exercise_id: 11,
          from_title: 'Жим штанги лежа',
          to_exercise_id: 13,
          to_title: 'Жим гантелей лежа',
          transfer: 'compatible_with_load_reset',
          load_reset_required: true,
        },
      ],
      adapted_exercises: [],
    };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const path = String(input);
      if (path.includes('/alternatives?')) {
        return new Response(
          JSON.stringify([
            {
              exercise_id: 13,
              title: 'Жим гантелей лежа',
              equipment_ids: ['dumbbell', 'bench'],
              score: 100,
              reason_keys: ['curated_pair'],
            },
          ]),
          { status: 200 },
        );
      }
      if (path.endsWith('/adaptations/preview')) {
        return new Response(JSON.stringify(activePreview), { status: 200 });
      }
      if (path.endsWith('/adaptations/apply')) {
        return new Response(
          JSON.stringify({
            adaptation_id: 9,
            applied_at: '2030-01-10T10:00:00',
            workout: activeWorkout,
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ detail: 'Unexpected request' }), { status: 500 });
    });
    const user = userEvent.setup();
    renderAdaptation(false, {
      workout: activeWorkout,
      initialTargetId: 101,
      entryLabel: 'Заменить только в этой тренировке',
    });

    await user.click(screen.getByRole('button', { name: 'Заменить только в этой тренировке' }));
    expect(
      screen.getByRole('heading', { name: 'Заменить только в этой тренировке' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Гантели' }));
    await user.click(screen.getByRole('checkbox', { name: 'Скамья' }));
    await user.click(await screen.findByRole('radio', { name: /Жим гантелей лежа/ }));
    await user.click(screen.getByRole('button', { name: 'Показать изменения' }));
    expect(await screen.findByRole('heading', { name: 'Что изменится' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Применить только сегодня' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/adaptations/apply'),
        expect.anything(),
      ),
    );
  });

  it('показывает каталоговые изображения и фильтрует только полный ответ сервера', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input).includes('/alternatives?')) {
        return new Response(
          JSON.stringify([
            {
              exercise_id: 13,
              title: 'Жим гантелей лежа',
              aliases: ['dumbbell bench press'],
              equipment_ids: ['dumbbell', 'bench'],
              media_thumbnail_url: '/static/exercise-guides/dumbbell-bench-press.jpg',
              media_thumbnail_sources: [],
            },
            {
              exercise_id: 14,
              title: 'Жим в тренажере от груди',
              equipment_ids: ['machine'],
              media_thumbnail_url: null,
              media_thumbnail_sources: [],
            },
            {
              exercise_id: 15,
              title: 'Отжимания от пола',
              equipment_ids: ['bodyweight'],
              media_thumbnail_url: '/static/exercise-guides/push-up.jpg',
              media_thumbnail_sources: [],
            },
            {
              exercise_id: 16,
              title: 'Жим в тренажере Смита',
              equipment_ids: ['machine', 'bench'],
              media_thumbnail_url: '/static/exercise-guides/smith-press.jpg',
              media_thumbnail_sources: [],
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ detail: 'Unexpected request' }), { status: 500 });
    });
    const user = userEvent.setup();
    renderAdaptation(false, {
      initialTargetId: 101,
      entryLabel: 'Заменить только в этой тренировке',
    });

    await user.click(screen.getByRole('button', { name: 'Заменить только в этой тренировке' }));
    expect(
      screen.getByRole('img', { name: 'Жим штанги лежа: изображение упражнения' }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Гантели' }));
    await user.click(screen.getByRole('checkbox', { name: 'Скамья' }));
    expect(await screen.findByRole('radio', { name: /Жим гантелей лежа/ })).toBeChecked();
    expect(screen.getByText('Нет фото')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Все подходящие' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Все подходящие' }));
    const search = screen.getByRole('searchbox', { name: 'Поиск по полному ответу сервиса' });
    await user.type(search, 'dumbell bench press');
    expect(screen.getByRole('radio', { name: /Жим гантелей лежа/ })).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, 'Смита');
    expect(screen.getByRole('radio', { name: /Жим в тренажере Смита/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Жим гантелей лежа/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Жим в тренажере Смита/ }));
    await user.clear(search);
    await user.type(search, 'жим гантелй');
    expect(screen.getByRole('radio', { name: /Жим гантелей лежа/ })).not.toBeChecked();
    expect(screen.queryByRole('radio', { name: /Жим в тренажере Смита/ })).not.toBeInTheDocument();
    await user.clear(search);
    expect(screen.getByRole('radio', { name: /Жим в тренажере Смита/ })).toBeChecked();
    await user.click(screen.getByRole('button', { name: 'Тренажёры' }));
    expect(screen.getByRole('radio', { name: /Жим в тренажере от груди/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Жим в тренажере Смита/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /Жим гантелей лежа/ })).not.toBeInTheDocument();
  });

  it.each([true, false])(
    'проверяет источник программы при частичной замене (назначена тренером %s)',
    (assignedByCoach) => {
      const exercise = workout.exercises[0]!;
      const sets = [1, 2, 3].map((number) => ({
        id: 200 + number,
        set_number: number,
        set_kind: 'working' as const,
        is_completed: number === 1,
        version: 1,
      }));
      renderAdaptation(false, {
        workout: {
          ...workout,
          status: 'in_progress',
          assigned_by_coach: assignedByCoach,
          exercises: [{ ...exercise, sets }],
        },
        initialTargetId: exercise.id,
        entryLabel: 'Заменить только в этой тренировке',
      });
      const action = screen.queryByRole('button', { name: 'Заменить только в этой тренировке' });
      if (assignedByCoach) expect(action).not.toBeInTheDocument();
      else expect(action).toBeEnabled();
    },
  );

  it('не предлагает замену для уже начатого target', () => {
    const startedWorkout: Workout = {
      ...workout,
      status: 'in_progress',
      exercises: workout.exercises.map((exercise, index) =>
        index === 0
          ? {
              ...exercise,
              sets: [{ ...exercise.sets[0]!, actual_reps: 1 }],
            }
          : exercise,
      ),
    };
    renderAdaptation(false, {
      workout: startedWorkout,
      initialTargetId: 101,
      entryLabel: 'Заменить только в этой тренировке',
    });

    expect(
      screen.getByText('Замена недоступна: в этом упражнении уже есть фактические данные.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Заменить только в этой тренировке' }),
    ).not.toBeInTheDocument();
  });

  it('отключает server-confirmed replacement offline', () => {
    const originalOnline = navigator.onLine;
    Object.defineProperty(navigator, 'onLine', { configurable: true, value: false });
    try {
      renderAdaptation(false, {
        workout: { ...workout, status: 'in_progress' },
        initialTargetId: 101,
        entryLabel: 'Заменить только в этой тренировке',
      });
      expect(
        screen.getByRole('button', { name: 'Заменить только в этой тренировке' }),
      ).toBeDisabled();
      expect(screen.getByText(/Замена требует подключения к интернету/)).toBeInTheDocument();
    } finally {
      Object.defineProperty(navigator, 'onLine', { configurable: true, value: originalOnline });
    }
  });
});
