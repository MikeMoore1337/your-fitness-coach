import { test, expect } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';
import { installTelegramHarness } from './fixtures/mobile-tma';

for (const theme of ['dark', 'light'] as const)
  for (const mobile of [true, false]) {
    test(
      'Приоритеты приложения ' + theme + ' ' + (mobile ? 'TMA' : 'Web'),
      async ({ page }, info) => {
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
        await installPlatformApi(page, { browserSession: !mobile, appFocus: 'pending' });
        const dialog = page.getByRole('dialog', { name: 'Что для вас важнее?' });
        const button = (name: string) => dialog.getByRole('button', { name, exact: true });
        await page.goto('/app?section=today');
        await expect(button('Тренировки и питание')).toHaveAttribute('aria-pressed', 'true');
        await expect(dialog).toBeInViewport();
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                document
                  .elementFromPoint(innerWidth / 2, innerHeight - 36)
                  ?.closest('.app-focus-overlay') !== null,
            ),
          )
          .toBe(true);
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: info.outputPath('focus.png'), animations: 'disabled' });
        await button('Ведение клиентов').click();
        await page.route(
          '**/api/v1/me/app-focus',
          (route) => route.fulfill({ status: 503, json: {} }),
          { times: 1 },
        );
        await button('Сохранить выбор').click();
        await expect(dialog.getByRole('alert')).toBeVisible();
        await button('Сохранить выбор').click();
        await expect(dialog).toBeHidden();
        await page.reload();
        await expect(page.getByRole('button', { name: 'Быстро добавить' })).toBeVisible();
        await expect(dialog).toBeHidden();
        await page.goto('/app?section=profile');
        if (mobile) await page.getByText('Личные данные и фитнес-профиль', { exact: true }).click();
        await page
          .getByRole('button', { name: 'Приоритеты приложения · Ведение клиентов' })
          .click();
        await expect(button('Ведение клиентов')).toHaveAttribute('aria-pressed', 'true');
        await button('Питание').click();
        await button('Сохранить выбор').click();
        await expect(
          page.getByRole('button', { name: 'Приоритеты приложения · Питание' }),
        ).toBeVisible();
      },
    );
  }
test('Пропуск выбора сохраняется', async ({ page }) => {
  await installPlatformApi(page, { browserSession: true, appFocus: 'pending' });
  await page.goto('/app?section=today');
  await page.getByRole('button', { name: 'Пропустить', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Что для вас важнее?' })).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Быстро добавить' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Что для вас важнее?' })).toBeHidden();
});

test('Guided feedback preserves a working workout start', async ({ page }) => {
  await installPlatformApi(page, {
    browserSession: true,
    appFocus: 'guided',
    workoutStatus: 'planned',
  });
  await page.route('**/workouts/42/comments', (r) =>
    r.fulfill({
      json: [{ id: 9, workout_id: 42, body: 'Тест', created_at: '2026-09-06T09:00:00Z' }],
    }),
  );
  await page.goto('/app?section=today');
  await expect(page.getByRole('link', { name: 'Открыть комментарий' })).toHaveAttribute(
    'href',
    '/app?section=progress&workout_id=42&comment_id=9',
  );
  const details = page
    .locator('.today-workout-actions')
    .getByRole('button', { name: 'Упражнения и время' });
  if (await details.count()) await details.click();
  await page.getByRole('button', { name: 'Начать тренировку' }).click();
  await expect(
    page.getByRole('spinbutton', { name: 'Повторы, Приседания, подход 1' }),
  ).toBeVisible();
});
