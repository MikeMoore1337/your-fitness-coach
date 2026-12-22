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
      const committed = new Set<string>();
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
          committed.add(r.postDataJSON().client_request_id);
          if (cardio.length === 1) {
            if (mobile) return route.abort('failed');
            return route.fulfill({ status: 503, json: { detail: 'Ошибка' } });
          }
        }
        return route.fallback();
      });
      await page.goto('/app?section=today');
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const card = page.getByRole('region', { name: 'Главное о прогрессе' }).getByRole('article');
      const addWeight = card.getByRole('button', { name: '+ Вес', exact: true });
      await expect(addWeight).toBeVisible();
      await expect(button('Вес сегодня')).toHaveCount(0);
      await expect(card.getByRole('link', { name: 'Открыть прогресс' })).toHaveAttribute(
        'href',
        '/app?section=progress',
      );
      await expect(card.locator('a button')).toHaveCount(0);
      await page.evaluate((day) => {
        localStorage.setItem('fit_cardio_favorite_v1_7', '660:' + day);
        window.dispatchEvent(new Event('storage'));
      }, yesterday);
      await expect(button('Любимое кардио')).toBeVisible();
      await addWeight.click();
      await expect(page).toHaveURL(/section=today/);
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
      await expect(page.getByText('Вес сохранён', { exact: true })).toBeHidden({ timeout: 10000 });
      const editWeight = card.getByRole('button', { name: 'Изменить вес' });
      await expect(editWeight).toHaveText('Изменить');
      await expect(card).toContainText('74,2 кг');
      await editWeight.click();
      await expect(input).toHaveValue('74,2');
      await page.keyboard.press('Escape');
      await expect(editWeight).toBeFocused();
      await button('Любимое кардио').click();
      await expect(button('Записать 25 минут')).toBeVisible();
      await page.screenshot({ path: info.outputPath('cardio.png') });
      await button('Записать 25 минут').click();
      await expect(page.getByText(/Не удалось подтвердить запись/)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(button('Записать 25 минут')).toHaveCount(0);
      await button('Любимое кардио').click();
      await button('Записать 25 минут').click();
      await expect(button('Записать 25 минут')).toHaveCount(0);
      expect(cardio).toHaveLength(2);
      expect(committed.size).toBe(1);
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

for (const theme of ['dark', 'light'] as const)
  for (const mobile of [true, false]) {
    test('Breakfast ' + theme + ' ' + (mobile ? 'TMA' : 'Web'), async ({ page }, info) => {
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
        workoutStatus: 'none',
        nutritionRepeatCandidate: true,
      });
      const keys: string[] = [];
      await page.route('**/nutrition/diary/copy/meal/preview', (r) =>
        r.fulfill({
          json: {
            entries: [{ food_name: 'Каша с ягодами' }, { food_name: 'йогурт' }],
            preview_token: 'synthetic',
          },
        }),
      );
      await page.route('**/nutrition/diary/copy/meal', async (r) => {
        const req = r.request();
        keys.push(req.headers()['idempotency-key'] ?? '');
        expect(req.headers()['x-require-empty-meal']).toBe('true');
        expect(req.postDataJSON()).toMatchObject({
          preview_token: 'synthetic~quick',
          target_meal_type: 'breakfast',
        });
        return keys.length === 1
          ? r.fulfill({ status: 503, json: { detail: 'Ошибка' } })
          : r.fulfill({ json: { entries: [{ id: 10 }] } });
      });
      await page.goto('/app?section=today');
      const hero = page.locator('.today-workout-spotlight');
      const repeat = hero.getByRole('button', { name: 'Повторить завтрак' });
      await expect(repeat).toBeVisible();
      await expect(hero.getByText('Вчера · Каша с ягодами, йогурт')).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await page.screenshot({ path: info.outputPath('food.png') });
      await repeat.click();
      await expect(hero.getByRole('alert')).toBeVisible();
      await repeat.click();
      await expect(hero.getByText('Завтрак добавлен')).toBeVisible();
      await page.screenshot({ path: info.outputPath('saved.png') });
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBeTruthy();
      expect(keys[0]).toBe(keys[1]);
    });
  }

for (const theme of ['dark', 'light'] as const)
  for (const width of [390, 1440]) {
    test('Pending coach reports ' + theme + ' ' + width, async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
      await installPlatformApi(page, { browserSession: true, trainerActive: true });
      await page.route('**/coach/inbox**', (r) =>
        r.fulfill({
          json: {
            total: 3,
            counts: {
              attention: 0,
              pending_reviews: 3,
              tasks: 0,
              sessions: 0,
              packages: 0,
              payments: 0,
            },
            items: [],
          },
        }),
      );
      await page.goto('/coach');
      await page.getByRole('button', { name: /Итоги 3/ }).click({ timeout: 5000 });
      const dialog = page.getByRole('dialog', { name: 'Ждут ответа' });
      await expect(dialog.getByText('3 отчёта за неделю')).toBeVisible();
      await page.screenshot({ path: info.outputPath('coach.png') });
      await dialog.getByRole('link', { name: 'Посмотреть отчёты' }).click();
      await expect(page).toHaveURL(/tool=reviews/);
    });
  }
