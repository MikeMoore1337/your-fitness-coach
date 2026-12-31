import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  waitForElementToBeRemoved,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../../src/shared/api/client';
import type {
  CardioSession,
  FoodDiaryDay,
  FoodDiaryEntry,
  ProgressSummary,
  Workout,
} from '../../../../src/shared/api/types';
import { calendarWeek, dateInputValue } from '../../../../src/shared/dateTime';
import { FeedbackProvider } from '../../../../src/shared/ui/FeedbackProvider';
import { crossContextCoordinator } from '../../../../src/shared/browser/crossContextLock';
import { activeWorkoutQueueKey } from '../../../../src/features/workouts/activeWorkoutQueue';
import { clearSensitiveUserScopedStorage } from '../../../../src/shared/userScopedStorage';
import {
  formatNutritionDateLabel,
  formatTodayHeading,
  TodayDashboard,
} from '../../../../src/features/dashboard/TodayDashboard';

const apiMock = vi.hoisted(() => vi.fn());
const navigateMock = vi.hoisted(() => vi.fn());
const discardRevision = vi.hoisted(() => ({ value: 0 }));
const authState = vi.hoisted(() => ({
  user: {
    id: 7,
    first_name: 'Анна',
    is_coach: false,
    is_admin: false,
    has_active_program: true,
    has_workout_history: true,
    onboarding: { status: 'complete', required_fields: ['goal'], missing_fields: [] },
    profile: {
      full_name: 'Анна Петрова',
      goal: 'maintenance',
      level: 'beginner' as string | null,
      height_cm: 168 as number | null,
      workouts_per_week: 3 as number | null,
      timezone: 'Europe/Moscow',
      kbju: null,
    },
  },
}));

vi.mock('../../../../src/shared/api/client', () => {
  class MockApiError extends Error {
    constructor(
      message: string,
      public status: number,
      public body: unknown = null,
    ) {
      super(message);
      this.name = 'ApiError';
    }
  }
  return {
    api: apiMock,
    ApiError: MockApiError,
    getUserFacingErrorMessage: (error: Error) => error.message,
    authDiscardSnapshot: () => ({
      generation: null,
      revision: discardRevision.value,
      verifiedLogin: null,
    }),
    authDiscardChanged: (snapshot: { revision: number }) =>
      snapshot.revision !== discardRevision.value,
    requiresLegacyReauthentication: () => false,
  };
});

vi.mock('../../../../src/app/AuthProvider', () => ({
  useAuth: () => ({ user: authState.user }),
}));

vi.mock('../../../../src/shared/navigation/router', () => ({
  AppLink: ({ to, children, ...props }: React.ComponentProps<'a'> & { to: string }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
  useNavigation: () => ({ navigate: navigateMock, search: window.location.search }),
}));

vi.mock('../../../../src/features/workouts/TodayWorkout', () => ({
  TodayWorkout: () => <div>Активная тренировка открыта</div>,
}));

Object.defineProperty(Element.prototype, 'scrollIntoView', {
  configurable: true,
  value: vi.fn(),
});

const plannedWorkout = {
  id: 42,
  scheduled_date: '2030-01-10',
  scheduled_time: '18:30:00',
  title: 'Силовая база',
  status: 'planned',
  day_number: 2,
  week_number: 1,
  started_at: null,
  completed_at: null,
  exercises: [
    {
      id: 101,
      exercise_id: 11,
      exercise_title: 'Приседания',
      sort_order: 1,
      prescribed_sets: 1,
      prescribed_reps: '8-10',
      rest_seconds: 90,
      notes: null,
      has_guide: false,
      sets: [
        {
          id: 201,
          set_number: 1,
          actual_reps: null,
          actual_weight: null,
          is_completed: false,
          version: 1,
        },
      ],
    },
  ],
} as Workout;

const availableAdherence = {
  status: 'available' as const,
  percent: 84,
  achieved: 7,
  evaluated: 8,
  weight: 0.4,
  reason: null,
};

const sufficientSignal = {
  status: 'sufficient' as const,
  counters: {},
  reason_keys: ['thresholds_met' as const],
};

const progressSummary = {
  user_id: 7,
  period_days: 30,
  period_start: '2029-12-12',
  period_end: '2030-01-10',
  training: {
    planned_workouts: 8,
    completed_workouts: 7,
    skipped_workouts: 1,
    frequency_per_week: 1.63,
    volume_kg: 12400,
    new_personal_records: 1,
    last_completed_workout_on: '2030-01-08',
    next_workout: {
      id: 42,
      scheduled_date: '2030-01-10',
      scheduled_time: '18:30:00',
      title: 'Силовая база',
      status: 'planned',
    },
  },
  cardio: {
    completed_sessions: 1,
    planned_sessions: 0,
    frequency_per_week: 0.23,
    duration_minutes: 35,
    distance_km: 5.2,
    zone_duration: [{ zone: 3, duration_minutes: 35 }],
  },
  nutrition: {
    visible: true,
    logged_days: 20,
    complete_days: 18,
    incomplete_days: 2,
    fasted_days: 0,
    unlogged_days: 9,
    adherence_evaluated_days: 20,
    average_calories: 1980,
    target_calories: 2100,
    average_protein_g: 130,
    target_protein_g: 140,
    target_effective_on: '2029-12-01',
    exact_entry_count: 0,
    approximate_entry_count: 0,
    partial_entry_count: 0,
  },
  body: {
    latest_measurement: { measured_on: '2030-01-09', weight_kg: 68.4 },
    trends: [
      {
        metric: 'weight_kg',
        label: 'Вес',
        unit: 'kg',
        first_value: 69.1,
        latest_value: 68.4,
        change: -0.7,
        first_measured_on: '2029-12-15',
        latest_measured_on: '2030-01-09',
        point_count: 4,
        span_days: 25,
        interpretation_status: 'available',
        points: [],
      },
    ],
    priority: null,
    guidance: {
      comparison_basis: 'self',
      minimum_points_for_interpretation: 3,
      minimum_span_days_for_interpretation: 14,
      consistency_tips: [],
      circumference_limitations: [],
    },
  },
  adherence: {
    formula_version: 'adherence-v1',
    overall_percent: 84,
    included_components: ['workouts', 'calories', 'protein'],
    workouts: availableAdherence,
    cardio: {
      status: 'not_applicable',
      percent: null,
      achieved: 0,
      evaluated: 0,
      weight: 0.2,
      reason: 'cardio_not_planned',
    },
    calories: { ...availableAdherence, weight: 0.2 },
    protein: { ...availableAdherence, weight: 0.2 },
  },
  data_sufficiency: {
    ruleset_version: 'data-sufficiency-v1',
    workout_logging: sufficientSignal,
    working_sets: sufficientSignal,
    rir_coverage: sufficientSignal,
    nutrition_coverage: sufficientSignal,
    weight_trend: sufficientSignal,
    anthropometry: sufficientSignal,
    schedule_adherence: sufficientSignal,
  },
} satisfies ProgressSummary;

const diary = {
  diary_date: '2030-01-10',
  timezone: 'Europe/Moscow',
  meals: [],
  totals: {
    energy_kcal: '1450.0',
    protein_g: '96.0',
    fat_g: '48.0',
    carbs_g: '160.0',
    fiber_g: '18.0',
  },
  targets: {
    energy_kcal: '2100.0',
    protein_g: '140.0',
    fat_g: '70.0',
    carbs_g: '230.0',
  },
  remaining: {
    energy_kcal: '650.0',
    protein_g: '44.0',
    fat_g: '22.0',
    carbs_g: '70.0',
  },
  status: 'incomplete',
  status_is_explicit: false,
} as FoodDiaryDay;

const loggedEntry = {
  id: 1,
  diary_date: '2030-01-10',
  meal_type: 'breakfast',
  food_id: null,
  recipe_id: null,
  entry_kind: 'quick_add',
  logged_at: null,
  food_name: 'Овсяная каша',
  food_brand: null,
  amount: '1',
  amount_unit: 'serving',
  weight_g: null,
  nutrition_basis_kind: null,
  nutrition_basis_amount: null,
  nutrition_basis_unit: null,
  serving_amount: null,
  serving_unit: null,
  serving_weight_g: null,
  nutrition: diary.totals,
  created_at: '2030-01-10T08:00:00Z',
  updated_at: '2030-01-10T08:00:00Z',
} satisfies FoodDiaryEntry;

const loggedDiary = {
  ...diary,
  meals: [
    { meal_type: 'breakfast', entries: [loggedEntry], totals: diary.totals },
    { meal_type: 'lunch', entries: [], totals: diary.totals },
    { meal_type: 'dinner', entries: [], totals: diary.totals },
    { meal_type: 'snacks', entries: [], totals: diary.totals },
  ],
} satisfies FoodDiaryDay;

const diaryWithoutTargets = {
  ...loggedDiary,
  targets: null,
  remaining: null,
} satisfies FoodDiaryDay;

const partialDiary = {
  ...loggedDiary,
  totals: { ...diary.totals, protein_g: null },
  targets: { ...diary.targets!, protein_g: null },
  remaining: { ...diary.remaining!, protein_g: null },
} satisfies FoodDiaryDay;

function renderDashboard() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <FeedbackProvider>
        <TodayDashboard />
      </FeedbackProvider>
    </QueryClientProvider>,
  );
}

function CardioRequestHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Открыть cardio request
      </button>
      <TodayDashboard initialCardioOpen={open} />
    </>
  );
}

function auxiliaryResponse(
  path: string,
  options: {
    cardio?: Array<Record<string, unknown>>;
    week?: Array<Record<string, unknown>>;
    weeklyReviewAvailable?: boolean;
    comments?: Array<Record<string, unknown>>;
  } = {},
) {
  if (path === '/api/v1/workouts/session-rotation') {
    return Promise.resolve({ mode: 'calendar', status: 'disabled', days: [] });
  }
  if (path === '/api/v1/workouts/week') return Promise.resolve(options.week ?? []);
  if (path.startsWith('/api/v1/workouts/cardio?')) return Promise.resolve(options.cardio ?? []);
  if (path.startsWith('/api/v1/nutrition/hydration')) {
    return Promise.resolve({
      diary_date: '2030-01-10',
      timezone: 'Europe/Moscow',
      total_ml: 0,
      goal: null,
      progress_percent: null,
      entries: [],
      presets: [],
      last_logged_at: null,
      reminder_suppression_key: null,
      action_url: '/app?section=nutrition&date=2030-01-10&hydration=quick',
    });
  }
  if (path === '/api/v1/check-ins/weekly/current') {
    return Promise.resolve({
      week_start: '2030-01-07',
      week_end: '2030-01-13',
      submitted_on: '2030-01-10',
      timezone: 'Europe/Moscow',
      existing: options.weeklyReviewAvailable ? null : { id: 1 },
      summary: {},
    });
  }
  if (path.startsWith('/api/v1/check-ins/daily?')) {
    return Promise.resolve({
      local_date: '2030-01-10',
      today: '2030-01-10',
      timezone: 'Europe/Moscow',
      record: null,
    });
  }
  if (/\/api\/v1\/workouts\/\d+\/comments$/.test(path)) {
    return Promise.resolve(options.comments ?? []);
  }
  return undefined;
}

function useAvailableData({
  cardio = [],
  diaryDay = diary,
}: { cardio?: CardioSession[]; diaryDay?: FoodDiaryDay } = {}) {
  apiMock.mockImplementation((path: string) => {
    if (path === '/api/v1/workouts/today') return Promise.resolve(plannedWorkout);
    if (path.startsWith('/api/v1/workouts/progress/summary')) {
      return Promise.resolve(progressSummary);
    }
    if (path.startsWith('/api/v1/nutrition/diary')) return Promise.resolve(diaryDay);
    if (path === '/api/v1/workouts/42/start') {
      return Promise.resolve({ ...plannedWorkout, status: 'in_progress' });
    }
    const auxiliary = auxiliaryResponse(path, {
      cardio,
      week: [plannedWorkout],
    });
    if (auxiliary) return auxiliary;
    throw new Error(`Unexpected API path: ${path}`);
  });
}

describe('TodayDashboard', () => {
  beforeEach(() => {
    apiMock.mockReset();
    discardRevision.value = 0;
    authState.user.has_active_program = true;
    authState.user.profile.level = 'beginner';
    authState.user.profile.height_cm = 168;
    authState.user.profile.workouts_per_week = 3;
  });

  it('не возвращает snapshot после выхода, пока pagehide ожидал блокировку', async () => {
    localStorage.clear();
    useAvailableData();
    const original = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((path: string, ...args: unknown[]) =>
      path === '/api/v1/workouts/today'
        ? Promise.resolve({
            ...plannedWorkout,
            status: 'in_progress',
            exercises: plannedWorkout.exercises.map((exercise) => ({
              ...exercise,
              metric_type: 'strength',
            })),
          })
        : original(path, ...args),
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let finished!: () => void;
    const completed = new Promise<void>((resolve) => {
      finished = resolve;
    });
    const lock = vi
      .spyOn(crossContextCoordinator, 'run')
      .mockImplementation(async (_name, task) => {
        await gate;
        try {
          return await task();
        } finally {
          finished();
        }
      });
    try {
      renderDashboard();
      await screen.findByRole('button', { name: 'Продолжить тренировку' });
      fireEvent(window, new Event('pagehide'));
      await waitFor(() => expect(lock).toHaveBeenCalled());
      discardRevision.value += 1;
      clearSensitiveUserScopedStorage();
      release();
      await completed;
      expect(localStorage.getItem(activeWorkoutQueueKey(7, 42))).toBeNull();
    } finally {
      lock.mockRestore();
    }
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('loads a bounded desktop week without changing the selected day', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 900px)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    useAvailableData();
    const original = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((path: string, ...args: unknown[]) =>
      path.startsWith('/api/v1/workouts/schedule?') ? Promise.resolve([]) : original(path, ...args),
    );
    renderDashboard();
    const heading = await screen.findByRole('heading', { level: 1, name: /^Сегодня ·/ });
    const selectedLabel = heading.getAttribute('aria-label');
    fireEvent.click(screen.getByRole('button', { name: 'Следующая неделя' }));
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(([path]) => path.startsWith('/api/v1/workouts/schedule?')),
      ).toBe(true),
    );
    const request = apiMock.mock.calls.find(([path]) =>
      path.startsWith('/api/v1/workouts/schedule?'),
    )?.[0] as string;
    const params = new URL(request, 'http://localhost').searchParams;
    const start = Date.parse(`${params.get('date_from')}T00:00:00Z`);
    const end = Date.parse(`${params.get('date_to')}T00:00:00Z`);
    expect((end - start) / 86_400_000).toBe(6);
    expect(heading).toHaveAttribute('aria-label', selectedLabel);
    fireEvent.click(screen.getByRole('button', { name: 'Предыдущая неделя' }));
    expect(heading).toHaveAttribute('aria-label', selectedLabel);
  });

  it('keeps week navigation and retry available if the range request fails', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 900px)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    useAvailableData();
    const original = apiMock.getMockImplementation()!;
    let failRange = true;
    apiMock.mockImplementation((path: string, ...args: unknown[]) =>
      path.startsWith('/api/v1/workouts/schedule?')
        ? failRange
          ? Promise.reject(new Error('unavailable'))
          : Promise.resolve([])
        : original(path, ...args),
    );
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Следующая неделя' }));
    const retry = await screen.findByRole('button', { name: 'Обновить план' });
    expect(screen.getByRole('button', { name: 'Предыдущая неделя' })).toBeInTheDocument();
    failRange = false;
    fireEvent.click(retry);
    await waitForElementToBeRemoved(() => screen.queryByRole('button', { name: 'Обновить план' }));
  });

  it('shows the selected day from the requested week after navigation', async () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(min-width: 900px)',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    useAvailableData();
    const original = apiMock.getMockImplementation()!;
    apiMock.mockImplementation((path: string, ...args: unknown[]) => {
      if (!path.startsWith('/api/v1/workouts/schedule?')) return original(path, ...args);
      const date = new URL(path, 'http://localhost').searchParams.get('date_from');
      return Promise.resolve([{ ...plannedWorkout, scheduled_date: date, title: 'Будущий план' }]);
    });
    renderDashboard();
    fireEvent.click(await screen.findByRole('button', { name: 'Следующая неделя' }));
    await waitFor(() =>
      expect(
        apiMock.mock.calls.some(([path]) => path.startsWith('/api/v1/workouts/schedule?')),
      ).toBe(true),
    );
    const day = screen.getByRole('navigation', { name: 'Эта неделя' }).querySelector('ol button');
    expect(day).not.toBeNull();
    fireEvent.click(day!);
    expect(await screen.findByRole('heading', { name: 'Будущий план' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Предыдущая неделя' }));
    expect(screen.getByRole('heading', { name: 'Будущий план' })).toBeInTheDocument();
  });

  it('formats the day context in clear Russian', () => {
    expect(formatTodayHeading('2030-01-10')).toEqual({
      title: 'Сегодня · четверг, 10 января',
    });
    expect(formatNutritionDateLabel('2030-01-10', '2030-01-10')).toBe('сегодня');
    expect(formatNutritionDateLabel('2030-01-09', '2030-01-10')).toMatch(/9 января 2030/);
    expect(calendarWeek('2029-12-31')).toEqual([
      '2029-12-31',
      '2030-01-01',
      '2030-01-02',
      '2030-01-03',
      '2030-01-04',
      '2030-01-05',
      '2030-01-06',
    ]);
  });

  it('puts the real workout CTA first and shows compact nutrition and progress data', async () => {
    useAvailableData();
    renderDashboard();

    expect(await screen.findByRole('heading', { name: 'Силовая база' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Начать тренировку' })).toBeInTheDocument();
    expect(screen.getByText('Записей пока нет')).toBeInTheDocument();
    expect(screen.getByText('Вода пока не записана')).toBeInTheDocument();
    expect(screen.getByText(/последний вес 68,4 кг/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Добавить отметку' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Кардио$/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Активность за сегодня' })).not.toBeInTheDocument();
    expect(screen.queryByText('84%')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Начать тренировку' }));

    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/v1/workouts/42/start', { method: 'POST' }),
    );
    expect(await screen.findByText('Активная тренировка открыта')).toBeInTheDocument();
  });

  it('links an explicitly marked day to its own change action', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-01-10T12:00:00Z'));
    useAvailableData({ diaryDay: { ...diary, status: 'fasted', status_is_explicit: true } });
    renderDashboard();
    const nutrition = await screen.findByRole('region', { name: 'Питание на сегодня' });
    expect(nutrition).toHaveTextContent('Без приёмов пищи');
    expect(nutrition).not.toHaveTextContent('Записей пока нет');
    expect(screen.getByRole('link', { name: 'Изменить отметку' })).toHaveAttribute(
      'href',
      '/app?section=nutrition&date=2030-01-10&quick_add=food',
    );
  });

  it('shows recorded calories, macro targets and a mathematically valid remainder', async () => {
    useAvailableData({ diaryDay: loggedDiary });
    renderDashboard();

    const nutrition = await screen.findByRole('region', { name: 'Питание на сегодня' });
    expect(nutrition).toHaveTextContent('1450 / 2100 ккал');
    expect(nutrition).toHaveTextContent('Осталось 650 ккал');
    expect(nutrition).toHaveTextContent('Белок');
    expect(nutrition).toHaveTextContent('96 / 140 г');
    expect(nutrition).toHaveTextContent('48 / 70 г');
    expect(nutrition).toHaveTextContent('160 / 230 г');
    expect(nutrition).not.toHaveTextContent('Записей пока нет');
  });

  it('uses the dated target for future days without requesting a future diary or retaining the previous target', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-01-10T12:00:00Z'));
    useAvailableData({ diaryDay: loggedDiary });
    const fallback = apiMock.getMockImplementation()!;
    let resolveEmpty!: (value: unknown) => void;
    const emptyTarget = new Promise((resolve) => {
      resolveEmpty = resolve;
    });
    let resolveRefresh!: (value: unknown) => void;
    const refreshedTarget = new Promise((resolve) => {
      resolveRefresh = resolve;
    });
    let firstDayRequests = 0;
    apiMock.mockImplementation((path: string, ...args: unknown[]) => {
      if (path.endsWith('/targets/for-date?target_date=2030-01-11')) {
        firstDayRequests += 1;
        if (firstDayRequests > 1) return refreshedTarget;
        return Promise.resolve({
          date: '2030-01-11',
          origin: 'schedule',
          target: { calories: 2200, protein_g: 150, fat_g: 70, carbs_g: 242 },
        });
      }
      if (path.endsWith('/targets/for-date?target_date=2030-01-12')) return emptyTarget;
      return fallback(path, ...args);
    });
    renderDashboard();
    expect(await screen.findByRole('region', { name: 'Питание на сегодня' })).toHaveTextContent(
      '1450 / 2100 ккал',
    );
    const week = await screen.findByRole('navigation', { name: 'Эта неделя' });
    const days = week.querySelectorAll<HTMLButtonElement>('button.week-strip__day');
    fireEvent.click(days[2]!);
    await waitFor(() =>
      expect(apiMock).toHaveBeenCalledWith('/api/v1/nutrition/diary?diary_date=2030-01-09'),
    );
    expect(await screen.findByRole('region', { name: /Питание за/ })).toHaveTextContent(
      '1450 / 2100 ккал',
    );
    fireEvent.click(days[4]!);
    const future = await screen.findByRole('region', { name: /Цель на/ });
    expect(future).toHaveTextContent('2200 ккал');
    expect(future).toHaveTextContent('150 г');
    expect(future).toHaveTextContent('70 г');
    expect(future).toHaveTextContent('242 г');
    expect(future).toHaveTextContent('По программе');
    expect(future).not.toHaveTextContent('1450');
    expect(future).not.toHaveTextContent('Осталось');
    expect(future).not.toHaveTextContent('Без приёмов пищи');
    expect(future.querySelector('a')).toBeNull();
    expect(apiMock).not.toHaveBeenCalledWith('/api/v1/nutrition/diary?diary_date=2030-01-11');
    expect(apiMock).not.toHaveBeenCalledWith('/api/v1/nutrition/hydration?diary_date=2030-01-11');
    fireEvent.click(days[5]!);
    expect(screen.queryByRole('region', { name: /Цель на/ })).not.toBeInTheDocument();
    resolveEmpty({ date: '2030-01-12', origin: 'none', target: null });
    const empty = await screen.findByText('Цель на этот день не задана');
    expect(empty).toBeVisible();
    expect(empty.closest('section')).not.toHaveTextContent('0 ккал');
    expect(empty.closest('section')?.querySelector('a')).toBeNull();
    expect(apiMock).not.toHaveBeenCalledWith('/api/v1/nutrition/diary?diary_date=2030-01-12');
    fireEvent.click(days[4]!);
    expect(screen.queryByRole('region', { name: /Цель на/ })).not.toBeInTheDocument();
    resolveRefresh({
      date: '2030-01-11',
      origin: 'date',
      target: { calories: 2400, protein_g: 160, fat_g: 75, carbs_g: 250 },
    });
    expect(await screen.findByRole('region', { name: /Цель на/ })).toHaveTextContent('2400 ккал');
  });

  it('reports a future target error and retries the resolver', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-01-10T12:00:00Z'));
    useAvailableData();
    const fallback = apiMock.getMockImplementation()!;
    let attempts = 0;
    apiMock.mockImplementation((path: string, ...args: unknown[]) => {
      if (path.endsWith('/targets/for-date?target_date=2030-01-11')) {
        attempts += 1;
        return attempts === 1
          ? Promise.reject(new Error('offline'))
          : Promise.resolve({
              date: '2030-01-11',
              origin: 'base',
              target: { calories: 2000, protein_g: 150, fat_g: 70, carbs_g: 180 },
            });
      }
      return fallback(path, ...args);
    });
    renderDashboard();
    const week = await screen.findByRole('navigation', { name: 'Эта неделя' });
    fireEvent.click(week.querySelectorAll<HTMLButtonElement>('button.week-strip__day')[4]!);
    expect(await screen.findByRole('alert')).toHaveTextContent('Цель питания временно недоступна');
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('region', { name: /Цель на/ })).toHaveTextContent('2000 ккал');
    expect(attempts).toBe(2);
  });

  it('does not turn missing targets or macro values into zeros', async () => {
    useAvailableData({ diaryDay: diaryWithoutTargets });
    renderDashboard();

    const withoutTargets = await screen.findByRole('region', { name: 'Питание на сегодня' });
    expect(withoutTargets).toHaveTextContent('1 450 ккал');
    expect(withoutTargets).not.toHaveTextContent('/ 2100 ккал');
    expect(withoutTargets).not.toHaveTextContent('Осталось');

    cleanup();
    useAvailableData({ diaryDay: partialDiary });
    renderDashboard();

    const partial = await screen.findByRole('region', { name: 'Питание на сегодня' });
    expect(partial).toHaveTextContent('Белок');
    expect(partial).toHaveTextContent('— г');
    expect(partial).not.toHaveTextContent('0 / 0 г');
  });

  it('shows only completed cardio as a compact activity fact', async () => {
    const today = dateInputValue(new Date(), 'Europe/Moscow');
    const completedCardio: CardioSession = {
      activity_type: 'walking',
      duration_minutes: 30,
      distance_km: null,
      average_heart_rate_bpm: null,
      heart_rate_zone: null,
      note: 'Фактический результат',
      scheduled_at: `${today}T09:00:00+03:00`,
      status: 'completed',
      id: 659,
      source: 'manual',
      completed_at: `${today}T09:30:00+03:00`,
      created_at: `${today}T08:00:00+03:00`,
      updated_at: `${today}T09:30:00+03:00`,
    };
    useAvailableData({ cardio: [completedCardio] });
    renderDashboard();

    const activity = await screen.findByRole('region', { name: 'Активность за сегодня' });
    expect(activity).toHaveTextContent('Кардио · ходьба · 30 мин');
    expect(activity).toHaveTextContent('Открыть кардио');
    expect(screen.getByRole('link', { name: 'Открыть прогресс' })).toHaveAttribute(
      'href',
      '/app?section=progress',
    );
  });

  it('opens cardio when the quick-action intent arrives while Today is already mounted', async () => {
    useAvailableData();
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <FeedbackProvider>
          <CardioRequestHarness />
        </FeedbackProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('heading', { name: 'Силовая база' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Кардио$/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Открыть cardio request' }));

    expect(await screen.findByRole('heading', { name: /^Кардио$/ })).toBeInTheDocument();
  });

  it.each([
    ['cardio', { initialCardioOpen: true }, 'Длительность, мин'],
    ['wellbeing', { initialWellbeingOpen: true }, 'Сколько спали, часов'],
  ] as const)(
    'prioritizes %s over the completed workout on mount and re-entry',
    async (_, props, label) => {
      useAvailableData({ diaryDay: loggedDiary });
      const original = apiMock.getMockImplementation()!;
      const completed = { ...plannedWorkout, status: 'completed' };
      apiMock.mockImplementation((path: string) =>
        path === '/api/v1/workouts/today' ? Promise.resolve(completed) : original(path),
      );
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const dashboard = (open: boolean) => (
        <QueryClientProvider client={client}>
          <FeedbackProvider>
            <TodayDashboard {...(open ? props : {})} />
          </FeedbackProvider>
        </QueryClientProvider>
      );
      const { rerender, unmount } = render(dashboard(true));
      expect(await screen.findByRole('heading', { name: 'Тренировка завершена' })).toBeVisible();
      expect(await screen.findByLabelText(label)).toBeVisible();
      expect(screen.queryByText('Итог тренировки')).toBeNull();
      rerender(dashboard(false));
      expect(screen.queryByLabelText(label)).toBeNull();
      expect(screen.getByRole('link', { name: 'Посмотреть итог' })).toHaveAttribute(
        'href',
        expect.stringContaining('workout_id=42'),
      );
      rerender(dashboard(true));
      expect(await screen.findByLabelText(label)).toBeVisible();
      unmount();

      // A normal visit still opens the summary, even with cached workout data.
      const visit = render(dashboard(false));
      expect(await screen.findByText('Итог тренировки')).toBeVisible();
      visit.rerender(dashboard(true));
      expect(await screen.findByLabelText(label)).toBeVisible();
      visit.rerender(dashboard(false));
      expect(screen.queryByText('Итог тренировки')).toBeNull();
    },
  );

  it('keeps the dashboard when the completed workout arrives after cancelling a quick action', async () => {
    useAvailableData({ diaryDay: loggedDiary });
    const original = apiMock.getMockImplementation()!;
    let resolveWorkout!: (workout: Workout) => void;
    const pending = new Promise<Workout>((resolve) => {
      resolveWorkout = resolve;
    });
    apiMock.mockImplementation((path: string) =>
      path === '/api/v1/workouts/today' ? pending : original(path),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const dashboard = (open: boolean) => (
      <QueryClientProvider client={client}>
        <FeedbackProvider>
          <TodayDashboard initialWellbeingOpen={open} />
        </FeedbackProvider>
      </QueryClientProvider>
    );
    const view = render(dashboard(true));
    expect(await screen.findByLabelText('Сколько спали, часов')).toBeVisible();
    view.rerender(dashboard(false));
    resolveWorkout({ ...plannedWorkout, status: 'completed' });
    expect(await screen.findByRole('link', { name: 'Посмотреть итог' })).toBeVisible();
    expect(screen.queryByText('Итог тренировки')).toBeNull();
  });

  it.each(['cardio', 'start', 'rotation'])(
    'a late %s response does not close the next form',
    async (action) => {
      useAvailableData();
      const original = apiMock.getMockImplementation()!;
      const endpoint = {
        cardio: '/api/v1/workouts/cardio',
        start: '/api/v1/workouts/42/start',
        rotation: '/api/v1/workouts/session-rotation/start',
      }[action]!;
      let finish!: () => void;
      const pending = new Promise<void>((resolve) => {
        finish = resolve;
      });
      apiMock.mockImplementation((path: string) => {
        if (action === 'rotation' && path === '/api/v1/workouts/session-rotation') {
          return Promise.resolve({
            mode: 'rotation',
            status: 'ready',
            current: { day_number: 1, title: 'Грудь и трицепс' },
            default_plan_week: 1,
            duration_weeks: 3,
            days: [],
          });
        }
        return path === endpoint
          ? pending.then(() => ({ ...plannedWorkout, status: 'in_progress' }))
          : original(path);
      });
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const dashboard = (wellbeing: boolean) => (
        <QueryClientProvider client={client}>
          <FeedbackProvider>
            <TodayDashboard
              initialCardioOpen={!wellbeing && action === 'cardio'}
              initialWellbeingOpen={wellbeing}
            />
          </FeedbackProvider>
        </QueryClientProvider>
      );
      const view = render(dashboard(false));
      if (action === 'cardio') {
        fireEvent.change(await screen.findByLabelText('Длительность, мин'), {
          target: { value: '22' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Сохранить кардио' }));
      } else {
        fireEvent.click(await screen.findByRole('button', { name: 'Начать тренировку' }));
      }
      await waitFor(() => expect(client.isMutating()).toBe(1));
      navigateMock.mockClear();
      view.rerender(dashboard(true));
      const sleep = await screen.findByLabelText('Сколько спали, часов');
      fireEvent.change(sleep, { target: { value: '7,5' } });
      finish();
      await waitFor(() => expect(client.isMutating()).toBe(0));
      expect(navigateMock).not.toHaveBeenCalled();
      expect(sleep).toBeVisible();
      expect(sleep).toHaveValue('7,5');
      expect(apiMock.mock.calls.filter(([path]) => path === endpoint)).toHaveLength(1);
    },
  );

  it('announces the nutrition loading state from the live status element', async () => {
    apiMock.mockImplementation((path: string) => {
      if (path === '/api/v1/workouts/today') return Promise.resolve(plannedWorkout);
      if (path.startsWith('/api/v1/workouts/progress/summary')) {
        return Promise.resolve(progressSummary);
      }
      if (path.startsWith('/api/v1/nutrition/diary')) return new Promise(() => undefined);
      const auxiliary = auxiliaryResponse(path, { week: [plannedWorkout] });
      if (auxiliary) return auxiliary;
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderDashboard();

    expect(await screen.findByRole('status', { name: 'Загружаем питание' })).toBeInTheDocument();
  });

  it('keeps the workout usable when the nutrition request fails', async () => {
    useAvailableData();
    apiMock.mockImplementation((path: string) => {
      if (path === '/api/v1/workouts/today') return Promise.resolve(plannedWorkout);
      if (path.startsWith('/api/v1/workouts/progress/summary')) {
        return Promise.resolve(progressSummary);
      }
      if (path.startsWith('/api/v1/nutrition/diary')) {
        return Promise.reject(new ApiError('Нет соединения', 0));
      }
      const auxiliary = auxiliaryResponse(path, { week: [plannedWorkout] });
      if (auxiliary) return auxiliary;
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderDashboard();

    expect(await screen.findByRole('button', { name: 'Начать тренировку' })).toBeInTheDocument();
    expect(await screen.findByText('Сводка питания временно недоступна')).toBeInTheDocument();
    expect(screen.getByText(/последний вес 68,4 кг/)).toBeInTheDocument();
  });

  it('shows a completed state without invented duration or volume', async () => {
    apiMock.mockImplementation((path: string) => {
      if (path === '/api/v1/workouts/today') {
        return Promise.reject(new ApiError('На сегодня тренировка не назначена', 404));
      }
      if (path.startsWith('/api/v1/workouts/progress/summary')) {
        const currentDate = dateInputValue(new Date(), 'Europe/Moscow');
        return Promise.resolve({
          ...progressSummary,
          period_end: currentDate,
          training: {
            ...progressSummary.training,
            last_completed_workout_on: currentDate,
            next_workout: null,
          },
        });
      }
      if (path.startsWith('/api/v1/nutrition/diary')) return Promise.resolve(diary);
      const auxiliary = auxiliaryResponse(path, {
        week: [
          {
            ...plannedWorkout,
            scheduled_date: dateInputValue(new Date(), 'Europe/Moscow'),
            status: 'completed',
          },
        ],
      });
      if (auxiliary) return auxiliary;
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderDashboard();

    expect(
      await screen.findByRole('heading', { name: 'Тренировка завершена' }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/длительность тренировки/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/объём/i)).not.toBeInTheDocument();
  });

  it('shows a factual rest day and the nearest planned workout', async () => {
    apiMock.mockImplementation((path: string) => {
      if (path === '/api/v1/workouts/today') {
        return Promise.reject(new ApiError('На сегодня тренировка не назначена', 404));
      }
      if (path.startsWith('/api/v1/workouts/progress/summary')) {
        return Promise.resolve({
          ...progressSummary,
          training: {
            ...progressSummary.training,
            last_completed_workout_on: '2030-01-08',
            next_workout: {
              id: 55,
              scheduled_date: '2030-01-12',
              scheduled_time: '19:00:00',
              title: 'Верх тела',
              status: 'planned',
            },
          },
        });
      }
      if (path.startsWith('/api/v1/nutrition/diary')) return Promise.resolve(diary);
      const auxiliary = auxiliaryResponse(path);
      if (auxiliary) return auxiliary;
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderDashboard();

    expect(await screen.findByRole('heading', { name: 'День восстановления' })).toBeInTheDocument();
    expect(document.querySelector('.ui-semantic-artwork--current-action')).not.toBeInTheDocument();
    expect(screen.getByText(/Ближайшая .*Верх тела/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Добавить питание' })).toHaveAttribute(
      'href',
      '/app?section=nutrition',
    );
    expect(screen.queryByRole('link', { name: 'Открыть дневник питания' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Добавить активность' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Сон и настроение' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Кардио$/ })).not.toBeInTheDocument();
  });

  it('keeps the card clickable without repeating the visible result CTA', async () => {
    const today = dateInputValue(new Date(), 'Europe/Moscow');
    apiMock.mockImplementation((path: string) => {
      if (path === '/api/v1/workouts/today') {
        return Promise.reject(new ApiError('На сегодня тренировка не назначена', 404));
      }
      if (path.startsWith('/api/v1/workouts/progress/summary')) {
        return Promise.resolve({
          ...progressSummary,
          period_end: today,
          training: {
            ...progressSummary.training,
            last_completed_workout_on: today,
            next_workout: null,
          },
        });
      }
      if (path.startsWith('/api/v1/nutrition/diary')) return Promise.resolve(loggedDiary);
      const auxiliary = auxiliaryResponse(path, {
        week: [{ ...plannedWorkout, scheduled_date: today, status: 'completed' }],
      });
      if (auxiliary) return auxiliary;
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderDashboard();

    expect(await screen.findByRole('link', { name: 'Посмотреть итог' })).toBeVisible();
    const cardLink = screen.getByRole('link', { name: 'Открыть прогресс' });
    expect(cardLink).toHaveAttribute('href', '/app?section=progress');
    expect(cardLink.querySelector('.sr-only')).toHaveTextContent('Открыть прогресс');
    expect(screen.getAllByRole('link', { name: 'Посмотреть итог' })).toHaveLength(1);
  });

  it('guides a new user to the profile prerequisite before a program', async () => {
    authState.user.has_active_program = false;
    authState.user.profile.level = null;
    authState.user.profile.height_cm = null;
    authState.user.profile.workouts_per_week = null;
    apiMock.mockImplementation((path: string) => {
      if (path === '/api/v1/workouts/today') {
        return Promise.reject(new ApiError('На сегодня тренировка не назначена', 404));
      }
      if (path.startsWith('/api/v1/workouts/progress/summary')) {
        return Promise.resolve({
          ...progressSummary,
          body: { ...progressSummary.body, latest_measurement: null, trends: [] },
          adherence: {
            ...progressSummary.adherence,
            overall_percent: null,
            included_components: [],
          },
          training: {
            ...progressSummary.training,
            completed_workouts: 0,
            next_workout: null,
          },
        });
      }
      if (path.startsWith('/api/v1/nutrition/diary')) {
        return Promise.resolve({ ...diary, targets: null, remaining: null });
      }
      const auxiliary = auxiliaryResponse(path);
      if (auxiliary) return auxiliary;
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderDashboard();

    expect(
      await screen.findByRole('heading', { name: 'Ваша первая программа' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Подобрать программу' })).toHaveAttribute(
      'href',
      '/app?section=programs&start=match',
    );
    expect(screen.getByRole('link', { name: 'Подобрать программу' })).toHaveClass('button-link');
    expect(screen.queryByRole('link', { name: 'Посмотреть программы' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Создать свою программу' })).not.toBeInTheDocument();
    expect(screen.queryByText('Сделайте рекомендации точнее')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Записать питание' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Добавить активность' })).not.toBeInTheDocument();
    expect(screen.getByText('Появится после первых тренировок и замеров')).toBeInTheDocument();
  });

  it('shows a compact week with honest workout links and textual states', async () => {
    const today = dateInputValue(new Date(), 'Europe/Moscow');
    const days = calendarWeek(today);
    const friday = days[4];
    const pastDay = days
      .slice()
      .reverse()
      .find((day) => day < today);
    const futureDay = days.find((day) => day > today);
    const cardioDay = days.find(
      (day) => day !== today && day !== pastDay && day !== futureDay && day !== friday,
    );
    apiMock.mockImplementation((path: string) => {
      if (path === '/api/v1/workouts/today') return Promise.resolve(plannedWorkout);
      if (path.startsWith('/api/v1/workouts/progress/summary')) {
        return Promise.resolve(progressSummary);
      }
      if (path.startsWith('/api/v1/nutrition/diary')) return Promise.resolve(diary);
      const auxiliary = auxiliaryResponse(path, {
        cardio: cardioDay
          ? [
              {
                id: 91,
                activity_type: 'running',
                duration_minutes: 30,
                scheduled_at: `${cardioDay}T12:00:00Z`,
                status: 'planned',
                source: 'manual',
                created_at: `${cardioDay}T09:00:00Z`,
                updated_at: `${cardioDay}T09:00:00Z`,
              },
            ]
          : [],
        week: [
          {
            ...plannedWorkout,
            id: 31,
            scheduled_date: pastDay ?? today,
            status: 'completed',
          },
          ...(futureDay
            ? [{ ...plannedWorkout, id: 32, scheduled_date: futureDay, status: 'planned' }]
            : []),
          { ...plannedWorkout, id: 33, scheduled_date: friday, status: 'skipped' },
        ],
      });
      if (auxiliary) return auxiliary;
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderDashboard();

    const weekRegion = await screen.findByRole('navigation', { name: 'Эта неделя' });
    fireEvent.click(screen.getByText('Обозначения').closest('summary')!);
    const legend = screen.getByRole('list', { name: 'Обозначения недели' });
    expect(legend).toHaveTextContent('Силовая');
    expect(legend).toHaveTextContent('Кардио');
    expect(legend).toHaveTextContent('Отдых');
    await screen.findByLabelText(/Выполнено/i);
    const currentDay = weekRegion.querySelector('[aria-current="date"]');
    expect(currentDay).toHaveAttribute('aria-current', 'date');
    expect(currentDay).toHaveAccessibleName(/сегодня/i);
    expect(currentDay).not.toHaveTextContent(/сегодня/i);
    if (pastDay) {
      const pastButton = screen.getByRole('button', { name: /Выполнено/i });
      fireEvent.click(pastButton);
      expect(await screen.findByRole('heading', { name: 'Силовая база' })).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Открыть тренировку' })).toHaveAttribute(
        'href',
        '/app?section=progress&workout_id=31',
      );
      expect(pastButton).toHaveAttribute('aria-pressed', 'true');
    }
    if (futureDay) {
      expect(screen.getByRole('button', { name: /Предстоит тренировка/i })).toBeVisible();
    }
    if (cardioDay) {
      expect(
        screen.getByRole('button', {
          name: new RegExp(`${Number(cardioDay.slice(-2))}.*Кардио`),
        }),
      ).toBeVisible();
    }
  });

  it('uses weekly review and trainer feedback only when they outrank a rest-day action', async () => {
    const today = dateInputValue(new Date(), 'Europe/Moscow');
    apiMock.mockImplementation((path: string) => {
      if (path === '/api/v1/workouts/today') {
        return Promise.reject(new ApiError('На сегодня тренировка не назначена', 404));
      }
      if (path.startsWith('/api/v1/workouts/progress/summary')) {
        return Promise.resolve({
          ...progressSummary,
          training: { ...progressSummary.training, last_completed_workout_on: today },
        });
      }
      if (path.startsWith('/api/v1/nutrition/diary')) return Promise.resolve(diary);
      const auxiliary = auxiliaryResponse(path, {
        weeklyReviewAvailable: true,
        week: [{ ...plannedWorkout, scheduled_date: today, status: 'completed' }],
        comments: [
          {
            id: 9,
            workout_id: 42,
            body: 'Сохрани спокойный темп в следующей тренировке.',
            created_at: '2030-01-10T12:00:00Z',
          },
        ],
      });
      if (auxiliary) return auxiliary;
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderDashboard();

    expect(
      await screen.findByRole('heading', { name: 'Тренировка завершена' }),
    ).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Открыть комментарий' })).toHaveAttribute(
      'href',
      '/app?section=progress&workout_id=42&comment_id=9',
    );
    expect(screen.getByRole('link', { name: 'Пройти короткую проверку' })).toHaveClass(
      'secondary-link',
    );
  });

  it('uses the server calendar when the profile has no timezone', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-01-09T21:30:00Z'));
    const timezone = authState.user.profile.timezone;
    authState.user.profile.timezone = '';
    try {
      useAvailableData();
      renderDashboard();
      expect(
        await screen.findByRole('heading', { name: 'Сегодня · четверг, 10 января' }),
      ).toBeInTheDocument();
      fireEvent.click(await screen.findByRole('button', { name: 'Упражнения и время' }));
      expect(await screen.findByRole('button', { name: 'Адаптировать тренировку' })).toBeVisible();
    } finally {
      authState.user.profile.timezone = timezone;
    }
  });

  it('refreshes date-sensitive context after returning across the local midnight', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2030-01-06T20:59:30.000Z'));
    let serverDay = '2030-01-06';

    apiMock.mockImplementation((path: string) => {
      const dayWorkout = {
        ...plannedWorkout,
        scheduled_date: serverDay,
        title: serverDay === '2030-01-06' ? 'Воскресная тренировка' : 'Понедельничная тренировка',
      };
      if (path === '/api/v1/workouts/today') return Promise.resolve(dayWorkout);
      if (path === '/api/v1/workouts/week') return Promise.resolve([dayWorkout]);
      if (path.startsWith('/api/v1/workouts/progress/summary')) {
        return Promise.resolve({
          ...progressSummary,
          period_end: serverDay,
          training: {
            ...progressSummary.training,
            last_completed_workout_on: null,
            next_workout: null,
          },
        });
      }
      if (path.startsWith('/api/v1/nutrition/diary')) {
        return Promise.resolve({ ...diary, diary_date: serverDay });
      }
      const auxiliary = auxiliaryResponse(path, { week: [dayWorkout] });
      if (auxiliary) return auxiliary;
      throw new Error(`Unexpected API path: ${path}`);
    });
    renderDashboard();

    expect(
      await screen.findByRole('heading', { name: 'Воскресная тренировка' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Сегодня · воскресенье, 6 января' }),
    ).toBeInTheDocument();

    serverDay = '2030-01-07';
    vi.setSystemTime(new Date('2030-01-06T21:00:30.000Z'));
    fireEvent(document, new Event('visibilitychange'));

    expect(
      await screen.findByRole('heading', { name: 'Понедельничная тренировка' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Сегодня · понедельник, 7 января' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /7 января, сегодня.*Силовая, Запланировано/i }),
    ).toHaveAttribute('aria-current', 'date');
    expect(apiMock.mock.calls.filter(([path]) => path === '/api/v1/workouts/week')).toHaveLength(2);
  });
});
