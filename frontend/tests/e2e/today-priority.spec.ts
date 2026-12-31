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
      await button('Упражнения и время').click();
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

for (const theme of ['dark', 'light'] as const)
  for (const mobile of [true, false]) {
    test('Today states ' + theme + ' ' + (mobile ? 'TMA' : 'Web'), async ({ page }, info) => {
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

      await installPlatformApi(page, {
        browserSession: !mobile,
        workoutStatus: 'planned',
        assignedByCoach: true,
        plannedTitle: 'Восстановительная тренировка для плечевого пояса и спины',
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let failed = true;
      await page.route('**/workouts/today', async (route) => {
        await gate;
        if (failed) return route.fulfill({ status: 503, json: { detail: 'Ошибка' } });
        return route.fallback();
      });
      await page.goto('/app?section=today');
      const hero = page.locator('.today-workout-spotlight');
      await expect(hero.getByText('Загружаем план…')).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await page.screenshot({ path: info.outputPath('loading.png') });
      release();
      await expect(hero.getByText('План не загрузился')).toBeVisible({ timeout: 15000 });
      await page.screenshot({ path: info.outputPath('error.png') });
      failed = false;
      await hero.getByRole('button', { name: 'Повторить' }).click();
      await expect(hero.getByText('Назначил тренер')).toBeVisible();
      await expect(hero.getByRole('button', { name: 'Начать тренировку' })).toBeVisible();
      expect(await hero.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBeTruthy();
      await page.screenshot({ path: info.outputPath('assigned-long.png') });
    });
  }

for (const theme of ['dark', 'light'] as const)
  for (const mobile of [true, false]) {
    test('Today alternatives ' + theme + ' ' + (mobile ? 'TMA' : 'Web'), async ({ page }, info) => {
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

      const hero = page.locator('.today-workout-spotlight');
      for (const state of ['empty', 'rest', 'done', 'feedback'] as const) {
        await installPlatformApi(page, {
          browserSession: !mobile,
          workoutStatus: state === 'done' ? 'completed' : state === 'feedback' ? 'planned' : 'none',
          activeProgram: state !== 'empty',
        });
        if (state === 'feedback')
          await page.route('**/workouts/42/comments', (r) =>
            r.fulfill({
              json: [{ id: 9, workout_id: 42, body: 'Тест', created_at: '2026-09-06T09:00:00Z' }],
            }),
          );
        await page.goto('/app?section=today');
        if (state === 'done')
          await page.getByRole('button', { name: 'К сводке' }).click({ timeout: 5000 });
        const heading = {
          empty: 'Программы по вашей цели',
          rest: 'День восстановления',
          done: 'Тренировка завершена',
          feedback: 'Новый комментарий',
        }[state];
        await expect(hero.getByRole('heading', { name: heading })).toBeVisible();
        if (state === 'empty') {
          const primary = hero.getByRole('link', { name: 'Посмотреть программы', exact: true });
          await expect(primary).toBeInViewport();
          await expect(primary).toHaveAttribute('href', '/app?section=programs&start=match');
          await expect(hero.locator('.button-link:not(.secondary-link)')).toHaveCount(1);
          await expect(hero.getByRole('link', { name: /Создать вручную/ })).toHaveAttribute(
            'href',
            '/app?section=programs&start=create',
          );
        } else {
          await expect(hero.locator('.today-workout-actions > :first-child')).toBeVisible();
        }
        await page.evaluate(() => document.fonts.ready.then(() => true));
        await page.screenshot({ path: info.outputPath(state + '.png') });
      }
    });
  }
