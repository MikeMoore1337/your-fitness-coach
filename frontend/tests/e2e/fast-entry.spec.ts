import { test, expect } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';
import { installTelegramHarness } from './fixtures/mobile-tma';

for (const theme of ['dark', 'light'] as const)
  for (const mobile of [true, false]) {
    test('Fast entry ' + theme + ' ' + (mobile ? 'TMA' : 'Web'), async ({ page }, info) => {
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
      await installPlatformApi(page, { browserSession: !mobile, cardioState: 'many' });
      const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('sv-SE', {
        timeZone: 'Europe/Moscow',
      });
      const cardio: Record<string, unknown>[] = [];
      await page.route('**/api/v1/workouts/cardio**', async (route) => {
        const r = route.request();
        if (r.method() === 'GET' && r.url().includes('date_from=' + yesterday))
          return route.fulfill({
            json: [
              {
                id: 660,
                scheduled_at: yesterday + 'T09:00:00',
                activity_type: 'stationary_bike',
                duration_minutes: 25,
                status: 'completed',
                note: 'Тест',
                average_heart_rate_bpm: 120,
              },
            ],
          });
        if (r.method() === 'POST') {
          cardio.push(r.postDataJSON());
          if (cardio.length === 1)
            return route.fulfill({ status: 503, json: { detail: 'Ошибка' } });
        }
        return route.fallback();
      });
      await page.goto('/app?section=today');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      await expect(button('Вес сегодня')).toBeVisible();
      await page.evaluate((day) => {
        localStorage.setItem('fit_cardio_favorite_v1_7', '660:' + day);
        window.dispatchEvent(new Event('storage'));
      }, yesterday);
      await expect(button('Любимое кардио')).toBeVisible();
      await button('Вес сегодня').click();
      const input = page.getByLabel('Вес, кг', { exact: true });
      await input.fill('19');
      await expect(button('Сохранить вес')).toBeDisabled();
      await input.fill('74,2');
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await input.blur();
      await page.screenshot({ path: info.outputPath('weight.png') });
      const request = page.waitForRequest(
        (r) => r.method() === 'POST' && r.url().endsWith('/workouts/diary'),
      );
      await button('Сохранить вес').click();
      expect((await request).postDataJSON()).toEqual({
        measured_on: expect.any(String),
        weight_kg: 74.2,
      });
      await expect(input).toHaveCount(0);
      await button('Любимое кардио').click();
      await expect(button('Записать 25 минут')).toBeVisible();
      await page.screenshot({ path: info.outputPath('cardio.png') });
      await button('Записать 25 минут').click();
      await expect(page.getByText(/Не удалось подтвердить запись/)).toBeVisible();
      await button('Записать 25 минут').click();
      await expect(button('Записать 25 минут')).toHaveCount(0);
      expect(cardio).toHaveLength(2);
      expect(cardio[0]).toEqual(cardio[1]);
      expect(cardio[0]).toMatchObject({
        duration_minutes: 25,
        note: null,
        average_heart_rate_bpm: null,
        distance_km: null,
        client_request_id: expect.any(String),
      });
    });
  }

test('Favorite belongs to the account and opens an editable copy', async ({ page }) => {
  await installPlatformApi(page, { browserSession: true, cardioState: 'completed' });
  await page.goto('/app?section=today&cardio=1');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(button('Любимое кардио')).toHaveCount(0);
  await page.getByText('Действия с записью').click();
  await button('В избранное').click();
  await page.reload();
  await button('Любимое кардио').click({ timeout: 5000 });
  const dialog = page.getByRole('dialog', { name: 'Ходьба' });
  await dialog.getByRole('button', { name: 'Изменить' }).click();
  await expect(dialog.locator('input[value="30"]')).toBeVisible();
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});
