import { test, expect } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';
import { installTelegramHarness } from './fixtures/mobile-tma';

for (const theme of ['dark', 'light'] as const)
  for (const mobile of [true, false]) {
    test('Today priority ' + theme + ' ' + (mobile ? 'TMA' : 'Web'), async ({ page }, info) => {
      await page.setViewportSize(
        mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      );
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((t) => localStorage.setItem('app-theme', t), theme);
      if (mobile)
        await installTelegramHarness(page, {
          colorScheme: theme,
          viewportHeight: 844,
          viewportStableHeight: 844,
        });
      await installPlatformApi(page, { browserSession: !mobile, workoutStatus: 'planned' });
      await page.goto('/app?section=today');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await expect(button('Начать тренировку')).toBeVisible();
      await expect(button('Посмотреть упражнения')).toHaveCount(0);
      await expect(button('Адаптировать тренировку')).toHaveCount(0);
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await page.locator('.today-workout-photo').evaluate((img: HTMLImageElement) => img.decode());
      await page.screenshot({ path: info.outputPath('planned.png') });
      await button('Подробнее').click();
      await expect(button('Посмотреть упражнения')).toBeVisible();
      await expect(button('Адаптировать тренировку')).toBeVisible();
      await page.screenshot({ path: info.outputPath('details.png') });
      await button('Начать тренировку').click();
      await expect(
        page.getByRole('spinbutton', { name: 'Повторы, Приседания, подход 1' }),
      ).toBeVisible();
      await button('К сводке').click();
      await expect(button('Продолжить тренировку')).toBeVisible();
      await page.screenshot({ path: info.outputPath('active.png') });
      await expect(button('Адаптировать тренировку')).toHaveCount(0);
    });
  }
