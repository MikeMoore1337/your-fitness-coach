import { test, expect, type Locator } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';
import { installTelegramHarness } from './fixtures/mobile-tma';

for (const theme of ['dark', 'light'] as const)
  for (const mobile of [true, false]) {
    test(
      'План и рабочий вес ' + theme + (mobile ? ' Telegram' : ' Web'),
      async ({ page }, info) => {
        await page.setViewportSize(
          mobile ? { width: 393, height: 852 } : { width: 1440, height: 900 },
        );
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.addInitScript((t) => localStorage.setItem('app-theme', t), theme);
        if (mobile)
          await installTelegramHarness(page, {
            colorScheme: theme,
            viewportHeight: 852,
            viewportStableHeight: 852,
          });
        await installPlatformApi(page, {
          browserSession: !mobile,
          workoutStatus: 'planned',
          progressionOutcome: 'hold',
        });
        await page.route('**/workouts/42/adaptations/9/revert', (r) => r.fulfill({ json: {} }));
        let release!: () => void;
        const ready = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**/workouts/42/exercises/101/alternatives?*', async (r) => {
          await ready;
          return r.fulfill({
            json: [
              {
                exercise_id: 14,
                title: 'Приседания с гантелями',
                equipment_ids: ['dumbbell'],
                reason_keys: ['movement_pattern', 'primary_muscle'],
                aliases: [],
              },
            ],
          });
        });
        await page.goto('/app?section=today');
        const button = (name: string) => page.getByRole('button', { name, exact: true }).first();
        const capture = async (name: string, item: Locator) => {
          await expect(item).toBeVisible();
          await expect
            .poll(() => item.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
            .toBe(true);
          await item.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
        };
        await button('Упражнения и время').click();
        await page.screenshot({ path: info.outputPath('plan.png'), animations: 'disabled' });
        await button('Адаптировать тренировку').click();
        const modal = page.getByRole('dialog', { name: 'Подстроить тренировку' });
        await capture('time', modal.locator('.adaptation-time'));
        await modal.getByLabel('Свои минуты').fill('15');
        await modal.getByRole('button', { name: 'Показать изменения' }).click();
        await expect(modal.getByText(/Нужно около 20 мин/)).toBeVisible();
        await capture('limit', modal.locator('.adaptation-preview'));
        await modal.getByRole('button', { name: '30 мин' }).click();
        await modal.getByText('Другое место', { exact: true }).click();
        await modal.getByRole('button', { name: 'Дома' }).click();
        await modal.getByLabel('Ограничить время').check();
        await capture('place', modal.getByRole('group', { name: 'Где тренируетесь?' }));
        await modal.getByLabel('Снизить объём').check();
        await capture('light-day', modal.getByRole('group', { name: 'Лёгкий день' }));
        const request = page.waitForRequest((r) => r.url().endsWith('/adaptations/preview'));
        await modal.getByRole('button', { name: 'Показать изменения' }).click();
        expect((await request).postDataJSON()).toMatchObject({
          reason: 'different_environment',
          time_budget_minutes: 30,
          reduce_volume: true,
          available_equipment_ids: ['bodyweight', 'dumbbell', 'bench'],
        });
        await expect(modal.getByText('Что изменится')).toBeVisible();
        await capture('compare', modal.locator('.adaptation-preview'));
        await modal.getByRole('button', { name: 'Применить', exact: true }).click();
        await expect(page.locator('.toast')).toHaveCount(0);
        await capture(
          'applied',
          page.locator('.workout-adaptation-entry').filter({ hasText: 'Вернуть план' }),
        );
        await button('Вернуть план').click();
        await expect(button('Вернуть план')).toHaveCount(0);
        await expect(page.locator('.toast')).toHaveCount(0);
        await button('Начать тренировку').click();
        await page.locator('.workout-mark').click();
        await button('Что делать сейчас?').click();
        const guidance = page.getByRole('region', { name: 'Рекомендация по следующей нагрузке' });
        await capture('guidance', guidance);
        await guidance.getByRole('button', { name: 'Настроить' }).click();
        await capture('settings', guidance.locator('.personal-progression'));
        await guidance.getByRole('button', { name: 'Отмена' }).click();
        await guidance.getByRole('button', { name: 'Оставить текущую нагрузку' }).click();
        await expect(guidance).toHaveCount(0);
        await button('Заменить только в этой тренировке').click();
        const replace = page.getByRole('dialog', { name: 'Заменить только в этой тренировке' });
        await replace.getByRole('checkbox', { name: 'Гантели' }).check();
        await capture('loading', replace.locator('.adaptation-alternatives'));
        release();
        await expect(
          replace.getByText('Приседания с гантелями', { exact: true }).first(),
        ).toBeVisible();
        await capture('replacement', replace.locator('.adaptation-alternatives'));
        await replace.getByRole('searchbox').fill('нетсовпадений');
        await expect(replace.getByText(/Нет подходящих замен/)).toBeVisible();
        await capture('empty', replace.locator('.adaptation-alternatives'));
      },
    );
  }

test('#1863 keeps the active set open but stops replacement across the profile’s midnight', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.clock.setFixedTime(new Date('2030-01-10T20:59:30Z'));
  const api = await installPlatformApi(page, {
    browserSession: true,
    workoutStatus: 'in_progress',
    fixedDate: '2030-01-10',
  });
  const requests: string[] = [];
  page.on('request', (r) => {
    if (/\/(alternatives|adaptations)\b/.test(r.url())) requests.push(r.url());
  });
  await page.route('**/workouts/42/exercises/101/alternatives?*', (r) =>
    r.fulfill({
      json: [
        {
          exercise_id: 14,
          title: 'Приседания с гантелями',
          equipment_ids: ['dumbbell'],
          reason_keys: ['movement_pattern'],
          aliases: [],
        },
      ],
    }),
  );
  await page.goto('/app?section=today');
  const resume = page.getByRole('button', { name: 'Продолжить тренировку' });
  await resume.click();
  await page.locator('.workout-mark').click();
  const replace = page.getByRole('button', { name: 'Заменить только в этой тренировке' });
  await replace.click();
  await page.getByRole('checkbox', { name: 'Гантели' }).check();
  await expect(page.getByRole('radio', { name: /Приседания с гантелями/ })).toBeChecked();
  await page.getByRole('button', { name: 'Показать изменения' }).click();
  await expect(page.getByRole('button', { name: 'Применить только сегодня' })).toBeVisible();
  const before = [...requests];
  await page.clock.setFixedTime(new Date('2030-01-10T21:00:30Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const restriction = page.getByText(/Заменить упражнение можно только в день тренировки/);
  await expect(restriction).toBeVisible();
  await expect(restriction).toBeFocused();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(replace).toHaveCount(0);
  await expect(page.locator('[data-workout-set-id="201"]')).toBeVisible();
  await page.getByRole('button', { name: 'К сводке' }).click();
  await resume.click();
  await page.locator('.workout-mark').click();
  await expect(restriction).toBeVisible();
  await expect(replace).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Гантели' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Что делать сейчас?' }).click();
  await page.getByRole('button', { name: 'Боль или травма во время тренировки' }).click();
  await expect(page.getByText(/Рекомендации доступны только в день тренировки/)).toBeVisible();
  await page.getByRole('button', { name: 'Вернуться к тренировке' }).click();
  expect(requests).toEqual(before);
  expect(api.adaptationApplyCalls()).toBe(0);
  expect(api.setPatchCalls()).toBe(0);
});

test('#1863 empty schedule opens the current assignment instead of the Plan overview', async ({
  page,
}) => {
  await installPlatformApi(page, {
    browserSession: true,
    programHistory: 'one',
    workoutStatus: 'none',
  });
  await page.route('**/workouts/schedule', (r) => r.fulfill({ json: [] }));
  let releasePlan!: () => void;
  const waitForPlan = new Promise<void>((resolve) => {
    releasePlan = resolve;
  });
  await page.route('**/programs/templates/mine', async (route) => {
    await waitForPlan;
    await route.fallback();
  });
  const calendar = page.waitForResponse('**/workouts/schedule');
  await page.goto('/app?section=programs');
  try {
    await calendar;
    await expect(page.getByText('Загружаем текущую программу…')).toBeVisible();
    // The title above the disclosure changes height when the plan arrives.
    await expect(page.locator('.workout-schedule-card summary')).toHaveCount(0);
  } finally {
    releasePlan();
  }
  await expect(page.locator('.program-active__summary')).toBeVisible();
  await expect(page.locator('.program-active__summary')).not.toContainText('в разделе «План»');
  await page.locator('.workout-schedule-card summary').first().click();
  const destination = page.getByRole('link', { name: 'Проверить назначение' });
  await destination.focus();
  await expect(destination).toBeFocused();
  await destination.press('Enter');
  await expect(page).toHaveURL(/section=programs&view=manage&panel=operations/);
  await expect(page.locator('.program-lifecycle__next')).toContainText('Контекст версии');
});
