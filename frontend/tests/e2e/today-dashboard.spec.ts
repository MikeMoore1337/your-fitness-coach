import { expect, test, type Page } from '@playwright/test';
import { emptyHydrationDay, installPlatformApi } from './fixtures/platform-api';
import { expectNoHorizontalOverflow } from './fixtures/mobile-tma';

const captureLandingProductProofs =
  (
    globalThis as typeof globalThis & {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.YFC_CAPTURE_LANDING_PRODUCT_PROOFS === '1';
const captureTask116Proofs =
  (
    globalThis as typeof globalThis & {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.YFC_CAPTURE_TASK_116_PROOFS === '1';

type DashboardState = {
  workout?: 'planned' | 'in_progress' | 'completed' | 'none';
  missedWorkout?: boolean;
  activeProgram?: boolean;
  incompleteProfile?: boolean;
  failNutrition?: boolean;
  nutritionConfirmed?: boolean;
  weeklyMeasurement?: boolean;
  failProgress?: boolean;
  weeklyReviewAvailable?: boolean;
  trainerComment?: boolean;
};

function todayInMoscow(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Moscow',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(value: string, days: number): string {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function mockDashboard(page: Page, state: DashboardState = {}) {
  const today = todayInMoscow();
  let workoutStatus = state.workout ?? 'planned';
  const activeProgram = state.activeProgram ?? true;
  const workout = () => ({
    id: 42,
    scheduled_date: today,
    scheduled_time: '18:30:00',
    title: 'Силовая база',
    status: workoutStatus,
    day_number: 2,
    week_number: 1,
    started_at: workoutStatus === 'in_progress' ? `${today}T10:00:00` : null,
    completed_at: null,
    exercises: [
      {
        id: 101,
        exercise_id: 11,
        metric_type: 'strength',
        exercise_title: 'Приседания',
        sort_order: 1,
        prescribed_sets: 2,
        prescribed_reps: '8-10',
        rest_seconds: 90,
        notes: null,
        has_guide: false,
        sets: [1, 2].map((setNumber) => ({
          id: 200 + setNumber,
          set_number: setNumber,
          actual_reps: setNumber === 1 && workoutStatus === 'in_progress' ? 8 : null,
          actual_weight: setNumber === 1 && workoutStatus === 'in_progress' ? 50 : null,
          is_completed: setNumber === 1 && workoutStatus === 'in_progress',
          version: 1,
        })),
      },
    ],
  });

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path.endsWith('/public/config')) {
      return route.fulfill({
        json: { app_env: 'dev', enable_dev_auth: true, telegram_bot_username: '' },
      });
    }
    if (path.endsWith('/auth/refresh')) {
      return route.fulfill({ status: 401, json: { detail: 'No refresh cookie' } });
    }
    if (path.endsWith('/auth/dev-login')) {
      return route.fulfill({ json: { access_token: 'test-token', token_type: 'bearer' } });
    }
    if (path.endsWith('/me')) {
      return route.fulfill({
        json: {
          id: 7,
          first_name: 'Анна',
          is_coach: false,
          is_admin: false,
          has_active_program: activeProgram,
          has_workout_history: state.workout === 'completed',
          onboarding: { status: 'complete', required_fields: ['goal'], missing_fields: [] },
          profile: {
            full_name: 'Анна Петрова',
            goal: 'maintenance',
            level: state.incompleteProfile ? null : 'beginner',
            height_cm: state.incompleteProfile ? null : 168,
            workouts_per_week: state.incompleteProfile ? null : 3,
            timezone: 'Europe/Moscow',
            kbju: null,
          },
          trainer: null,
        },
      });
    }
    if (path.endsWith('/workouts/session-rotation')) {
      return route.fulfill({ json: { mode: 'calendar', status: 'disabled', days: [] } });
    }
    if (path.endsWith('/workouts/today')) {
      if (workoutStatus === 'completed' || workoutStatus === 'none') {
        return route.fulfill({
          status: 404,
          json: { detail: 'На сегодня тренировка не назначена' },
        });
      }
      return route.fulfill({ json: workout() });
    }
    if (path.endsWith('/workouts/week')) {
      if (!activeProgram) return route.fulfill({ json: [] });
      if (workoutStatus === 'none') {
        return route.fulfill({
          json: [
            {
              ...workout(),
              id: 55,
              scheduled_date: addDays(today, 2),
              status: 'planned',
              title: 'Верх тела',
            },
          ],
        });
      }
      return route.fulfill({ json: [{ ...workout(), status: workoutStatus }] });
    }
    if (path.endsWith('/workouts/recovery')) {
      return route.fulfill({
        json: state.missedWorkout
          ? {
              status: 'missed',
              missed_workouts: [
                {
                  id: 77,
                  scheduled_date: addDays(today, -1),
                  scheduled_time: '18:30:00',
                  title: 'Силовая база',
                  status: 'missed',
                  day_number: 2,
                  week_number: 1,
                },
              ],
              next_workout: null,
              paused_program_id: null,
              paused_program_title: null,
            }
          : {
              status: 'clear',
              missed_workouts: [],
              next_workout: null,
              paused_program_id: null,
              paused_program_title: null,
            },
      });
    }
    if (path.endsWith('/workouts/42/start')) {
      workoutStatus = 'in_progress';
      return route.fulfill({ json: workout() });
    }
    if (path.endsWith('/workouts/42/finish')) {
      workoutStatus = 'completed';
      return route.fulfill({ json: workout() });
    }
    if (path.endsWith('/workouts/progress/summary')) {
      if (state.failProgress) return route.abort('failed');
      return route.fulfill({
        json: {
          user_id: 7,
          period_days: 30,
          period_start: addDays(today, -29),
          period_end: today,
          training: {
            planned_workouts: 8,
            completed_workouts: 7,
            frequency_per_week: 1.63,
            volume_kg: 12400,
            new_personal_records: 1,
            last_completed_workout_on: workoutStatus === 'completed' ? today : addDays(today, -2),
            next_workout:
              workoutStatus === 'none'
                ? {
                    id: 55,
                    scheduled_date: addDays(today, 2),
                    scheduled_time: '19:00:00',
                    title: 'Верх тела',
                    status: 'planned',
                  }
                : null,
          },
          nutrition: {
            visible: true,
            logged_days: 20,
            adherence_evaluated_days: 20,
            average_calories: 1980,
            target_calories: 2100,
            average_protein_g: 130,
            target_protein_g: 140,
            target_effective_on: addDays(today, -40),
          },
          body: {
            latest_measurement: { measured_on: addDays(today, -1), weight_kg: 68.4 },
            trends: [
              {
                metric: 'weight_kg',
                first_value: 69.1,
                latest_value: 68.4,
                change: -0.7,
                first_measured_on: addDays(today, -25),
                latest_measured_on: addDays(today, -1),
                point_count: 4,
                span_days: 24,
                interpretation_status: 'available',
                points: [],
              },
            ],
            priority: null,
            guidance: {},
          },
          adherence: {
            formula_version: 'adherence-v1',
            overall_percent: 84,
            included_components: ['workouts', 'calories', 'protein'],
            workouts: {},
            cardio: {},
            calories: {},
            protein: {},
          },
          data_sufficiency: {},
        },
      });
    }
    if (path.endsWith('/check-ins/weekly/current')) {
      return route.fulfill({
        json: {
          week_start: addDays(today, -3),
          week_end: addDays(today, 3),
          submitted_on: today,
          timezone: 'Europe/Moscow',
          existing: state.weeklyReviewAvailable ? null : { id: 1 },
          progress_action: state.weeklyMeasurement
            ? {
                kind: 'measurement',
                status: 'available',
                target: 'body',
                reason: 'weight_trend_insufficient',
                title: 'Добавить замер',
                detail: 'Добавьте повторный замер веса.',
                completed_at: null,
              }
            : undefined,
          summary: {
            training: { completed_workouts: 0, planned_workouts: 1 },
            nutrition: { logged_days: 0 },
            progression: { new_personal_records: 0 },
            weight_trend: null,
          },
        },
      });
    }
    if (/\/workouts\/\d+\/comments$/.test(path)) {
      return route.fulfill({
        json: state.trainerComment
          ? [
              {
                id: 9,
                workout_id: 42,
                body: 'Сохрани спокойный темп в следующей тренировке.',
                created_at: `${today}T12:00:00Z`,
              },
            ]
          : [],
      });
    }
    if (path.endsWith('/nutrition/hydration')) {
      return route.fulfill({ json: emptyHydrationDay(today) });
    }
    if (path.endsWith('/nutrition/diary')) {
      if (state.failNutrition) return route.abort('failed');
      return route.fulfill({
        json: {
          diary_date: today,
          timezone: 'Europe/Moscow',
          meals: [],
          status_is_explicit: state.nutritionConfirmed ?? false,
          totals: {
            energy_kcal: '1450',
            protein_g: '96',
            fat_g: '48',
            carbs_g: '160',
            fiber_g: '18',
          },
          targets: {
            energy_kcal: '2100',
            protein_g: '140',
            fat_g: '70',
            carbs_g: '230',
          },
          remaining: {
            energy_kcal: '650',
            protein_g: '44',
            fat_g: '22',
            carbs_g: '70',
          },
        },
      });
    }
    return route.fulfill({ json: [] });
  });
}

async function openDashboard(page: Page) {
  await page.goto('/app');
  await page.getByRole('button', { name: 'Клиент' }).click();
  await expect(page.getByRole('heading', { name: /^Сегодня ·/ })).toBeVisible();
}

test('rotation confirms a skip and restores the previous place in the queue', async ({ page }) => {
  await mockDashboard(page, { workout: 'none' });
  const days = [
    { day_number: 1, title: 'Грудь и трицепс', from_template: false },
    { day_number: 2, title: 'Спина и бицепс', from_template: false },
  ];
  let skipped = false;
  await page.route('**/api/v1/workouts/session-rotation**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = route.request().method() === 'POST' ? route.request().postDataJSON() : null;
    if (path.endsWith('/skip')) {
      expect(body).toMatchObject({ expected_cursor: 'a'.repeat(64), expected_day_number: 1 });
      skipped = true;
    }
    if (path.endsWith('/undo-skip')) {
      expect(body).toMatchObject({ expected_cursor: 'b'.repeat(64), workout_id: 15 });
      skipped = false;
    }
    await route.fulfill({
      json: {
        mode: 'rotation',
        status: 'ready',
        program_id: 7,
        revision_number: 2,
        cursor: (skipped ? 'b' : 'a').repeat(64),
        duration_weeks: 8,
        default_plan_week: 1,
        current: days[skipped ? 1 : 0],
        next: days[skipped ? 0 : 1],
        days,
        undo_skip_workout_id: skipped ? 15 : null,
      },
    });
  });
  await openDashboard(page);
  await expect(page.getByRole('heading', { name: 'Грудь и трицепс' })).toBeVisible();
  await page.getByRole('button', { name: 'Пропустить тренировку' }).click();
  const confirmation = page.getByRole('dialog');
  await expect(confirmation).toContainText('Спина и бицепс');
  await confirmation.getByRole('button', { name: 'Пропустить' }).click();
  await expect(page.getByRole('heading', { name: 'Спина и бицепс' })).toBeVisible();
  await page.getByRole('button', { name: 'Вернуть пропущенную тренировку' }).click();
  await expect(page.getByRole('heading', { name: 'Грудь и трицепс' })).toBeVisible();

  for (const width of [320, 360, 393, 430, 1440]) {
    await page.setViewportSize({ width, height: 852 });
    for (const theme of ['dark', 'light'] as const) {
      await page.evaluate((value) => localStorage.setItem('app-theme', value), theme);
      await page.reload();
      await expect(page.getByRole('heading', { name: 'Грудь и трицепс' })).toBeVisible();
      await expectNoHorizontalOverflow(page);
    }
  }
});

test('rotation remains available in simulated standalone PWA', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      const result = original(query);
      if (query === '(display-mode: standalone)')
        Object.defineProperty(result, 'matches', { value: true });
      return result;
    };
  });
  await mockDashboard(page, { workout: 'none' });
  await page.route('**/api/v1/workouts/session-rotation', async (route) => {
    const day = { day_number: 1, title: 'Грудь и трицепс', from_template: false };
    await route.fulfill({
      json: {
        mode: 'rotation',
        status: 'ready',
        program_id: 7,
        revision_number: 2,
        cursor: 'a'.repeat(64),
        duration_weeks: 8,
        default_plan_week: 1,
        current: day,
        next: day,
        days: [day],
      },
    });
  });
  await openDashboard(page);
  expect(await page.evaluate(() => matchMedia('(display-mode: standalone)').matches)).toBe(true);
  await expect(page.getByRole('heading', { name: 'Грудь и трицепс' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Начать тренировку' })).toBeEnabled();
  await expectNoHorizontalOverflow(page);
  if (process.env.YFC_CAPTURE_1204 === '1') {
    await page.addStyleTag({
      content:
        '*, *::before, *::after { transition: none !important; animation: none !important; }',
    });
    for (const theme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme);
      await page.waitForTimeout(400);
      await page.screenshot({
        path: `../.artifacts/tasks/1204/evidence/after-matrix/${testInfo.project.name}-${theme}-393-25-pwa.png`,
        fullPage: true,
        animations: 'disabled',
      });
    }
  }
});

test('Today Cardio keeps a uniform frame and validation guard after the top rail removal', async ({
  page,
}, testInfo) => {
  await installPlatformApi(page, { browserSession: true, cardioState: 'completed' });

  for (const width of [320, 360, 390, 393, 430, 1440]) {
    for (const theme of ['dark', 'light'] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.goto('/app?section=today&cardio=1');
      await page.evaluate(
        (selectedTheme) => localStorage.setItem('app-theme', selectedTheme),
        theme,
      );
      await page.reload();

      const cardio = page.locator('.cardio-log');
      await expect(cardio).toBeVisible();
      const edges = await cardio.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          top: {
            width: style.borderTopWidth,
            style: style.borderTopStyle,
            color: style.borderTopColor,
          },
          right: {
            width: style.borderRightWidth,
            style: style.borderRightStyle,
            color: style.borderRightColor,
          },
          bottom: {
            width: style.borderBottomWidth,
            style: style.borderBottomStyle,
            color: style.borderBottomColor,
          },
          left: {
            width: style.borderLeftWidth,
            style: style.borderLeftStyle,
            color: style.borderLeftColor,
          },
        };
      });
      for (const side of Object.values(edges)) {
        expect(side).toMatchObject({ width: '1px', style: 'solid' });
      }
      expect(edges.top.color).toBe(edges.right.color);
      expect(edges.top.color).toBe(edges.bottom.color);
      expect(edges.top.color).toBe(edges.left.color);

      const duration = cardio.getByLabel('Длительность, мин');
      await duration.focus();
      await expect(duration).toBeFocused();
      await expect(cardio.getByRole('button', { name: 'Сохранить кардио' })).toBeDisabled();
      await expectNoHorizontalOverflow(page);
      if (width === 390 || width === 1440) {
        await page.screenshot({
          path: testInfo.outputPath(`cardio-${width}-${theme}-after.png`),
          fullPage: true,
        });
      }
    }
  }
});

test('shows the non-modal install option only after value on the authenticated Today surface', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem('app-theme', 'light');
    localStorage.setItem(
      'fit_pwa_install_v1',
      JSON.stringify({ appOpenCount: 2, qualified: true, dismissedUntil: 0 }),
    );
  });
  await mockDashboard(page, { workout: 'planned' });
  await openDashboard(page);

  await expect(page.getByTestId('pwa-install-prompt')).not.toBeAttached();
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    Object.defineProperty(event, 'prompt', { value: () => Promise.resolve() });
    Object.defineProperty(event, 'userChoice', {
      value: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
    });
    window.dispatchEvent(event);
  });

  const prompt = page.getByTestId('pwa-install-prompt');
  await expect(prompt).toBeVisible();
  await expect(prompt.getByText('Быстрый возврат к тренировке')).toBeVisible();
  const installButton = prompt.getByRole('button', { name: 'Установить' });
  const installBounds = await installButton.boundingBox();
  expect(installBounds?.height).toBeGreaterThanOrEqual(44);
  await expect(installButton).toHaveCSS('background-color', 'rgb(178, 245, 32)');
  await expect(installButton).toHaveCSS('color', 'rgb(9, 11, 11)');
  await expect(prompt.getByRole('button', { name: 'Не сейчас' })).toHaveCSS(
    'color',
    'rgb(21, 21, 21)',
  );

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'dark');
  await expect(installButton).toHaveCSS('background-color', 'rgb(178, 245, 32)');
  await expect(installButton).toHaveCSS('color', 'rgb(9, 11, 11)');
  await expect(prompt.getByRole('button', { name: 'Не сейчас' })).toHaveCSS(
    'background-color',
    'rgb(20, 23, 23)',
  );
  await expect(prompt.getByRole('button', { name: 'Не сейчас' })).toHaveCSS(
    'color',
    'rgb(245, 245, 245)',
  );
  await page.setViewportSize({ width: 390, height: 844 });

  await prompt.getByRole('button', { name: 'Не сейчас' }).click();
  await expect(prompt).not.toBeAttached();
});

test('persists active workout on suspend and refreshes Today on return', async ({ page }) => {
  let todayRequests = 0;
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/workouts/today')) todayRequests += 1;
  });
  await mockDashboard(page, { workout: 'in_progress' });
  await openDashboard(page);
  await expect(page.getByRole('button', { name: 'Продолжить тренировку' })).toBeVisible();

  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect
    .poll(() =>
      page.evaluate(() => localStorage.getItem('fit_active_workout_queue_v4_user_7_workout_42')),
    )
    .not.toBeNull();

  const requestsBeforeReturn = todayRequests;
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await expect.poll(() => todayRequests).toBeGreaterThan(requestsBeforeReturn);
});

test('core navigation keeps the locked order, labels, active state and deep links', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('app-theme', 'light'));
  await mockDashboard(page, { workout: 'planned' });
  await openDashboard(page);

  const destinations = page.locator('#appBottomNav .app-bottom-nav__primary > a');
  await expect(destinations).toHaveCount(4);
  expect(await destinations.allTextContents()).toEqual(['Сегодня', 'План', 'Питание', 'Прогресс']);
  expect(
    await destinations.evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
  ).toEqual([
    '/app?section=today',
    '/app?section=programs',
    '/app?section=nutrition',
    '/app?section=progress',
  ]);
  await expect(page.getByRole('button', { name: 'Ещё', exact: true })).not.toBeAttached();

  const profileButton = page.getByRole('button', {
    name: 'Открыть профиль и настройки',
    exact: true,
  });
  const profileButtonBox = await profileButton.boundingBox();
  expect(profileButtonBox).not.toBeNull();
  expect(profileButtonBox!.width).toBeGreaterThanOrEqual(44);
  expect(profileButtonBox!.height).toBeGreaterThanOrEqual(44);
  await expect(profileButton).toHaveCSS('border-color', 'rgb(178, 245, 32)');
  await profileButton.click();
  await expect(page.getByRole('dialog', { name: 'Профиль и настройки' })).toBeVisible();
  await page.getByRole('button', { name: 'Закрыть меню' }).click();

  await page.getByRole('link', { name: 'План', exact: true }).click();
  await expect(page.getByRole('link', { name: 'План', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(page.getByRole('heading', { name: 'План' })).toBeVisible();
});

test('planned workout starts from the primary Today CTA', async ({ page }) => {
  if (captureLandingProductProofs) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(() => localStorage.setItem('app-theme', 'light'));
  }
  await mockDashboard(page, { workout: 'planned' });
  await openDashboard(page);

  await expect(page.getByRole('heading', { name: 'Силовая база' })).toBeVisible();
  if (captureLandingProductProofs) {
    await page.screenshot({
      path: '../.artifacts/runtime/tests/product-proofs/landing-today-desktop-light.png',
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: '../.artifacts/runtime/tests/product-proofs/landing-today-mobile-light.png',
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'dark');
    await page.screenshot({
      path: '../.artifacts/runtime/tests/product-proofs/landing-today-desktop-dark.png',
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({
      path: '../.artifacts/runtime/tests/product-proofs/landing-today-mobile-dark.png',
    });
    return;
  }
  await page.getByRole('button', { name: 'Начать тренировку' }).click();

  await expect(page.locator('.compact-exercise h3')).toHaveText('Приседания');
  await page.locator('.workout-mark').click();
  await expect(page.getByText('Текущая тренировка')).toBeVisible();
  // The start response already contains the first result. Open the recorded row to edit it.
  await expect(
    page.getByRole('spinbutton', { name: 'Повторы, Приседания, подход 2' }),
  ).toBeVisible();
  await page.getByRole('button', { name: /^Подход 1, прошлая тренировка:/ }).click();
  await page.getByRole('button', { name: 'Редактировать', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Изменить подход 1' });
  await expect(edit.getByRole('spinbutton', { name: 'Повторы, Приседания, подход 1' })).toHaveValue(
    '8',
  );
  await edit.getByRole('button', { name: 'Отмена', exact: true }).click();
  await page.getByRole('button', { name: /К сводке/ }).click();
  await expect(page.getByRole('button', { name: /сегодня, .*В процессе/i })).toBeVisible();
  await expect(page.getByRole('button', { name: /сегодня, .*Запланировано/i })).not.toBeAttached();
});

test('started workout finishes into a factual completed state', async ({ page }) => {
  await mockDashboard(page, { workout: 'in_progress' });
  await openDashboard(page);
  await expect(page.getByText('1 из 2 подходов отмечено')).toBeVisible();
  await page.getByRole('button', { name: 'Продолжить тренировку' }).click();
  await page.getByRole('button', { name: 'Завершить тренировку' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Завершить' }).click();
  await expect(page.getByRole('heading', { name: 'Тренировка завершена' })).toBeVisible();
});

test('surfaces a factual recovery action for a server-derived missed workout', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockDashboard(page, { workout: 'none', missedWorkout: true });
  await openDashboard(page);

  await expect(page.getByRole('button', { name: 'Вернуться к тренировке' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Тренировка осталась невыполненной' }),
  ).toBeVisible();
});

test('recovery links bind the dialog and preview to the requested row and never a neighbour', async ({
  page,
}) => {
  await mockDashboard(page, { workout: 'none' });
  await openDashboard(page);
  const rows = [101, 102, 103, 104, 105].map((id, index) => ({
    id,
    title: 'Занятие ' + id,
    status: 'missed',
    scheduled_date: addDays(todayInMoscow(), index - 6),
    scheduled_time: null,
    day_number: index + 1,
    week_number: 1,
  }));
  await page.route('**/api/v1/workouts/recovery', (route) =>
    route.fulfill({
      json: { status: 'missed', missed_workouts: rows, next_workout: null },
    }),
  );
  const requests: string[] = [];
  await page.route('**/workouts/*/recovery/*', (route) => {
    requests.push(new URL(route.request().url()).pathname);
    return route.fulfill({ status: 409, json: { detail: 'Расписание изменилось' } });
  });
  const dialog = page.getByRole('dialog', { name: 'Восстановить план' });
  const link = '/app?section=today&recovery_workout_id=';
  await page.goto(link + '102#week');
  await expect(dialog).toContainText('Занятие 102');
  await dialog.getByRole('button', { name: 'Показать изменения' }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await expect(page).toHaveURL(/\/app\?section=today#week$/);
  rows.reverse();
  await page.goto(link + '105');
  await expect(dialog).toContainText('Занятие 105');
  rows.shift();
  await page.reload();
  await expect(page.getByText('Тренировка недоступна для восстановления.')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await page.goto(link + '102&recovery_workout_id=101');
  await expect(page.getByText('Тренировка недоступна для восстановления.')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  expect(requests).toEqual(['/api/v1/workouts/102/recovery/preview']);
});

test('new and incomplete profile states keep profile completion primary', async ({ page }) => {
  await mockDashboard(page, {
    workout: 'none',
    activeProgram: false,
    incompleteProfile: true,
  });
  await openDashboard(page);

  await expect(page.getByRole('heading', { name: 'Ваша первая программа' })).toBeVisible();
  await expect(page.getByText(/Укажите цель, опыт/)).toBeVisible();
  const profileLink = page.getByRole('link', { name: 'Подобрать программу', exact: true });
  await expect(profileLink).toBeVisible();
  await expect(profileLink).toBeInViewport();
  await expect(page.getByRole('link', { name: /Упражнения.*прогресс/ })).toHaveAttribute(
    'href',
    '/app?section=catalog',
  );
  await expect(page.getByRole('link', { name: /Создать вручную/ })).toHaveAttribute(
    'href',
    '/app?section=programs&start=create',
  );
  await expect(profileLink).not.toHaveClass(/secondary-link/);
  const profilePrimary = await profileLink.evaluate((element) => ({
    fontWeight: window.getComputedStyle(element).fontWeight,
    height: element.getBoundingClientRect().height,
  }));
  expect(profilePrimary.fontWeight).toBe('600');
  expect(profilePrimary.height).toBeGreaterThanOrEqual(44);
  await expect(page.getByRole('link', { name: 'Посмотреть программы' })).not.toBeAttached();
  await expect(page.getByRole('link', { name: 'Создать свою программу' })).not.toBeAttached();
  await expect(page.getByRole('link', { name: 'Записать питание' })).not.toBeAttached();
  await expect(page.getByRole('button', { name: 'Добавить активность' })).not.toBeAttached();
  await expect(page.locator('.today-dashboard__facts')).toHaveCSS('border-top-style', 'none');
  await expect(page.locator('.today-dashboard details details')).toHaveCount(0);
});

test('task 116 owner-checkpoint screenshots', async ({ browser }) => {
  test.skip(!captureTask116Proofs, 'Owner-checkpoint capture is opt-in');

  const cases = [
    {
      name: 'desktop-today-planned-light-1440x900.png',
      viewport: { width: 1440, height: 900 },
      theme: 'light',
      state: { workout: 'planned' as const },
      heading: 'Силовая база',
    },
    {
      name: 'mobile-today-quick-start-light-390x844.png',
      viewport: { width: 390, height: 844 },
      theme: 'light',
      state: { workout: 'none' as const, activeProgram: false, incompleteProfile: true },
      heading: 'Ваша первая программа',
    },
    {
      name: 'mobile-today-planned-dark-390x844.png',
      viewport: { width: 390, height: 844 },
      theme: 'dark',
      state: { workout: 'planned' as const },
      heading: 'Силовая база',
    },
  ];

  for (const capture of cases) {
    const context = await browser.newContext({ viewport: capture.viewport });
    const page = await context.newPage();
    await page.addInitScript((theme) => localStorage.setItem('app-theme', theme), capture.theme);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await mockDashboard(page, capture.state);
    await openDashboard(page);
    await expect(page.getByRole('heading', { name: capture.heading })).toBeVisible();
    await page.screenshot({
      path: `../.artifacts/runtime/tests/screenshots/task-116/${capture.name}`,
      fullPage: true,
    });
    await context.close();
  }
});

test('rest, completed, weekly review and trainer comment use one primary action', async ({
  page,
}) => {
  await mockDashboard(page, { workout: 'none' });
  await openDashboard(page);
  await expect(page.getByRole('link', { name: 'Добавить питание' })).toBeVisible();

  await page.unrouteAll({ behavior: 'wait' });
  await mockDashboard(page, { workout: 'completed' });
  await page.reload();
  await expect(page.getByRole('link', { name: 'Посмотреть итог' })).toBeVisible();

  await page.unrouteAll({ behavior: 'wait' });
  await mockDashboard(page, { workout: 'none', weeklyReviewAvailable: true });
  await page.reload();
  await expect(page.getByRole('link', { name: 'Пройти короткую проверку' })).toBeVisible();

  await page.unrouteAll({ behavior: 'wait' });
  await mockDashboard(page, {
    workout: 'completed',
    weeklyReviewAvailable: true,
    trainerComment: true,
  });
  await page.reload();
  await expect(page.getByRole('link', { name: 'Открыть комментарий' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Пройти короткую проверку' })).toHaveClass(
    /secondary-link/,
  );
});

test('secondary API failure does not erase the dashboard', async ({ page }) => {
  await mockDashboard(page, { workout: 'planned', failNutrition: true });
  await openDashboard(page);

  await expect(page.getByRole('button', { name: 'Начать тренировку' })).toBeVisible();
  await expect(page.getByText('Сводка питания временно недоступна')).toBeVisible();
  await expect(page.getByText(/последний вес 68,4 кг/)).toBeVisible();
});

test('rest day prioritizes a pending weekly measurement after nutrition confirmation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockDashboard(page, { workout: 'none', nutritionConfirmed: true, weeklyMeasurement: true });
  await openDashboard(page);

  const measurement = page.getByRole('link', { name: 'Добавить замер', exact: true });
  await expect(measurement).toBeVisible();
  await expect(measurement).not.toHaveClass(/secondary-link/);
  await expect(measurement).toHaveAttribute('href', '/app?section=progress&progress_view=body');
  await expect(page.getByRole('link', { name: 'Открыть дневник питания' })).toHaveClass(
    /secondary-link/,
  );
  await expect(page.getByRole('link', { name: 'Добавить питание' })).toHaveCount(0);
});

test('rest day keeps a neutral diary action when nutrition is unavailable', async ({ page }) => {
  await mockDashboard(page, { workout: 'none', failNutrition: true });
  await openDashboard(page);

  await expect(page.getByText('Сводка питания временно недоступна')).toBeVisible();
  const diary = page.getByRole('link', { name: 'Открыть дневник питания' });
  await expect(diary).toBeVisible();
  await expect(diary).not.toHaveClass(/secondary-link/);
  await expect(diary).toHaveAttribute('href', '/app?section=nutrition');
  await expect(page.getByRole('link', { name: 'Добавить питание' })).toHaveCount(0);
});

test('Today keeps hierarchy and has no horizontal overflow at required widths', async ({
  page,
}) => {
  await mockDashboard(page, { workout: 'planned' });
  await openDashboard(page);

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 768, height: 900 },
    { width: 430, height: 932 },
    { width: 390, height: 844 },
    { width: 360, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(page.getByRole('button', { name: 'Начать тренировку' })).toBeInViewport();
    await expect(page.getByRole('heading', { name: 'Питание на сегодня' })).toBeVisible();
    const nutritionCard = page.getByRole('region', { name: 'Питание на сегодня' });
    const progressCard = page.getByRole('region', { name: 'Главное о прогрессе' });
    await expect(nutritionCard).toHaveCount(1);
    await expect(progressCard).toHaveCount(1);
    const [nutritionBox, progressBox] = await Promise.all([
      nutritionCard.boundingBox(),
      progressCard.boundingBox(),
    ]);
    expect(nutritionBox).not.toBeNull();
    expect(progressBox).not.toBeNull();
    const summaryGap = progressBox!.y - (nutritionBox!.y + nutritionBox!.height);
    if (viewport.width >= 900) {
      expect(Math.abs(progressBox!.x - nutritionBox!.x)).toBeLessThanOrEqual(1);
    }
    expect(summaryGap).toBeGreaterThanOrEqual(11);
    expect(summaryGap).toBeLessThanOrEqual(13);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
  }
});
