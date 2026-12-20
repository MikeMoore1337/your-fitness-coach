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

    test(`weekly calibration with insufficient observations (${width}, ${theme})`, async ({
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
        await page.goto('/app?section=progress&weekly_review=1');
        await page.getByRole('button', { name: 'Всё верно, продолжить' }).click();
        await page.getByRole('button', { name: 'Пропустить вопросы' }).click();
        const card = page.getByLabel('Решение по цели');
        await expect(card.getByText('Данных пока недостаточно', { exact: true })).toBeVisible();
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
