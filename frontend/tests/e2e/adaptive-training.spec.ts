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
        await button('Подробнее').click();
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
