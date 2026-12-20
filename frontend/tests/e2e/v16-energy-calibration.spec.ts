import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, installTelegramHarness } from './fixtures/mobile-tma';
import { installPlatformApi } from './fixtures/platform-api';

for (const theme of ['dark', 'light'] as const) {
  for (const width of [393, 1440]) {
    test(`weekly calibration refreshes stale decisions (${width}, ${theme})`, async ({
      browser,
      browserName,
    }, testInfo) => {
      const telegram = browserName === 'webkit' && width === 393;
      const page = await browser.newPage({
        viewport: { width, height: width === 393 ? 844 : 900 },
        hasTouch: width === 393,
        reducedMotion: 'reduce',
      });
      try {
        if (telegram) await installTelegramHarness(page, { colorScheme: theme });
        else await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
        const fixture = await installPlatformApi(page, {
          browserSession: !telegram,
          weeklyReviewAvailable: true,
          weeklyCalibration: 'pending',
        });
        let attempts = 0;
        await page.route('**/nutrition/energy-calibration/17/decision', async (route) => {
          attempts++;
          await route.fulfill({ status: 409, json: { detail: 'Данные изменились' } });
        });
        await page.goto('/app?section=progress&weekly_review=1');
        await page.getByRole('button', { name: 'Всё верно, продолжить' }).click();
        await page.getByRole('button', { name: 'Пропустить вопросы' }).click();
        const card = page.getByLabel('Решение по цели');
        await expect(card.getByText('+200 ккал в день')).toBeVisible();
        await expectNoHorizontalOverflow(page);
        await card.screenshot({
          path: testInfo.outputPath('energy-pending.png'),
          style: '#appBottomNav { visibility: hidden; }',
        });
        await card.getByRole('button', { name: 'Принять новую цель' }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath('energy-pending-viewport.png') });
        await card.getByRole('button', { name: 'Принять новую цель' }).click();
        await expect(card.getByText('Предложение устарело', { exact: true })).toBeVisible();
        await expect(card.getByRole('button', { name: 'Принять новую цель' })).toHaveCount(0);
        await card.screenshot({ path: testInfo.outputPath('energy-stale.png') });
        expect(attempts).toBe(1);
        expect(fixture.weeklyReviewSubmits()).toBe(0);
        await card.getByRole('button', { name: 'Обновить расчёт' }).click();
        await expect(card.getByRole('button', { name: 'Принять новую цель' })).toBeVisible();
        expect(attempts).toBe(1);
      } finally {
        await page.close();
      }
    });

    test(`weekly calibration with zero recorded intake (${width}, ${theme})`, async ({
      browser,
      browserName,
    }, testInfo) => {
      const telegram = browserName === 'webkit' && width === 393;
      const page = await browser.newPage({
        viewport: { width, height: width === 393 ? 844 : 900 },
        hasTouch: width === 393,
        reducedMotion: 'reduce',
      });
      try {
        if (telegram) await installTelegramHarness(page, { colorScheme: theme });
        else await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
        await installPlatformApi(page, {
          browserSession: !telegram,
          weeklyReviewAvailable: true,
          weeklyCalibration: 'insufficient',
        });
        await page.route('**/nutrition/energy-calibration/preview', (route) =>
          route.fulfill({
            json: {
              id: null,
              status: 'insufficient',
              ruleset_version: 'adaptive-energy-v2',
              period_start: '2026-11-23',
              period_end: '2026-12-20',
              sufficiency: {
                status: 'insufficient',
                counters: {
                  logged_day_count: 28,
                  positive_intake_day_count: 0,
                  eligible_day_count: 28,
                  weight_point_count: 6,
                  first_window_weight_point_count: 3,
                  last_window_weight_point_count: 3,
                  required_logged_day_count: 21,
                  required_window_weight_point_count: 3,
                },
                reason_keys: ['no_positive_intake_days'],
              },
              average_intake_kcal: null,
              smoothed_start_weight_kg: null,
              smoothed_end_weight_kg: null,
              estimated_expenditure_kcal: null,
              estimate_low_kcal: null,
              estimate_high_kcal: null,
              goal: 'maintenance',
              current_target_calories: 2100,
              current_target_protein_g: 140,
              current_target_fat_g: 70,
              current_target_carbs_g: 230,
              proposed_target_calories: null,
              proposed_target_protein_g: null,
              proposed_target_fat_g: null,
              proposed_target_carbs_g: null,
              proposed_effective_from: null,
              rationale: [
                'За период нет дней с положительной записанной калорийностью. Данных для расчёта расхода и изменения цели недостаточно.',
              ],
              created_at: null,
              decided_at: null,
            },
          }),
        );
        await page.goto('/app?section=progress&weekly_review=1');
        await page.getByRole('button', { name: 'Всё верно, продолжить' }).click();
        await page.getByRole('button', { name: 'Пропустить вопросы' }).click();
        const card = page.getByLabel('Решение по цели');
        await expect(card.getByText('Данных пока недостаточно', { exact: true })).toBeVisible();
        await expect(
          card.getByText(/нет дней с положительной записанной калорийностью/),
        ).toBeVisible();
        await expect(card.getByText(/28 из 28 завершённых дней/)).toBeVisible();
        await expect(card.getByRole('button', { name: 'Принять новую цель' })).toHaveCount(0);
        await card.screenshot({
          path: testInfo.outputPath('energy-insufficient.png'),
          style: '#appBottomNav { visibility: hidden; }',
        });
      } finally {
        await page.close();
      }
    });
  }
}
