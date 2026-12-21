import { test, expect } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';
import { installTelegramHarness } from './fixtures/mobile-tma';

for (const surface of ['Web', 'TMA', 'standalone'] as const) {
  for (const scenario of ['start', 'weight', 'cardio'] as const) {
    test(surface + ' ' + scenario, async ({ context }) => {
      const times: number[] = [];
      const errors: string[] = [];
      for (let sample = 0; sample < 3; sample++) {
        const page = await context.newPage();
        await page.setViewportSize(
          surface === 'Web' ? { width: 1440, height: 900 } : { width: 390, height: 844 },
        );
        await page.clock.setFixedTime(new Date('2026-09-06T12:00:00+03:00'));
        if (surface === 'TMA')
          await installTelegramHarness(page, {
            colorScheme: 'dark',
            viewportHeight: 844,
            viewportStableHeight: 844,
          });
        if (surface === 'standalone')
          await page.addInitScript(() => {
            const match = window.matchMedia.bind(window);
            window.matchMedia = (q) =>
              q === '(display-mode: standalone)' ? match('all') : match(q);
          });
        await installPlatformApi(page, {
          browserSession: surface !== 'TMA',
          fixedDate: '2026-09-06',
          workoutStatus: 'planned',
          cardioState: 'completed',
        });
        page.on('pageerror', (error) => errors.push(error.name));
        await page.goto('/app?section=today');
        const start = page.getByRole('button', { name: 'Начать тренировку', exact: true });
        await expect(start).toBeVisible();
        const quick = page.getByRole('button', { name: 'Быстро добавить' });
        if (scenario !== 'start') await expect(quick).toBeVisible();
        const t = performance.now();
        if (scenario === 'start') {
          await start.click();
          await expect(
            page.getByRole('button', { name: 'Завершить тренировку', exact: true }),
          ).toBeVisible();
        } else {
          await quick.click();
          await page
            .getByRole('dialog', { name: 'Что добавить?' })
            .getByRole('link', { name: scenario === 'weight' ? /^Замер/ : /^Кардио/ })
            .click({ timeout: 3000 });
          if (scenario === 'weight')
            await expect(page.getByRole('heading', { name: 'Новый замер' })).toBeVisible();
          else await expect(page.getByRole('button', { name: 'Сохранить кардио' })).toBeVisible();
        }
        times.push(Math.round(performance.now() - t));
        await page.close();
      }
      console.log('V19', surface, scenario, times, errors);
      expect(errors).toEqual([]);
    });
  }
}
