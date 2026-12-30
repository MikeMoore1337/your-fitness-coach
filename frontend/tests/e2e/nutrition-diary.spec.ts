import { chromium, expect, test, type Locator, type Page, type Route } from '@playwright/test';
import { createHash } from 'node:crypto';
import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type {
  FoodDiaryEntry,
  HydrationEntry,
  NutritionSuggestions as NutritionSuggestionsResponse,
} from '../../src/shared/api/types';
import { nutritionDaySummary } from './fixtures/locators';
import { installTelegramHarness } from './fixtures/mobile-tma';
import { expectSelectedChoice } from './fixtures/selected-state';

test.use({ serviceWorkers: 'block' });

for (const notesRuntime of ['web', 'pwa', 'tma'] as const) {
  for (const notesTheme of ['light', 'dark'] as const) {
    test(`Issue 956 personal notes in diary ${notesRuntime} ${notesTheme}`, async ({
      page,
    }, testInfo) => {
      await page.emulateMedia({ colorScheme: notesTheme, reducedMotion: 'reduce' });
      await page.addInitScript((value) => localStorage.setItem('app-theme', value), notesTheme);
      if (notesRuntime === 'tma') {
        await installTelegramHarness(page, {
          colorScheme: notesTheme,
          safeAreaInset: { top: 24, bottom: 24, left: 0, right: 0 },
          contentSafeAreaInset: { top: 8, bottom: 8, left: 0, right: 0 },
        });
      }
      if (notesRuntime === 'pwa') {
        await page.addInitScript(() => {
          const original = window.matchMedia.bind(window);
          window.matchMedia = (query) =>
            query === '(display-mode: standalone)'
              ? { ...original(query), matches: true }
              : original(query);
        });
      }
      await mockNutritionApi(page);
      let consent = 'revoked';
      let note: Record<string, unknown> | null = null;
      const savedNotes: Record<string, unknown>[] = [];
      await page.route('**/api/v1/nutrition-notes/**', async (route) => {
        const path = new URL(route.request().url()).pathname;
        const method = route.request().method();
        if (path.endsWith('/consent')) return route.fulfill({ json: { status: consent } });
        if (path.endsWith('/consent/enable')) {
          consent = 'enabled';
          return route.fulfill({ json: { status: consent } });
        }
        if (path.endsWith('/consent/revoke')) {
          consent = 'revoked';
          note = null;
          return route.fulfill({ json: { status: consent } });
        }
        if (method === 'GET') return route.fulfill({ json: note ? [note] : [] });
        if (method === 'PUT') {
          const savedNote = { meal_type: 'breakfast', ...route.request().postDataJSON() };
          note = savedNote;
          savedNotes.push(savedNote);
          return route.fulfill({ json: savedNote });
        }
        if (method === 'DELETE') {
          note = null;
          return route.fulfill({ status: 204 });
        }
        return route.fulfill({ status: 404 });
      });
      await page.goto('/app?section=nutrition&date=2026-08-19');
      const breakfast = page.getByRole('region', { name: 'Завтрак' });
      await breakfast.getByRole('button', { name: 'Завтрак', exact: true }).click();
      await breakfast.getByRole('button', { name: 'Включить личные отметки' }).click();
      const hunger = breakfast.getByRole('group', { name: 'Голод до еды · необязательно' });
      await expect(hunger.getByRole('button', { name: 'Нет' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      await hunger.getByRole('button', { name: 'Нет' }).click();
      await breakfast.getByLabel('Короткая заметка · необязательно').fill('Синтетический пример');
      await breakfast.getByRole('button', { name: 'Сохранить отметки' }).click();
      await expect(breakfast.getByRole('button', { name: 'Удалить отметку' })).toBeVisible();
      expect(savedNotes[0]?.hunger_before).toBe('none');
      for (const width of [320, 360, 393, 430, 1280]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        await breakfast.scrollIntoViewIfNeeded();
        await page.screenshot({ path: testInfo.outputPath(`notes-${notesTheme}-${width}.png`) });
      }
      const target = hunger.getByRole('button', { name: 'Нет' });
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await target.focus();
      await expect(target).toBeFocused();
      await page.setViewportSize({ width: 393, height: 844 });
      page.once('dialog', (dialog) => void dialog.accept());
      await breakfast.getByRole('button', { name: 'Удалить отметку' }).click();
      await expect(breakfast.getByRole('button', { name: 'Удалить отметку' })).toHaveCount(0);
    });
  }
}

test('Issue 887 real CSV import stays private and repeat requires a decision', async ({ page }) => {
  test.skip(!process.env.PW_REAL_IMPORT_BASE, 'requires isolated local import backend');
  const base = process.env.PW_REAL_IMPORT_BASE!;
  const ownerId = 98_887_000 + (Date.now() % 1_000_000) * 2;
  const auth = await page.request.post(`${base}/api/v1/auth/dev-login`, {
    data: { telegram_user_id: ownerId },
  });
  expect(auth.ok()).toBeTruthy();
  const token = (await auth.json()).access_token as string;
  const otherAuth = await page.request.post(`${base}/api/v1/auth/dev-login`, {
    data: { telegram_user_id: ownerId + 1 },
  });
  expect(otherAuth.ok()).toBeTruthy();
  const otherToken = (await otherAuth.json()).access_token as string;
  await page.clock.setFixedTime(new Date('2024-02-29T12:00:00Z'));
  await mockNutritionApi(
    page,
    'data',
    'female',
    undefined,
    true,
    undefined,
    false,
    undefined,
    token,
  );
  await page.route('**/api/v1/nutrition/imports**', (route) => route.continue());
  await page.route('**/api/v1/nutrition/diary?**', (route) => route.continue());
  const values = ['120', '8', '0', '1', '0', '0', '10', '0', '0', '0'];
  const rows = [
    ['# Food Diary Report - Detailed Report', 'Четверг, февраля 29, 2024'],
    ['# Report Details'],
    [
      'Метка',
      'Кал ( ккал)',
      'Жир( г)',
      'Н/жир( г)',
      'Углев( г)',
      'Клетч( г)',
      'Сахар( г)',
      'Белк( г)',
      'Натри( мг)',
      'Холес( мг)',
      'Калий( мг)',
    ],
    ['Четверг, февраля 29, 2024', ...values],
    ['Завтрак', ...values],
    ['Синтетическое яйцо', ...values],
    ['2 шт'],
    ['Всего', ...values],
  ];
  const csv = rows.map((cells) => cells.map((cell) => `"${cell}"`).join(',')).join('\r\n');
  const file = { name: 'synthetic.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) };
  await page.goto(`${base}/app?section=nutrition`);
  await page.getByRole('button', { name: /Импорт питания/ }).click();
  await page.locator('#nutrition-import-file').setInputFiles(file);
  await page.getByRole('button', { name: 'Проверить файл' }).click();
  await page.getByRole('button', { name: 'Перенести историю питания' }).click();
  await page.getByLabel(/Перенести историю питания/).check();
  await page.getByLabel(/Выбрать строки вручную/).check();
  await page.getByLabel(/Синтетическое яйцо/).check();
  await page.getByRole('button', { name: 'Проверить изменения' }).click();
  await page.getByLabel(/Подтверждаю перенос/).check();
  await page.getByRole('button', { name: 'Перенести историю', exact: true }).click();
  await expect(page.getByText('История перенесена')).toBeVisible();
  await page.getByRole('button', { name: 'Открыть дневник' }).click();
  await page.getByRole('button', { name: 'Завтрак', exact: true }).click();
  await expect(page.getByText('Синтетическое яйцо')).toBeVisible();
  const diaryUrl = `${base}/api/v1/nutrition/diary?diary_date=2024-02-29`;
  const ownDiary = await page.request.get(diaryUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const otherDiary = await page.request.get(diaryUrl, {
    headers: { Authorization: `Bearer ${otherToken}` },
  });
  expect(JSON.stringify(await ownDiary.json())).toContain('Синтетическое яйцо');
  expect(JSON.stringify(await otherDiary.json())).not.toContain('Синтетическое яйцо');
  await page.getByRole('button', { name: /Импорт питания/ }).click();
  await page.locator('#nutrition-import-file').setInputFiles(file);
  await page.getByRole('button', { name: 'Проверить файл' }).click();
  await page.getByRole('button', { name: 'Перенести историю питания' }).click();
  await page.getByLabel(/Перенести историю питания/).check();
  await page.getByLabel(/Добавить отсутствующие/).check();
  await page.getByRole('button', { name: 'Проверить изменения' }).click();
  await expect(page.getByText(/Нужно проверить/)).toBeVisible();
  await page.getByLabel('Пропустить строку из файла').check();
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await page.getByLabel(/Подтверждаю перенос/).check();
  await page.getByRole('button', { name: 'Перенести историю', exact: true }).click();
  await expect(page.getByText(/Добавлено: 0/)).toBeVisible();
  const repeated = await page.request.get(diaryUrl, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const payload = await repeated.json();
  expect(payload.meals.flatMap((meal: { entries: unknown[] }) => meal.entries)).toHaveLength(1);
});

for (const theme of ['light', 'dark'] as const) {
  test(`Issue 887 reviews and confirms history ${theme}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 393, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
    await mockNutritionApi(page);
    const draft = '123e4567-e89b-42d3-a456-426614174000';
    const source = {
      diary_date: '2024-02-29',
      meal_type: 'breakfast',
      food: { name: 'Яйцо' },
      quantity: '2',
      amount_unit: 'piece',
      coordinates: { section: 'report_details', row: 1 },
      diagnostics: [],
    };
    const nutrition = {
      energy_kcal: '120',
      protein_g: '10',
      fat_g: '8',
      carbs_g: '1',
      fiber_g: null,
    };
    let confirmations = 0;
    let histories = 0;
    let empty = true;
    let stale = true;
    let invalid = true;
    await page.route('**/api/v1/nutrition/imports**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/history/confirm')) {
        confirmations++;
        return route.fulfill({
          json: {
            added: 1,
            skipped: 0,
            conflicts: 1,
            entry_ids: [1],
            review_signature: 'b'.repeat(64),
          },
        });
      }
      if (path.endsWith('/history/review')) {
        if (stale) {
          stale = false;
          return route.fulfill({
            status: 409,
            json: { detail: { code: 'preview_changed', message: 'Данные изменились' } },
          });
        }
        const body = route.request().postDataJSON();
        return route.fulfill({
          json: {
            preview_signature: 'a'.repeat(64),
            review_signature: 'b'.repeat(64),
            rows: [
              {
                index: 0,
                action: body.decisions.length
                  ? body.decisions[0].action === 'skip'
                    ? 'skip'
                    : 'add'
                  : invalid
                    ? 'invalid'
                    : 'conflict',
                conflict: !invalid,
                reason: invalid ? 'source_incomplete' : null,
              },
            ],
          },
        });
      }
      if (path.endsWith('/history')) {
        histories++;
        return route.fulfill({
          json: {
            revision: 1,
            preview_signature: 'a'.repeat(64),
            dates: empty ? [] : ['2024-02-29'],
            rows: empty ? [] : [{ index: 0, source, nutrition_amount: nutrition }],
            existing_meals: [
              {
                date: '2024-02-29',
                meal_type: 'breakfast',
                entries: [
                  {
                    id: 1,
                    food_name: 'Яйцо',
                    amount: '1',
                    amount_unit: 'serving',
                    serving_unit: 'piece',
                    nutrition: { ...nutrition, energy_kcal: '100' },
                  },
                ],
              },
            ],
          },
        });
      }
      if (path.endsWith('/catalog'))
        return route.fulfill({
          json: {
            id: draft,
            revision: 1,
            expires_at: '2030-01-01T00:00:00Z',
            source: {},
            preview_signature: 'c'.repeat(64),
            rows: [
              {
                index: 0,
                outcome: 'reuse',
                reason: null,
                food_id: 10,
                suggestions: [],
                suggestions_evaluated: false,
              },
            ],
          },
        });
      return route.fulfill({
        status: 201,
        json: {
          id: draft,
          revision: 1,
          expires_at: '2030-01-01T00:00:00Z',
          rows: [{ index: 0, source }],
          original_totals: [],
          diagnostics: [],
        },
      });
    });
    const capture = async (state: string) => {
      for (const width of [393, 1280]) {
        await page.setViewportSize({ width, height: width === 393 ? 844 : 800 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        await page.screenshot({
          path: testInfo.outputPath(`history-${state}-${theme}-${width}.png`),
          fullPage: true,
        });
      }
      await page.setViewportSize({ width: 393, height: 844 });
    };
    await page.goto('/app?section=nutrition');
    await page.getByRole('button', { name: /Импорт питания/ }).click();
    await page
      .locator('#nutrition-import-file')
      .setInputFiles({ name: 'synthetic.csv', mimeType: 'text/csv', buffer: Buffer.from('test') });
    await page.getByRole('button', { name: 'Проверить файл' }).click();
    await page.getByRole('button', { name: 'Перенести историю питания' }).click();
    expect(histories).toBe(0);
    await capture('disabled');
    await page.getByLabel(/Перенести историю питания/).check();
    await expect(page.getByText(/Записи с датами не найдены/)).toBeVisible();
    await capture('empty');
    await page.getByLabel(/Перенести историю питания/).uncheck();
    empty = false;
    await page.getByLabel(/Перенести историю питания/).check();
    await expect(page.getByLabel(/Добавить отсутствующие/)).toBeVisible();
    await capture('selection');
    await page.getByLabel(/Выбрать строки вручную/).check();
    await capture('manual');
    await page.getByLabel(/Добавить отсутствующие/).check();
    await page.getByRole('button', { name: 'Проверить изменения' }).click();
    await expect(page.getByRole('button', { name: 'Обновить предпросмотр' })).toBeVisible();
    await capture('stale');
    await page.getByRole('button', { name: 'Обновить предпросмотр' }).click();
    await page.getByRole('button', { name: 'Проверить изменения' }).click();
    await expect(page.getByText(/Не хватает данных для переноса/)).toBeVisible();
    await capture('invalid');
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    invalid = false;
    await page.getByRole('button', { name: 'Проверить изменения' }).click();
    await expect(page.getByText(/Разница: ккал \+20/)).toBeVisible();
    await capture('conflict');
    await page.getByLabel('Добавить как отдельное употребление').check();
    await page.getByRole('button', { name: 'Продолжить' }).click();
    await expect(
      page.getByRole('button', { name: 'Перенести историю', exact: true }),
    ).toBeDisabled();
    await capture('confirmation');
    await page.getByLabel(/Подтверждаю перенос/).check();
    await page.getByRole('button', { name: 'Перенести историю', exact: true }).click();
    await expect(page.getByText('История перенесена')).toBeVisible();
    await capture('result');
    expect(confirmations).toBe(1);
  });
}

async function openQuickAdd(page: Page) {
  await page.getByTestId('nutrition-add-product').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Быстрый ввод', exact: true }).click();
}

for (const theme of ['light', 'dark'] as const) {
  test(`Issue 886 reviews recurring portions before saving ${theme}`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 393, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
    await mockNutritionApi(page);
    const source = (index: number, name: string, quantity: string, unit: string) => ({
      source_index: index,
      food_id: index + 10,
      source: { food: { name }, quantity, amount_unit: unit },
      original_total: { facts: { energy_kcal: { value: '112', unit: 'kcal' } } },
      original_detail_cells: [],
    });
    const items = [source(0, 'Йогурт', '150', 'g'), source(1, 'Овсяные хлопья', '50', 'g')];
    const totals = {
      energy_kcal: '295',
      protein_g: '14',
      fat_g: '6',
      carbs_g: '40',
      fiber_g: null,
    };
    const template = {
      id: 77,
      name: 'Мой завтрак',
      total_weight_g: '200',
      totals,
      created_at: '2026-11-01T12:00:00',
      updated_at: '2026-11-01T12:00:00',
      items: items.map((item, index) => ({
        id: index + 1,
        position: index,
        item_kind: 'food',
        food_id: item.food_id,
        recipe_id: null,
        name: item.source.food.name,
        brand: null,
        amount: item.source.quantity,
        amount_unit: 'g',
        weight_g: item.source.quantity,
        nutrition: totals,
        available: true,
      })),
    };
    const draft = '123e4567-e89b-42d3-a456-426614174000';
    const catalog = {
      id: draft,
      revision: 1,
      expires_at: '2030-01-01T00:00:00Z',
      source: {},
      preview_signature: 'a'.repeat(64),
      rows: [
        {
          index: 0,
          outcome: 'reuse',
          reason: null,
          food_id: 10,
          suggestions: [],
          suggestions_evaluated: false,
        },
      ],
    };
    let confirms = 0;
    let suggestionsEmpty = false;
    let suggestionsExpired = false;
    let reviewFail = true;
    const submitted: unknown[] = [];
    await page.route('**/api/v1/nutrition/templates?**', (route) =>
      route.fulfill({ json: { items: [template], total: 1, limit: 50, offset: 0 } }),
    );
    await page.route('**/api/v1/nutrition/imports**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/recurring-meals/confirm')) {
        submitted.push(route.request().postDataJSON());
        confirms++;
        if (confirms === 1) return route.abort('failed');
        if (confirms === 3)
          return route.fulfill({ status: 409, json: { detail: 'preview_changed' } });
        return route.fulfill({
          json: { existing: confirms === 2, template },
        });
      }
      if (path.endsWith('/recurring-meals/review')) {
        if (reviewFail) {
          reviewFail = false;
          return route.fulfill({ status: 503, json: { detail: 'unavailable' } });
        }
        const body = route.request().postDataJSON();
        return route.fulfill({
          json: {
            preview_signature: 'b'.repeat(64),
            items: body.items.map((item: { source_index: number }, index: number) => ({
              item: body.items[index],
              source: items.find((entry) => entry.source_index === item.source_index) ?? null,
              catalog_nutrition: {
                energy_kcal: '105',
                protein_g: '8',
                fat_g: null,
                carbohydrate_g: '10',
              },
              comparison: {
                energy_kcal: index === 0 ? 'different' : 'unknown',
                protein_g: 'unknown',
                fat_g: 'unknown',
                carbohydrate_g: 'unknown',
              },
            })),
          },
        });
      }
      if (path.endsWith('/recurring-meals'))
        return suggestionsExpired
          ? route.fulfill({ status: 410, json: { detail: 'draft_unavailable' } })
          : route.fulfill({
              json: {
                observed_days: 8,
                items: suggestionsEmpty
                  ? []
                  : [
                      {
                        meal_type: 'breakfast',
                        repeat_days: 3,
                        occurrences: [
                          { date: '2026-11-01', items },
                          { date: '2026-11-02', items },
                        ],
                      },
                    ],
              },
            });
      if (path.endsWith('/catalog/confirm'))
        return route.fulfill({
          json: {
            rows: [{ index: 0, outcome: 'reuse', reason: null, food_id: 10 }],
            excluded_rows: [],
          },
        });
      if (path.endsWith('/catalog')) return route.fulfill({ json: catalog });
      return route.fulfill({
        status: 201,
        json: {
          id: draft,
          revision: 1,
          expires_at: '2030-01-01T00:00:00Z',
          rows: [
            {
              index: 0,
              source: {
                food: { name: 'Йогурт' },
                coordinates: { section: 'report_details', row: 1 },
                diagnostics: [],
              },
            },
          ],
          original_totals: [],
          diagnostics: [],
        },
      });
    });
    const capture = async (name: string) => {
      for (const width of [393, 1280]) {
        await page.setViewportSize({ width, height: width === 393 ? 844 : 800 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        await page.screenshot({
          path: testInfo.outputPath(`${name}-${theme}-${width}.png`),
          fullPage: true,
        });
      }
      await page.setViewportSize({ width: 393, height: 844 });
    };
    await page.goto('/app?section=nutrition');
    await page.getByRole('button', { name: /Импорт питания/ }).click();
    await page
      .locator('#nutrition-import-file')
      .setInputFiles({ name: 'synthetic.csv', mimeType: 'text/csv', buffer: Buffer.from('test') });
    await page.getByRole('button', { name: 'Проверить файл' }).click();
    await page.getByRole('button', { name: 'Продолжить' }).click();
    await page.getByRole('button', { name: 'Подтвердить импорт' }).click();
    await capture('import-result');
    await page.getByRole('button', { name: 'Посмотреть предложения' }).click();
    await expect(page.getByText('3 из 8 дней')).toBeVisible();
    await capture('suggestions');
    await page.getByRole('button', { name: 'Проверить состав' }).click();
    await page.getByRole('radio', { name: '2 ноября' }).focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('radio', { name: '2 ноября' })).toBeChecked();
    await page.getByRole('radio', { name: '1 ноября' }).focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('radio', { name: '1 ноября' })).toBeChecked();
    await capture('portions');
    await page.getByLabel('Единица').first().selectOption('');
    await capture('unit-missing');
    await page.getByLabel('Единица').first().selectOption('g');
    await page.getByLabel('Добавить продукт из каталога').fill('рис');
    await page.getByRole('button', { name: 'Найти' }).click();
    await page.getByRole('button', { name: 'Добавить: Рис домашний' }).click();
    await page.getByLabel('Количество').last().fill('100');
    await page.getByLabel('Единица').last().selectOption('g');
    await capture('added-product');
    await page.getByRole('button', { name: 'Удалить Рис домашний' }).click();
    await page.getByRole('button', { name: 'Сравнить КБЖУ' }).click();
    await expect(page.getByRole('alert')).toContainText('Не удалось проверить состав');
    await capture('review-error');
    await page.getByRole('button', { name: 'Сравнить КБЖУ' }).click();
    await expect(
      page.locator('.recurring-meals__item-heading').getByText('Расходится'),
    ).toBeVisible();
    await expect(
      page.locator('.recurring-meals__item-heading').getByText('Нельзя сопоставить'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Сохранить шаблон' })).toBeDisabled();
    await capture('comparison');
    await page.getByRole('checkbox', { name: /Я проверил данные/ }).check();
    await capture('consent');
    await page.getByRole('button', { name: 'Сохранить шаблон' }).click();
    await expect(page.getByRole('alert')).toContainText('Ответ не получен');
    await capture('uncertain');
    await page.getByRole('button', { name: 'Проверить результат' }).click();
    await expect(page.getByText('Такой шаблон уже сохранён')).toBeVisible();
    expect(submitted[0]).toEqual(submitted[1]);
    await capture('existing');
    await page.getByRole('button', { name: 'Открыть шаблон' }).click();
    await expect(page.getByText('Мой завтрак').first()).toBeVisible();
    await capture('template');
    await page.getByRole('button', { name: 'Назад', exact: true }).click();
    await page.getByRole('button', { name: 'К предложениям' }).click();
    await page.getByRole('button', { name: 'Проверить состав' }).click();
    await page.getByRole('button', { name: 'Сравнить КБЖУ' }).click();
    await page.getByRole('checkbox', { name: /Я проверил данные/ }).check();
    await page.getByRole('button', { name: 'Сохранить шаблон' }).click();
    await expect(page.getByRole('alert')).toContainText('Данные изменились');
    await capture('stale');
    await page.getByRole('button', { name: 'Изменить состав' }).click();
    await page.getByRole('button', { name: 'Сравнить КБЖУ' }).click();
    await page.getByRole('checkbox', { name: /Я проверил данные/ }).check();
    await page.getByRole('button', { name: 'Сохранить шаблон' }).click();
    await expect(page.getByRole('heading', { name: 'Шаблон сохранён' })).toBeVisible();
    await capture('saved');
    await page.getByRole('button', { name: 'К предложениям' }).click();
    suggestionsEmpty = true;
    await page.getByRole('button', { name: 'Импорт питания', exact: true }).click();
    await page.getByRole('button', { name: 'Посмотреть предложения' }).click();
    await expect(page.getByText('Повторяющихся сочетаний не найдено.')).toBeVisible();
    await capture('empty');
    await page.getByRole('button', { name: 'Импорт питания', exact: true }).click();
    suggestionsExpired = true;
    await page.getByRole('button', { name: 'Посмотреть предложения' }).click();
    await expect(page.getByRole('alert')).toContainText('Срок хранения импорта мог истечь', {
      timeout: 15000,
    });
    await capture('expired');
  });
}

for (const importTheme of ['light', 'dark'] as const) {
  test(`Issue 885 requires explicit confirmation before catalog import ${importTheme}`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 393, height: 844 });
    await page.emulateMedia({ colorScheme: importTheme, reducedMotion: 'reduce' });
    await page.addInitScript((value) => localStorage.setItem('app-theme', value), importTheme);
    const capture = async (stage: string) => {
      for (const width of [320, 360, 393, 430, 1280]) {
        await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width,
        );
        await page.screenshot({
          path: testInfo.outputPath(`${stage}-${width}.png`),
          fullPage: true,
        });
      }
      await page.setViewportSize({ width: 393, height: 844 });
    };
    await mockNutritionApi(page);
    let confirmations = 0;
    let uploads = 0;
    const validationReports: Array<{ key: string | undefined; body: string | null }> = [];
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    const confirmationRequests: unknown[] = [];
    let corrected = false;
    let skipped = false;
    const row = {
      index: 0,
      status: 'manual_resolution_required',
      source: {
        food: { name: 'Тестовый продукт', kind: 'unknown' },
        coordinates: { section: 'report_details', section_kind: 'detail', row: 1 },
        serving_label: '100 г',
        diagnostics: [],
      },
      action: null,
      issues: [],
    };
    const catalog = () => ({
      id: '123e4567-e89b-42d3-a456-426614174000',
      revision: 1,
      expires_at: '2030-01-01T00:00:00Z',
      source: {},
      preview_signature: 'a'.repeat(64),
      rows: [
        {
          index: 0,
          outcome: skipped ? 'skipped' : corrected ? 'publish' : 'needs_review',
          reason: skipped ? 'user_skipped' : corrected ? null : 'unclassified_food',
          food_id: null,
          product: null,
          suggestions: [],
          suggestions_evaluated: false,
        },
      ],
    });
    await page.route('**/api/v1/nutrition/imports**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/validation-rejection')) {
        validationReports.push({
          key: route.request().headers()['idempotency-key'],
          body: route.request().postData(),
        });
        return route.fulfill({ status: 204, body: '' });
      }
      if (path.endsWith('/catalog/confirm')) {
        confirmations += 1;
        confirmationRequests.push(route.request().postDataJSON());
        if (confirmations === 1) return route.abort('failed');
        return route.fulfill({
          json: {
            rows: [{ index: 0, outcome: 'publish', reason: null, food_id: 12 }],
            excluded_rows: [],
            preview_signature: 'a'.repeat(64),
          },
        });
      }
      if (path.endsWith('/catalog/review')) {
        corrected = true;
        skipped = route
          .request()
          .postDataJSON()
          .choices.some((item: { action: string }) => item.action === 'skip');
        return route.fulfill({ json: catalog() });
      }
      if (path.endsWith('/catalog')) return route.fulfill({ json: catalog() });
      uploads += 1;
      return route.fulfill({
        status: 201,
        json: {
          id: '123e4567-e89b-42d3-a456-426614174000',
          revision: 1,
          expires_at: '2030-01-01T00:00:00Z',
          rows: [row],
          original_totals: [],
          diagnostics: [],
        },
      });
    });
    await page.goto('/app?section=nutrition');
    await page.getByRole('button', { name: /Импорт питания/ }).click();
    await capture('source');
    await page
      .locator('#nutrition-import-file')
      .setInputFiles({ name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('test') });
    await page.getByRole('button', { name: 'Проверить файл' }).click();
    await expect(page.getByRole('alert')).toContainText('Выберите непустой CSV');
    expect(uploads).toBe(0);
    await capture('invalid');
    await page.locator('#nutrition-import-file').setInputFiles({
      name: 'large.csv',
      mimeType: 'text/csv',
      buffer: Buffer.alloc(512 * 1024 + 1),
    });
    await page.getByRole('button', { name: 'Проверить файл' }).click();
    await expect(page.getByRole('alert')).toContainText('Выберите непустой CSV');
    expect(uploads).toBe(0);
    await page
      .locator('#nutrition-import-file')
      .setInputFiles({ name: 'empty.csv', mimeType: 'text/csv', buffer: Buffer.alloc(0) });
    await page.getByRole('button', { name: 'Проверить файл' }).click();
    await expect(page.getByRole('alert')).toContainText('Выберите непустой CSV');
    expect(uploads).toBe(0);
    await expect.poll(() => validationReports.length).toBe(3);
    expect(validationReports.every((entry) => entry.body === null)).toBe(true);
    expect(new Set(validationReports.map((entry) => entry.key)).size).toBe(3);
    expect(validationReports.every((entry) => /^[0-9a-f-]{36}$/.test(entry.key ?? ''))).toBe(true);
    await page
      .locator('#nutrition-import-file')
      .setInputFiles({ name: 'example.csv', mimeType: 'text/csv', buffer: Buffer.from('test') });
    await page.getByRole('button', { name: 'Проверить файл' }).click();
    await expect(page.getByText('Тестовый продукт')).toBeVisible();
    await capture('preview');
    await page.getByRole('button', { name: 'Разобрать' }).click();
    await capture('correction');
    await page.locator('#kind-0').selectOption('standard_food');
    await page.locator('#basis-0').selectOption('per_100_g');
    for (const [field, value] of [
      ['energy', '65'],
      ['protein', '4'],
      ['fat', '3'],
      ['carbs', '5'],
    ] as const)
      await page.locator(`#${field}-0`).fill(value);
    await page.getByRole('checkbox', { name: /Я проверил/ }).check();
    await page.getByRole('button', { name: 'Проверить продукт' }).click();
    await page.getByRole('button', { name: 'Разобрать' }).click();
    await page.getByRole('button', { name: 'Пропустить', exact: true }).click();
    await capture('skipped');
    await page.getByRole('button', { name: 'Разобрать' }).click();
    await page.getByRole('button', { name: 'Вернуть на проверку' }).click();
    const continueButton = page.getByRole('button', { name: 'Продолжить' });
    await continueButton.scrollIntoViewIfNeeded();
    await continueButton.focus();
    await expect(continueButton).toBeFocused();
    const buttonRect = await continueButton.boundingBox();
    const dockRect = await page.locator('#appBottomNav').boundingBox();
    if (buttonRect && dockRect)
      expect(buttonRect.y + buttonRect.height).toBeLessThanOrEqual(dockRect.y);
    await page.keyboard.press('Enter');
    await capture('confirmation');
    expect(confirmations).toBe(0);
    await page.getByRole('button', { name: 'Подтвердить импорт' }).click();
    await expect(page.getByRole('alert')).toContainText('Ответ не получен');
    await expect(page.getByText('Добавлено: 1')).toHaveCount(0);
    await capture('uncertain');
    await page.reload();
    await page.getByRole('button', { name: /Импорт питания/ }).click();
    await expect(page.getByRole('heading', { name: 'Проверить результат импорта' })).toBeVisible();
    await capture('recovery');
    await page.evaluate(() => {
      const key = 'nutrition-import-confirm-v1';
      const saved = JSON.parse(sessionStorage.getItem(key)!);
      saved.expiresAt = 1;
      sessionStorage.setItem(key, JSON.stringify(saved));
    });
    await page.reload();
    await page.getByRole('button', { name: /Импорт питания/ }).click();
    await page.getByRole('button', { name: 'Проверить результат' }).click();
    await expect(page.getByRole('alert')).toContainText('Результат неизвестен');
    expect(confirmations).toBe(1);
    await page.evaluate(() => {
      const key = 'nutrition-import-confirm-v1';
      const saved = JSON.parse(sessionStorage.getItem(key)!);
      saved.expiresAt = Date.parse('2030-01-01T00:00:00Z');
      sessionStorage.setItem(key, JSON.stringify(saved));
    });
    await page.reload();
    await page.getByRole('button', { name: /Импорт питания/ }).click();
    await page.getByRole('button', { name: 'Проверить результат' }).click();
    await expect(page.getByText('Добавлено: 1')).toBeVisible();
    await capture('result');
    expect(confirmations).toBe(2);
    expect(confirmationRequests[0]).toEqual(confirmationRequests[1]);
    expect(pageErrors).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      393,
    );
  });
}

for (const realTheme of ['light', 'dark'] as const) {
  for (const sourceFormat of ['CSV', 'PDF'] as const) {
    for (const runtime of ['web', 'tma', 'pwa'] as const) {
      test.describe(`Issue 888 ${runtime}`, () => {
        test.use({ serviceWorkers: runtime === 'pwa' ? 'allow' : 'block' });
        test(`Issue 885 real synthetic ${sourceFormat} import ${realTheme}`, async ({
          page,
        }, testInfo) => {
          test.skip(!process.env.PW_REAL_IMPORT_BASE, 'requires isolated local import backend');
          test.setTimeout(120_000);
          const base = process.env.PW_REAL_IMPORT_BASE!;
          const ownerId =
            (realTheme === 'light' ? 98885101 : 98885102) +
            (testInfo.project.name === 'webkit' ? 10 : 0) +
            (sourceFormat === 'PDF' ? 20 : 0) +
            (runtime === 'tma' ? 1000 : runtime === 'pwa' ? 2000 : 0);
          const productName = `Синтетический продукт UI 885 ${runtime} ${sourceFormat} ${realTheme} ${testInfo.project.name} ${Date.now()}`;
          const auth = await page.request.post(`${base}/api/v1/auth/dev-login`, {
            data: { telegram_user_id: ownerId },
          });
          expect(auth.ok()).toBeTruthy();
          const token = (await auth.json()).access_token as string;
          await page.setViewportSize({ width: 393, height: 844 });
          await page.emulateMedia({ colorScheme: realTheme, reducedMotion: 'reduce' });
          await page.addInitScript((value) => localStorage.setItem('app-theme', value), realTheme);
          if (runtime === 'tma') {
            await installTelegramHarness(page, {
              colorScheme: realTheme,
              safeAreaInset: { top: 24, bottom: 24, left: 0, right: 0 },
              contentSafeAreaInset: { top: 8, bottom: 8, left: 0, right: 0 },
            });
          }
          if (runtime === 'pwa') {
            await page.addInitScript(() => {
              const original = window.matchMedia.bind(window);
              window.matchMedia = (query) =>
                query === '(display-mode: standalone)'
                  ? { ...original(query), matches: true }
                  : original(query);
            });
          }
          await mockNutritionApi(
            page,
            'data',
            'female',
            undefined,
            true,
            undefined,
            false,
            undefined,
            token,
          );
          await page.route('**/api/v1/nutrition/imports**', (route) => route.continue());
          if (runtime === 'tma')
            await page.route('**/api/v1/auth/telegram/init', (route) =>
              route.fulfill({ json: { access_token: token, token_type: 'bearer' } }),
            );
          const capture = async (stage: string) => {
            for (const width of [320, 360, 393, 430, 1280]) {
              await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
              expect(
                await page.evaluate(() => document.documentElement.scrollWidth),
              ).toBeLessThanOrEqual(width);
              await page.screenshot({
                path: testInfo.outputPath(`${stage}-${width}.png`),
                fullPage: true,
              });
            }
            await page.setViewportSize({ width: 393, height: 844 });
          };
          const nutrient = ['65', '3', '0', '5', '0', '0', '4', '1', '0', '0'];
          const csvRows = [
            ['# Food Diary Report - Detailed Report', 'Четверг, февраля 29, 2024'],
            ['# Report Details'],
            [
              'Метка',
              'Кал ( ккал)',
              'Жир( г)',
              'Н/жир( г)',
              'Углев( г)',
              'Клетч( г)',
              'Сахар( г)',
              'Белк( г)',
              'Натри( мг)',
              'Холес( мг)',
              'Калий( мг)',
            ],
            ['Четверг, февраля 29, 2024', ...nutrient],
            ['Завтрак', ...nutrient],
            ['Синтетический продукт UI 885', ...nutrient],
            ['100 г'],
            ['Всего', ...nutrient],
          ];
          const csv = csvRows
            .map((cells) => cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(','))
            .join('\r\n');
          await page.goto(`${base}/app?section=nutrition`);
          if (runtime === 'tma') {
            await expect
              .poll(() =>
                page.evaluate(
                  () =>
                    (
                      window as unknown as { __yfcTmaHarness?: { state(): { ready: number } } }
                    ).__yfcTmaHarness?.state().ready ?? 0,
                ),
              )
              .toBeGreaterThan(0);
          }
          if (runtime === 'pwa') {
            expect(
              await page.evaluate(() => matchMedia('(display-mode: standalone)').matches),
            ).toBe(true);
            await page.evaluate(() => navigator.serviceWorker.ready);
            if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))))
              await page.reload();
            await expect
              .poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller)))
              .toBe(true);
          }
          await page.getByRole('button', { name: /Импорт питания/ }).click();
          await capture('source-real');
          if (sourceFormat === 'PDF')
            await page
              .locator('#nutrition-import-file')
              .setInputFiles(resolve('..', '.artifacts/runtime/tmp/issue885-synthetic.pdf'));
          else
            await page.locator('#nutrition-import-file').setInputFiles({
              name: 'synthetic.csv',
              mimeType: 'text/csv',
              buffer: Buffer.from(csv),
            });
          const uploadResponse = page.waitForResponse(
            (response) =>
              new URL(response.url()).pathname === '/api/v1/nutrition/imports' &&
              response.request().method() === 'POST',
          );
          await page.getByRole('button', { name: 'Проверить файл' }).click();
          const uploaded = await uploadResponse;
          expect(uploaded.request().headers().authorization === `Bearer ${token}`).toBe(true);
          expect(uploaded.status()).toBe(201);
          await expect(
            page.getByText(
              sourceFormat === 'PDF' ? 'Synthetic food' : 'Синтетический продукт UI 885',
            ),
          ).toBeVisible();
          await capture('preview-real');
          await page.getByRole('button', { name: 'Разобрать' }).click();
          await capture('correction-real');
          await page.locator('#name-0').fill(productName);
          await page.locator('#kind-0').selectOption('standard_food');
          await page.locator('#basis-0').selectOption('per_100_g');
          for (const [field, value] of [
            ['energy', '65'],
            ['protein', '4'],
            ['fat', '3'],
            ['carbs', '5'],
          ] as const)
            await page.locator(`#${field}-0`).fill(value);
          await page.getByRole('checkbox', { name: /Я проверил/ }).check();
          await page.getByRole('button', { name: 'Проверить продукт' }).click();
          await expect(page.locator('#name-0')).toHaveCount(0);
          await expect(page.getByText('Можно добавить', { exact: false }).first()).toBeVisible();
          const continueButton = page.getByRole('button', { name: 'Продолжить' });
          await continueButton.focus();
          await expect(continueButton).toBeFocused();
          await page.keyboard.press('Enter');
          await capture('confirmation-real');
          await page.getByRole('button', { name: 'Подтвердить импорт' }).click();
          await expect(page.getByText('Добавлено: 1')).toBeVisible();
          await capture('result-real');
          const second = await page.request.post(`${base}/api/v1/auth/dev-login`, {
            data: { telegram_user_id: ownerId + 100 },
          });
          const secondToken = (await second.json()).access_token as string;
          const search = await page.request.get(
            `${base}/api/v1/nutrition/foods/search?q=${encodeURIComponent(productName)}`,
            { headers: { Authorization: `Bearer ${secondToken}` } },
          );
          expect(search.ok()).toBeTruthy();
          expect(JSON.stringify(await search.json())).toContain(productName);
          if (runtime === 'pwa') {
            const cachedPrivateRequests = await page.evaluate(async () => {
              const requests = await Promise.all(
                (await caches.keys()).map(async (key) => (await caches.open(key)).keys()),
              );
              return requests
                .flat()
                .filter((request) => new URL(request.url).pathname.startsWith('/api/')).length;
            });
            expect(cachedPrivateRequests).toBe(0);
          }
        });
      });
    }
  }
}

for (const conflictTheme of ['light', 'dark'] as const) {
  test(`Issue 885 shows catalog conflict before reuse ${conflictTheme}`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 393, height: 844 });
    await page.emulateMedia({ colorScheme: conflictTheme, reducedMotion: 'reduce' });
    await page.addInitScript((value) => localStorage.setItem('app-theme', value), conflictTheme);
    await mockNutritionApi(page);
    let reuse = false;
    let confirmed = 0;
    const preview = () => ({
      id: 'conflict-draft',
      revision: 1,
      expires_at: '2030-01-01T00:00:00Z',
      source: {},
      preview_signature: 'b'.repeat(64),
      rows: [
        {
          index: 0,
          outcome: reuse ? 'reuse' : 'conflict',
          reason: reuse ? 'user_selected_existing' : 'catalog_facts_or_identity_conflict',
          food_id: 12,
          product: null,
          suggestions: [],
          suggestions_evaluated: false,
        },
      ],
    });
    await page.route('**/api/v1/nutrition/foods/12', (route) =>
      route.fulfill({
        json: {
          id: 12,
          name: 'Продукт каталога',
          brand: null,
          nutrition_basis_kind: 'per_100_g',
          energy_kcal_per_100g: '65',
          protein_g_per_100g: '4',
          fat_g_per_100g: '3',
          carbs_g_per_100g: '5',
        },
      }),
    );
    await page.route('**/api/v1/nutrition/imports**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.endsWith('/catalog/review')) {
        reuse = true;
        return route.fulfill({ json: preview() });
      }
      if (path.endsWith('/catalog/confirm')) {
        confirmed++;
        return route.fulfill({
          json: {
            rows: [{ index: 0, outcome: 'reuse', reason: 'user_selected_existing', food_id: 12 }],
            excluded_rows: [],
            preview_signature: 'b'.repeat(64),
          },
        });
      }
      if (path.endsWith('/catalog')) return route.fulfill({ json: preview() });
      return route.fulfill({
        status: 201,
        json: {
          id: 'conflict-draft',
          revision: 1,
          rows: [
            {
              index: 0,
              source: {
                food: { name: 'Строка файла' },
                coordinates: { section: 'report_details', row: 1 },
                serving_label: '1 шт.',
                diagnostics: [],
              },
            },
          ],
          original_totals: [],
          diagnostics: [],
        },
      });
    });
    await page.goto('/app?section=nutrition');
    await page.getByRole('button', { name: /Импорт питания/ }).click();
    await page
      .locator('#nutrition-import-file')
      .setInputFiles({ name: 'example.csv', mimeType: 'text/csv', buffer: Buffer.from('test') });
    await page.getByRole('button', { name: 'Проверить файл' }).click();
    await page.getByRole('button', { name: 'Разобрать' }).click();
    await expect(page.getByText(/В каталоге: Продукт каталога/)).toBeVisible();
    for (const width of [393, 1280]) {
      await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
      await page.screenshot({ path: testInfo.outputPath(`conflict-${width}.png`), fullPage: true });
    }
    await page.getByRole('button', { name: 'Использовать существующий продукт' }).click();
    await page.getByRole('button', { name: 'Продолжить' }).click();
    expect(confirmed).toBe(0);
    await page.getByRole('button', { name: 'Подтвердить импорт' }).click();
    await expect(page.getByText('Использовано повторно: 1')).toBeVisible();
    expect(confirmed).toBe(1);
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`#1436 status disclosure remains usable in ${theme}`, async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-08-19T09:00:00+03:00'));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
    await mockNutritionApi(page);
    let writes = 0;
    page.on('request', (request) => {
      if (
        request.method() === 'PUT' &&
        new URL(request.url()).pathname === '/api/v1/nutrition/diary/status'
      )
        writes += 1;
    });
    await page.goto('/app?section=nutrition');
    const card = page.locator('.nutrition-completeness');
    const toggle = card.getByRole('button', { name: /Изменить статус/ });
    for (const width of [320, 360, 393, 430, 1280]) {
      await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await toggle.scrollIntoViewIfNeeded();
      await page.screenshot({ path: testInfo.outputPath(`${width}-page.png`), fullPage: true });
      await card.screenshot({ path: testInfo.outputPath(`${width}-closed.png`) });
      const visibleName = await toggle.evaluate((el) =>
        Array.from(el.children)
          .map((child) => child.firstChild?.textContent?.trim())
          .join(' '),
      );
      await expect(toggle).toHaveAccessibleName(new RegExp('^' + visibleName));
      await toggle.hover();
      const hoverColor = await toggle.evaluate((el) => {
        const probe = document.createElement('span');
        probe.style.backgroundColor = 'var(--surface-hover)';
        el.append(probe);
        const value = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return value;
      });
      await expect(toggle).toHaveCSS('background-color', hoverColor);
      await toggle.focus();
      await expect(toggle).toHaveCSS('outline-width', '1px');
      await page.keyboard.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      const action = card.getByRole('button', { name: 'День заполнен' });
      await expect(action).toBeVisible();
      await card.screenshot({ path: testInfo.outputPath(`${width}-open.png`) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await action.scrollIntoViewIfNeeded();
      const dock = page.locator('#appBottomNav');
      if (await dock.isVisible()) {
        const [actionBox, dockBox] = await Promise.all([action.boundingBox(), dock.boundingBox()]);
        const overlaps =
          actionBox!.x < dockBox!.x + dockBox!.width &&
          actionBox!.x + actionBox!.width > dockBox!.x &&
          actionBox!.y < dockBox!.y + dockBox!.height &&
          actionBox!.y + actionBox!.height > dockBox!.y;
        expect(overlaps).toBe(false);
      }
      await toggle.focus();
      await page.keyboard.press('Space');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(toggle).toBeFocused();
    }
    expect(writes).toBe(0);
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`#1436 empty, loading and error states in ${theme}`, async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-08-19T09:00:00+03:00'));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
    await mockNutritionApi(page);
    await page.route('**/api/v1/nutrition/diary?*', (route) =>
      route.fulfill({
        json: {
          diary_date: '2026-08-19',
          timezone: 'Europe/Moscow',
          meals: ['breakfast', 'lunch', 'dinner', 'snacks'].map((meal_type) => ({
            meal_type,
            entries: [],
            totals: zeroNutrition,
          })),
          totals: zeroNutrition,
          targets: null,
          remaining: null,
          status: 'unlogged',
          status_is_explicit: false,
          repeat_candidate: null,
        },
      }),
    );
    let release = () => {};
    const response = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/nutrition/diary/status', async (route) => {
      await response;
      await route.fulfill({ status: 503, json: { detail: 'Нет соединения' } });
    });
    await page.goto('/app?section=nutrition');
    const card = page.locator('.nutrition-completeness');
    await card.getByRole('button', { name: /Изменить статус/ }).click();
    await expect(card.getByRole('button', { name: 'День заполнен' })).toBeDisabled();
    await expect(card.getByRole('button', { name: 'Без приёмов пищи' })).toBeEnabled();
    for (const width of [320, 360, 393, 430, 1280]) {
      await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
      await card.screenshot({ path: testInfo.outputPath(`${width}-empty.png`) });
    }
    await card.getByRole('button', { name: 'Заполнен частично' }).click();
    await expect(card.getByRole('button', { name: 'Заполнен частично' })).toBeDisabled();
    await expect(card.getByRole('status')).toHaveText('Сохраняем статус…');
    for (const width of [320, 360, 393, 430, 1280]) {
      await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
      await card.screenshot({ path: testInfo.outputPath(`${width}-loading.png`) });
    }
    release();
    await expect(card.getByRole('alert')).toBeVisible();
    for (const width of [320, 360, 393, 430, 1280]) {
      await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
      const retry = card.getByRole('button', { name: 'Повторить', exact: true });
      await expect(retry).toBeVisible();
      expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await card.screenshot({ path: testInfo.outputPath(`${width}-error.png`) });
    }
  });
}

if (process.env.MACRO_NATIVE_ZOOM === '1') {
  for (const theme of ['light', 'dark'] as const) {
    test(`native Chromium 200 percent zoom ${theme}`, async () => {
      test.setTimeout(90_000);
      const extension = resolve('../.artifacts/runtime/tests/1435-zoom-extension');
      await mkdir(extension, { recursive: true });
      await writeFile(
        resolve(extension, 'manifest.json'),
        JSON.stringify({
          manifest_version: 3,
          name: 'YFC local zoom test',
          version: '1.0',
          permissions: ['tabs'],
          background: { service_worker: 'background.js' },
        }),
      );
      await writeFile(
        resolve(extension, 'background.js'),
        'chrome.runtime.onInstalled.addListener(() => {});',
      );
      const context = await chromium.launchPersistentContext('', {
        headless: true,
        channel: 'chromium',
        viewport: { width: 1280, height: 900 },
        args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
      });
      try {
        const worker =
          context.serviceWorkers()[0] ??
          (await context.waitForEvent('serviceworker', { timeout: 15_000 }));
        const page = context.pages()[0] ?? (await context.newPage());
        await page.clock.setFixedTime(new Date('2026-08-19T09:00:00+03:00'));
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
        await mockNutritionApi(page);
        await page.goto(
          new URL(
            '/app?section=nutrition',
            process.env.PW_BASE_URL ?? `http://127.0.0.1:${process.env.PW_PREVIEW_PORT ?? '4173'}`,
          ).toString(),
        );
        const summary = nutritionDaySummary(page);
        await expect(summary.getByRole('progressbar')).toHaveCount(4);
        await page.evaluate(() => document.fonts.ready);
        const zoom = await worker.evaluate<number>(`(async () => {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          await chrome.tabs.setZoom(tab.id, 2);
          return chrome.tabs.getZoom(tab.id);
        })()`);
        expect(zoom).toBe(2);
        for (const width of [320, 360, 393, 430, 1280]) {
          await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
          expect(
            await worker.evaluate<number>(
              `(async () => { const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); return chrome.tabs.getZoom(tab.id); })()`,
            ),
          ).toBe(2);
          const metrics = await page.evaluate(() => ({
            dpr: devicePixelRatio,
            innerWidth,
            clientWidth: document.documentElement.clientWidth,
            scrollWidth: document.documentElement.scrollWidth,
          }));
          console.log('NATIVE_ZOOM', JSON.stringify({ theme, width, zoom, ...metrics }));
          expect(metrics.dpr).toBe(2);
          expect(Math.abs(metrics.innerWidth - width / 2)).toBeLessThanOrEqual(1);
          expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
          const targets = summary.locator('.nutrition-target');
          await expect(targets).toHaveCount(4);
          for (const label of ['Калории', 'Белки', 'Жиры', 'Углеводы']) {
            const summaryLabel = targets
              .locator('.nutrition-target__summary')
              .getByText(label, { exact: true });
            await expect(summaryLabel).toHaveCount(1);
            await expect(summaryLabel).toBeVisible();
          }
          const fits = await summary.evaluate((root) => {
            const card = root.getBoundingClientRect();
            const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
              if (!walker.currentNode.textContent?.trim()) continue;
              const clippedLabel = walker.currentNode.parentElement?.closest(
                '.data-viz-progress__label',
              );
              if (clippedLabel) {
                const style = getComputedStyle(clippedLabel);
                const bounds = clippedLabel.getBoundingClientRect();
                if (
                  style.overflow === 'hidden' &&
                  style.position === 'absolute' &&
                  bounds.width <= 1 &&
                  bounds.height <= 1
                )
                  continue;
              }
              const range = document.createRange();
              range.selectNodeContents(walker.currentNode);
              for (const rect of range.getClientRects())
                if (rect.width && (rect.left < card.left || rect.right > card.right)) return false;
            }
            return true;
          });
          console.log('SUMMARY_TEXT_FITS', JSON.stringify({ theme, width, fits }));
          if (process.env.MACRO_BEFORE !== '1') expect(fits).toBe(true);
          if (process.env.MACRO_ZOOM_CAPTURE_DIR) {
            await mkdir(process.env.MACRO_ZOOM_CAPTURE_DIR, { recursive: true });
            const cdp = await context.newCDPSession(page);
            for (const [part, element] of [
              ['top', summary],
              ['middle', targets.nth(1)],
              ['bottom', targets.last()],
            ] as const) {
              await element.evaluate((node) => node.scrollIntoView({ block: 'start' }));
              const capture = await cdp.send('Page.captureScreenshot', {
                format: 'png',
                fromSurface: true,
              });
              await writeFile(
                resolve(
                  process.env.MACRO_ZOOM_CAPTURE_DIR,
                  `chromium-${theme}-${width}-${part}.png`,
                ),
                Buffer.from(capture.data, 'base64'),
              );
            }
            await cdp.detach();
          }
        }
      } finally {
        await context.close();
      }
    });
  }
}

if (process.env.ISSUE_984_CAPTURE_DIR) {
  test('issue 984 AFTER Nutrition captures', async ({ browser, baseURL }, testInfo) => {
    test.setTimeout(120_000);
    const root = process.env.ISSUE_984_CAPTURE_DIR!;
    await mkdir(resolve(root, 'screens'), { recursive: true });
    await mkdir(resolve(root, 'video'), { recursive: true });
    for (const theme of ['light', 'dark'] as const) {
      const context = await browser.newContext({
        baseURL,
        colorScheme: theme,
        viewport: { width: 393, height: 852 },
        recordVideo: { dir: testInfo.outputPath('raw-video'), size: { width: 393, height: 852 } },
      });
      const page = await context.newPage();
      const video = page.video();
      const writes: string[] = [];
      page.on('request', (request) => {
        const url = new URL(request.url());
        if (
          ['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method()) &&
          /\/nutrition\/(diary|hydration)/.test(url.pathname) &&
          !url.pathname.endsWith('/preview')
        )
          writes.push(`${request.method()} ${url.pathname}`);
      });
      await page.clock.setFixedTime(new Date('2026-08-19T09:00:00+03:00'));
      await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
      await mockNutritionApi(page);
      await page.goto('/app?section=nutrition');
      for (const width of [320, 360, 393, 430]) {
        await page.setViewportSize({ width, height: 852 });
        await expect(nutritionDaySummary(page)).toBeVisible();
        await page.screenshot({
          path: resolve(
            root,
            'screens',
            `nutrition-day-${testInfo.project.name}-${theme}-${width}.png`,
          ),
          fullPage: true,
          animations: 'disabled',
        });
        await page.getByRole('button', { name: 'Добавить еду в текущий приём пищи' }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.screenshot({
          path: resolve(
            root,
            'screens',
            `nutrition-picker-${testInfo.project.name}-${theme}-${width}.png`,
          ),
          animations: 'disabled',
        });
        await page.getByRole('button', { name: 'Закрыть добавление' }).click();
      }
      await page.setViewportSize({ width: 393, height: 852 });
      await page.getByRole('button', { name: 'Настройки КБЖУ' }).click();
      await page.waitForTimeout(250);
      await page.getByRole('button', { name: 'К дневнику' }).click();
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.getByRole('button', { name: 'Настройки КБЖУ' }).click();
      await page.waitForTimeout(250);
      await page.getByRole('button', { name: 'К дневнику' }).click();
      expect(writes).toEqual([]);
      await context.close();
      if (!video) throw new Error('Nutrition video was not recorded');
      await copyFile(
        await video.path(),
        resolve(root, 'video', `nutrition-${testInfo.project.name}-${theme}.webm`),
      );
    }
  });
}

test('nutrition date survives a visit to Progress', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.clock.setFixedTime(new Date('2026-08-19T09:00:00+03:00'));
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition');
  const week = page.getByRole('navigation', { name: 'Неделя дневника' });
  await week.getByRole('button', { name: /18 августа/ }).click();
  await expect(week.getByRole('button', { name: /18 августа/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const breakfast = page.getByRole('region', { name: 'Завтрак' });
  await breakfast.getByRole('button', { name: 'Завтрак', exact: true }).click();
  await expect(breakfast.getByRole('button', { name: 'Завтрак', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await page.evaluate(() => window.scrollTo(0, 450));
  const savedScroll = await page.evaluate(() => window.scrollY);
  expect(savedScroll).toBeGreaterThan(0);
  await page.evaluate(() =>
    document.addEventListener(
      'click',
      (event) => {
        const target = event.target;
        if (target instanceof Element && target.closest('.app-bottom-nav__btn'))
          sessionStorage.setItem('issue984-scroll-at-click', String(window.scrollY));
      },
      true,
    ),
  );
  const dock = page.getByRole('navigation', { name: 'Основная навигация' });
  await dock.getByRole('link', { name: 'Прогресс' }).click();
  const departureScroll = Number(
    await page.evaluate(() => sessionStorage.getItem('issue984-scroll-at-click')),
  );
  expect(departureScroll).toBeGreaterThan(0);
  await expect(page.getByRole('heading', { name: 'Прогресс', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: '7 дней' }).click();
  await page.getByRole('tab', { name: 'Свой период' }).click();
  await page.getByLabel('Начало периода').fill('2026-07-19');
  await page.getByLabel('Конец периода').fill('2026-08-18');
  await page.getByRole('heading', { name: 'Прогресс', exact: true }).click();
  await dock.getByRole('link', { name: 'Питание' }).click();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(departureScroll);
  await expect(week.getByRole('button', { name: /18 августа/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(breakfast.getByRole('button', { name: 'Завтрак', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await dock.getByRole('link', { name: 'Прогресс' }).click();
  await expect(page.getByRole('tab', { name: '7 дней' })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('tab', { name: 'Свой период' }).click();
  await expect(page.getByLabel('Начало периода')).toHaveValue('2026-07-19');
  await expect(page.getByLabel('Конец периода')).toHaveValue('2026-08-18');
});

test('macro summary remains readable across viewport sizes', async ({ page }, testInfo) => {
  const theme = process.env.MACRO_THEME === 'dark' ? 'dark' : 'light';
  await page.clock.setFixedTime(new Date('2026-08-19T09:00:00+03:00'));
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition');
  const summary = nutritionDaySummary(page);
  await expect(summary.getByRole('progressbar')).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [320, 360, 393, 430, 1280]) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
    await expect(summary).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const targets = summary.locator('.nutrition-target');
    await expect(targets).toHaveCount(4);
    const boxes = await targets.evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return { x: box.x, y: box.y };
      }),
    );
    expect(
      await targets
        .locator('.nutrition-target__summary > *, .nutrition-target > small')
        .evaluateAll((elements) =>
          elements.every((element) => element.scrollWidth <= element.clientWidth + 1),
        ),
    ).toBe(true);
    if (process.env.MACRO_BEFORE !== '1') {
      expect(boxes[1]!.y).toBeCloseTo(boxes[0]!.y, 0);
    }
    await expect(
      summary.getByRole('progressbar', { name: /Калории: 2\s020 из 2\s000 ккал/ }),
    ).toBeVisible();
    await expect(summary.getByText('Немного выше ориентира: 20 ккал')).toBeVisible();
    const measurement = await summary.evaluate((element) => ({
      height: element.getBoundingClientRect().height,
      visibleActions: [...document.querySelectorAll('button, a[href]')].filter((control) => {
        const box = control.getBoundingClientRect();
        const style = getComputedStyle(control);
        return (
          /^(Добавить еду|Добавить воду|Настройки КБЖУ|Изменить на эту дату)$/.test(
            control.textContent?.trim() ?? '',
          ) &&
          box.width > 0 &&
          box.height > 0 &&
          box.top >= 0 &&
          box.bottom <= innerHeight &&
          style.visibility !== 'hidden' &&
          style.display !== 'none'
        );
      }).length,
    }));
    console.log(JSON.stringify({ browser: testInfo.project.name, width, ...measurement }));
    if (process.env.MACRO_CAPTURE_DIR) {
      await mkdir(process.env.MACRO_CAPTURE_DIR, { recursive: true });
      await summary.screenshot({
        path: resolve(
          process.env.MACRO_CAPTURE_DIR,
          `${testInfo.project.name}-${theme}-${width}.png`,
        ),
      });
    }
  }
});

for (const theme of ['light', 'dark'] as const) {
  for (const state of ['zero', 'unknown', 'excess'] as const) {
    test(`macro summary ${state} ${theme}`, async ({ page }, testInfo) => {
      await page.clock.setFixedTime(new Date('2026-08-19T09:00:00+03:00'));
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
      await mockNutritionApi(page);
      const targets = { energy_kcal: '2000', protein_g: '140', fat_g: '70', carbs_g: '220' };
      const totals =
        state === 'zero'
          ? { ...zeroNutrition }
          : {
              ...zeroNutrition,
              energy_kcal: state === 'excess' ? '2400' : '1200',
              protein_g: state === 'unknown' ? null : '150',
              fat_g: '30',
              carbs_g: '100',
            };
      const remaining =
        state === 'zero'
          ? { ...targets }
          : {
              energy_kcal: state === 'excess' ? '-400' : '800',
              protein_g: state === 'unknown' ? null : '-10',
              fat_g: '40',
              carbs_g: '120',
            };
      await page.route('**/api/v1/nutrition/diary?*', (route) =>
        route.fulfill({
          json: {
            diary_date: '2026-08-19',
            timezone: 'Europe/Moscow',
            meals: ['breakfast', 'lunch', 'dinner', 'snacks'].map((meal_type) => ({
              meal_type,
              entries: [],
              totals: zeroNutrition,
            })),
            totals,
            targets,
            remaining,
            status: 'incomplete',
            status_is_explicit: false,
          },
        }),
      );
      await page.goto('/app?section=nutrition');
      const summary = nutritionDaySummary(page);
      await expect(summary.locator('.nutrition-target')).toHaveCount(4);
      if (state === 'zero') await expect(summary.getByText('Осталось 2 000 ккал')).toBeVisible();
      if (state === 'unknown') {
        await expect(summary.getByText('Нет данных', { exact: true })).toBeVisible();
        await expect(summary.getByText('Цель: 140 г')).toBeVisible();
      }
      if (state === 'excess')
        await expect(summary.getByText('Выше ориентира на 400 ккал')).toBeVisible();
      for (const width of [393, 1280]) {
        await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        if (process.env.MACRO_STATE_CAPTURE_DIR) {
          await mkdir(process.env.MACRO_STATE_CAPTURE_DIR, { recursive: true });
          await summary.screenshot({
            path: resolve(
              process.env.MACRO_STATE_CAPTURE_DIR,
              `${testInfo.project.name}-${theme}-${width}-${state}.png`,
            ),
          });
        }
      }
    });
  }
}

const CAPTURE_974_AFTER = process.env.CAPTURE_974_AFTER === '1';
const ISSUE_974_AFTER_DIR = resolve(
  process.env.CAPTURE_974_AFTER_DIR ??
    resolve(
      process.cwd(),
      '..',
      'docs',
      'ux',
      'final-issues-acceptance',
      'evidence',
      '869-contrast-rework-20261013',
      'after',
    ),
);

const zeroNutrition = {
  energy_kcal: '0.00',
  protein_g: '0.000',
  fat_g: '0.000',
  carbs_g: '0.000',
  fiber_g: null,
};

const yogurtEntry: FoodDiaryEntry = {
  id: 21,
  diary_date: '2026-08-19',
  meal_type: 'breakfast',
  food_id: 3,
  recipe_id: null,
  entry_kind: 'food',
  logged_at: null,
  food_name: 'Греческий йогурт',
  food_brand: 'YFC Foods',
  amount: '180.000',
  amount_unit: 'g',
  weight_g: '180.000',
  serving_amount: null,
  serving_unit: null,
  serving_weight_g: null,
  nutrition: {
    energy_kcal: '153.00',
    protein_g: '17.100',
    fat_g: '3.600',
    carbs_g: '10.800',
    fiber_g: null,
  },
  created_at: '2026-08-19T07:00:00Z',
  updated_at: '2026-08-19T07:00:00Z',
};

const oatmealFood = {
  id: 7,
  name: 'Овсяная каша',
  brand: null,
  barcode: null,
  energy_kcal_per_100g: '360.00',
  protein_g_per_100g: '12.000',
  fat_g_per_100g: '6.000',
  carbs_g_per_100g: '62.000',
  fiber_g_per_100g: '8.000',
  standard_serving_amount: '1.000',
  standard_serving_unit: 'serving',
  standard_serving_weight_g: '50.000',
  food_type: 'system',
  is_favorite: true,
  last_used_at: '2026-08-18T07:00:00Z',
  created_at: '2026-07-01T07:00:00Z',
  updated_at: '2026-07-01T07:00:00Z',
};

const riceFood = {
  ...oatmealFood,
  id: 8,
  name: 'Рис домашний',
  energy_kcal_per_100g: '130.00',
  protein_g_per_100g: '2.700',
  fat_g_per_100g: '0.300',
  carbs_g_per_100g: '28.000',
  standard_serving_amount: null,
  standard_serving_unit: null,
  standard_serving_weight_g: null,
};

const importedRiceFood = {
  ...riceFood,
  id: 82,
  name: 'Рис белый приготовленный, без добавления масла',
  food_type: 'user',
  is_favorite: false,
  catalog_quality: 'private',
};

const verifiedRiceFood = {
  ...riceFood,
  id: 83,
  name: 'Рис бурый нешлифованный, отварной',
  food_type: 'system',
  is_favorite: false,
  catalog_quality: 'verified',
};

const localPotatoFoods = [
  {
    ...riceFood,
    id: 84,
    name: 'Картофель запечённый, способ приготовления не указан',
    energy_kcal_per_100g: '93.00',
    food_type: 'system',
    is_favorite: false,
    catalog_quality: 'verified',
  },
  {
    ...riceFood,
    id: 85,
    name: 'Картофель отварной, способ приготовления не указан',
    energy_kcal_per_100g: '87.00',
    food_type: 'system',
    is_favorite: false,
    catalog_quality: 'verified',
  },
  {
    ...riceFood,
    id: 86,
    name: 'Картофель фри из свежего картофеля, жареный',
    energy_kcal_per_100g: '289.00',
    food_type: 'system',
    is_favorite: false,
    catalog_quality: 'verified',
  },
].map((food) => ({ ...food, nutrition_basis_kind: 'per_100_g' as const }));

const externalRiceFoods = [
  {
    name: 'Рис белый приготовленный, без добавления масла',
    external_id: '2708408',
    energy_kcal_per_100g: '130.00',
  },
  {
    name: 'Рис бурый приготовленный, без добавления масла',
    external_id: '2708414',
    energy_kcal_per_100g: '123.00',
  },
  {
    name: 'Рис дикий приготовленный, без добавления масла',
    external_id: '2708424',
    energy_kcal_per_100g: '101.00',
  },
].map(({ name, external_id, energy_kcal_per_100g }) => ({
  name,
  brand: null,
  barcode: null,
  energy_kcal_per_100g,
  protein_g_per_100g: '2.700',
  fat_g_per_100g: '0.300',
  carbs_g_per_100g: '28.000',
  fiber_g_per_100g: '0.400',
  standard_serving_amount: null,
  standard_serving_unit: null,
  standard_serving_weight_g: null,
  external_id,
  source: {
    provider: 'usda_fdc',
    attribution: 'U.S. Department of Agriculture, FoodData Central',
    source_url: `https://fdc.nal.usda.gov/fdc-app.html#/food-details/${external_id}/nutrients`,
    license: 'CC0-1.0',
    license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  },
}));

const externalPotatoFoods = [
  {
    name: 'Картофель запечённый, способ приготовления не указан',
    external_id: '2709383',
    energy_kcal_per_100g: '93.00',
  },
  {
    name: 'Картофель отварной, способ приготовления не указан',
    external_id: '2709385',
    energy_kcal_per_100g: '87.00',
  },
  {
    name: 'Картофель фри из свежего картофеля, жареный',
    external_id: '2709458',
    energy_kcal_per_100g: '289.00',
  },
  {
    name: 'Картофель жареный по-домашнему из свежего картофеля',
    external_id: '2709474',
    energy_kcal_per_100g: '185.00',
  },
  {
    name: 'Картофельное пюре, способ приготовления не указан',
    external_id: '2709492',
    energy_kcal_per_100g: '113.00',
  },
].map(({ name, external_id, energy_kcal_per_100g }) => ({
  name,
  brand: null,
  barcode: null,
  energy_kcal_per_100g,
  protein_g_per_100g: '2.000',
  fat_g_per_100g: '0.500',
  carbs_g_per_100g: '20.000',
  fiber_g_per_100g: '2.000',
  standard_serving_amount: null,
  standard_serving_unit: null,
  standard_serving_weight_g: null,
  external_id,
  source: {
    provider: 'usda_fdc',
    attribution: 'U.S. Department of Agriculture, FoodData Central',
    source_url: `https://fdc.nal.usda.gov/fdc-app.html#/food-details/${external_id}/nutrients`,
    license: 'CC0-1.0',
    license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  },
}));

const externalEggFoods = [
  {
    name: 'Яйцо целое варёное или пашот',
    external_id: '2707154',
    energy_kcal_per_100g: '155.00',
  },
  {
    name: 'Яйцо целое жареное без добавления масла',
    external_id: '2707156',
    energy_kcal_per_100g: '174.00',
  },
  {
    name: 'Яйцо целое жареное с растительным маслом',
    external_id: '2707158',
    energy_kcal_per_100g: '196.00',
  },
  {
    name: 'Яйцо целое жареное со сливочным маслом',
    external_id: '2707159',
    energy_kcal_per_100g: '196.00',
  },
].map(({ name, external_id, energy_kcal_per_100g }) => ({
  name,
  brand: null,
  barcode: null,
  energy_kcal_per_100g,
  protein_g_per_100g: '13.000',
  fat_g_per_100g: '14.000',
  carbs_g_per_100g: '1.000',
  fiber_g_per_100g: '0.000',
  standard_serving_amount: null,
  standard_serving_unit: null,
  standard_serving_weight_g: null,
  external_id,
  source: {
    provider: 'usda_fdc',
    attribution: 'U.S. Department of Agriculture, FoodData Central',
    source_url: `https://fdc.nal.usda.gov/fdc-app.html#/food-details/${external_id}/nutrients`,
    license: 'CC0-1.0',
    license_url: 'https://creativecommons.org/publicdomain/zero/1.0/',
  },
}));

async function mockNutritionApi(
  page: Page,
  hydrationState: 'data' | 'empty' | 'error' | 'loading' = 'data',
  profileSex: 'female' | null = 'female',
  hydrationPercent?: number,
  hydrationGoalEnabled = true,
  repeatCandidate?: { source_date: string; source_meal_type: 'lunch'; entry_count: number },
  filterHydrationByDate = false,
  sharedHydrationEntries?: HydrationEntry[],
  accessToken = 'e2e-token',
) {
  let releaseHydrationLoading = () => {};
  const hydrationLoading = new Promise<void>((resolve) => {
    releaseHydrationLoading = resolve;
  });
  let entries: FoodDiaryEntry[] = [yogurtEntry];
  let suggestionCommitCount = 0;
  let lastSuggestionCommit: unknown = null;
  const hydrationEntries: HydrationEntry[] =
    sharedHydrationEntries ??
    (hydrationState === 'empty'
      ? []
      : [
          {
            id: 81,
            volume_ml: 350,
            beverage_type: 'water',
            occurred_at: '2026-08-19T06:10:00Z',
            diary_date: '2026-08-19',
            timezone: 'Europe/Moscow',
            source: 'quick_preset',
            created_at: '2026-08-19T09:10:00',
            updated_at: '2026-08-19T09:10:00',
          },
          {
            id: 82,
            volume_ml: 500,
            beverage_type: 'tea',
            occurred_at: '2026-08-19T09:40:00Z',
            diary_date: '2026-08-19',
            timezone: 'Europe/Moscow',
            source: 'manual',
            created_at: '2026-08-19T12:40:00',
            updated_at: '2026-08-19T12:40:00',
          },
        ]);
  let dayStatus: 'incomplete' | 'complete' = 'incomplete';
  const plannerTargets = {
    energy_kcal: '2000.00',
    protein_g: '140.000',
    fat_g: '70.000',
    carbs_g: '220.000',
  };
  const plannerPlanned = {
    energy_kcal: '360.00',
    protein_g: '12.000',
    fat_g: '6.000',
    carbs_g: '62.000',
    fiber_g: '8.000',
  };
  const plannerRemaining = {
    energy_kcal: '1640.00',
    protein_g: '128.000',
    fat_g: '64.000',
    carbs_g: '158.000',
  };
  const plannerItem = {
    id: 101,
    meal_type: 'breakfast',
    position: 0,
    item_kind: 'food',
    food_id: oatmealFood.id,
    recipe_id: null,
    source_template_id: null,
    name: oatmealFood.name,
    brand: oatmealFood.brand,
    amount: '100.000',
    amount_unit: 'g',
    weight_g: '100.000',
    nutrition: plannerPlanned,
    available: true,
    message: null,
    status: 'planned' as const,
    diary_entry_id: null,
  };
  let plannerRevision = 1;
  let plannerStatus: 'planned' | 'consumed' | 'skipped' = 'planned';
  let plannerDiaryEntryId: number | null = null;
  type MockGroceryItem = {
    id: number;
    source_kind: 'generated' | 'manual';
    food_id: number | null;
    name: string;
    brand: string | null;
    amount: string | null;
    amount_unit: 'g' | 'ml' | 'piece' | 'serving' | null;
    checked: boolean;
    owned: boolean;
    sources: Array<{
      plan_item_id: number;
      recipe_id: number | null;
      plan_date: string;
      meal_type: 'breakfast' | 'lunch' | 'dinner' | 'snacks';
      recipe_name: string;
    }>;
  };
  let groceryGenerated = false;
  let groceryItems: MockGroceryItem[] = [
    {
      id: 301,
      source_kind: 'generated' as const,
      food_id: oatmealFood.id,
      name: oatmealFood.name,
      brand: oatmealFood.brand,
      amount: '150.000',
      amount_unit: 'g' as const,
      checked: false,
      owned: false,
      sources: [
        {
          plan_item_id: 101,
          recipe_id: 41,
          plan_date: '2026-08-19',
          meal_type: 'breakfast' as const,
          recipe_name: 'Каша с яблоком',
        },
      ],
    },
  ];
  const groceryResponse = () => ({
    id: 55,
    week_start: '2026-08-17',
    week_end: '2026-08-23',
    generated: groceryGenerated,
    refresh_required: false,
    updated_at: '2026-08-19T08:00:00',
    items: groceryGenerated ? groceryItems : [],
    stale_sources: [],
  });
  const plannerDay = (planDate: string) => ({
    plan_date: planDate,
    timezone: 'Europe/Moscow',
    revision: planDate === '2026-08-19' ? plannerRevision : 0,
    slots: ['breakfast', 'lunch', 'dinner', 'snacks'].map((meal_type) => ({
      meal_type,
      items:
        meal_type === 'breakfast' && planDate === '2026-08-19'
          ? [{ ...plannerItem, status: plannerStatus, diary_entry_id: plannerDiaryEntryId }]
          : [],
      planned:
        meal_type === 'breakfast' && planDate === '2026-08-19' ? plannerPlanned : zeroNutrition,
    })),
    planned: planDate === '2026-08-19' ? plannerPlanned : zeroNutrition,
    targets: plannerTargets,
    remaining: planDate === '2026-08-19' ? plannerRemaining : plannerTargets,
    nutrition_complete: false,
    updated_at: null,
    replayed: false,
  });

  await page.addInitScript((value) => {
    sessionStorage.setItem('fit_access_token', value);
  }, accessToken);
  await page.route('**/api/v1/**', async (route: Route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === '/api/v1/nutrition-notes/consent') {
      return route.fulfill({ json: { status: 'revoked' } });
    }
    if (path === '/api/v1/public/config') {
      return route.fulfill({
        json: {
          app_env: 'test',
          enable_dev_auth: true,
          enable_web_auth: false,
          enable_email_auth: false,
          telegram_bot_username: '',
          oauth_providers: [],
        },
      });
    }
    if (path === '/api/v1/me') {
      return route.fulfill({
        json: {
          id: 1,
          telegram_user_id: 2001,
          username: 'nutrition_user',
          first_name: 'Анна',
          is_coach: false,
          is_admin: false,
          has_active_program: false,
          has_workout_history: false,
          onboarding: { status: 'complete', required_fields: [], missing_fields: [] },
          profile: {
            full_name: 'Анна Петрова',
            sex: profileSex,
            timezone: 'Europe/Moscow',
            goal: 'maintenance',
            kbju: null,
          },
          trainer: null,
        },
      });
    }
    if (path === '/api/v1/auth/telegram/init') {
      return route.fulfill({
        json: { access_token: 'telegram-hydration-token', token_type: 'bearer' },
      });
    }
    if (path === '/api/v1/nutrition/hydration' && request.method() === 'GET') {
      if (hydrationState === 'loading') await hydrationLoading;
      if (hydrationState === 'error') {
        return route.fulfill({ status: 503, json: { detail: 'Гидратация временно недоступна' } });
      }
      const targetMl = hydrationPercent == null ? 2200 : 1000;
      const dayEntries = filterHydrationByDate
        ? hydrationEntries.filter(
            (entry) => entry.diary_date === url.searchParams.get('diary_date'),
          )
        : hydrationEntries;
      const totalMl =
        hydrationPercent == null
          ? dayEntries.reduce((sum, entry) => sum + entry.volume_ml, 0)
          : Math.round((targetMl * hydrationPercent) / 100);
      return route.fulfill({
        json: {
          diary_date: url.searchParams.get('diary_date') || '2026-08-19',
          timezone: 'Europe/Moscow',
          total_ml: totalMl,
          goal:
            hydrationState === 'empty'
              ? null
              : {
                  id: 1,
                  enabled: hydrationGoalEnabled,
                  target_ml: hydrationGoalEnabled ? targetMl : null,
                  source: 'national_academies_beverages',
                  method_version: 'nasem-ai-2005-observed-beverages-v1',
                  reference_scope: 'beverages',
                  sex: 'female',
                  adult_confirmed: true,
                  effective_from: '2026-08-19',
                  effective_to: null,
                  created_at: '2026-08-19T08:00:00',
                },
          progress_percent:
            hydrationState === 'empty' || !hydrationGoalEnabled
              ? null
              : (hydrationPercent ?? Math.round((totalMl * 1000) / targetMl) / 10),
          entries: hydrationPercent == null ? dayEntries : [],
          presets: [
            { id: null, label: 'Стакан', volume_ml: 250, beverage_type: 'water', is_default: true },
            {
              id: null,
              label: 'Большой стакан',
              volume_ml: 350,
              beverage_type: 'water',
              is_default: true,
            },
            {
              id: null,
              label: 'Бутылка',
              volume_ml: 500,
              beverage_type: 'water',
              is_default: true,
            },
            {
              id: 7,
              label: 'Термокружка',
              volume_ml: 420,
              beverage_type: 'tea',
              is_default: false,
            },
          ],
          last_logged_at: dayEntries[0]?.occurred_at ?? null,
          reminder_suppression_key: dayEntries.length ? 'hydration-logged:1:2026-08-19' : null,
          action_url: '/app?section=nutrition&date=2026-08-19&hydration=quick',
        },
      });
    }
    if (path === '/api/v1/nutrition/hydration/entries/v2' && request.method() === 'POST') {
      const body = request.postDataJSON() as {
        volume_ml: number;
        beverage_type: HydrationEntry['beverage_type'];
        diary_date: string;
        source: string;
      };
      const created: HydrationEntry = {
        id: 90 + hydrationEntries.length,
        volume_ml: body.volume_ml,
        beverage_type: body.beverage_type,
        occurred_at: '2026-08-19T10:00:00Z',
        diary_date: body.diary_date,
        timezone: 'Europe/Moscow',
        source: body.source,
        created_at: '2026-08-19T13:00:00',
        updated_at: '2026-08-19T13:00:00',
      };
      hydrationEntries.unshift(created);
      return route.fulfill({ status: 201, json: created });
    }
    if (path.startsWith('/api/v1/nutrition/hydration/entries/') && request.method() === 'DELETE') {
      const [rawId, mode] = (path.split('/').at(-1) ?? '').split('-');
      const index = hydrationEntries.findIndex((entry) => entry.id === Number(rawId));
      const entry = hydrationEntries[index];
      if (!mode) return route.fulfill({ status: 409 });
      if (!entry) return route.fulfill({ status: 404 });
      const expected = request.postDataJSON() as Pick<
        HydrationEntry,
        'created_at' | 'updated_at' | 'diary_date'
      >;
      if (
        entry.created_at !== expected.created_at ||
        entry.updated_at !== expected.updated_at ||
        entry.diary_date !== expected.diary_date ||
        (mode === 'undo' && entry.source === 'history_edit')
      )
        return route.fulfill({ status: 409, json: { detail: 'Запись изменилась.' } });
      hydrationEntries.splice(index, 1);
      return route.fulfill({ status: 204, body: '' });
    }
    if (path.startsWith('/api/v1/nutrition/hydration/entries/') && request.method() === 'PATCH') {
      const id = Number(path.split('/').at(-1));
      const body = request.postDataJSON() as Partial<HydrationEntry>;
      const index = hydrationEntries.findIndex((entry) => entry.id === id);
      const current = hydrationEntries[index];
      if (current)
        hydrationEntries[index] = {
          ...current,
          ...body,
          diary_date: body.occurred_at?.slice(0, 10) ?? current.diary_date,
          source: 'history_edit',
          updated_at: '2026-08-19T13:00:00.000001',
        };
      return route.fulfill({ json: hydrationEntries.find((entry) => entry.id === id) });
    }
    if (path === '/api/v1/nutrition/hydration/goal' && request.method() === 'POST') {
      return route.fulfill({
        json: {
          id: 2,
          enabled: true,
          target_ml: 2200,
          source: 'national_academies_beverages',
          method_version: 'nasem-ai-2005-observed-beverages-v1',
          reference_scope: 'beverages',
          sex: 'female',
          adult_confirmed: true,
          effective_from: '2026-08-19',
          effective_to: null,
          created_at: '2026-08-19T13:00:00',
        },
      });
    }
    if (path === '/api/v1/nutrition/hydration/presets' && request.method() === 'POST') {
      return route.fulfill({
        status: 200,
        json: { id: 8, ...request.postDataJSON(), is_default: false },
      });
    }
    if (path.startsWith('/api/v1/nutrition/hydration/presets/') && request.method() === 'DELETE') {
      return route.fulfill({ status: 204, body: '' });
    }
    if (path === '/api/v1/nutrition/targets/for-date' && request.method() === 'GET') {
      return route.fulfill({
        json: {
          date: url.searchParams.get('target_date'),
          origin: 'base',
          day_type: null,
          week_type: null,
          frozen: dayStatus === 'complete',
          target: { id: 1, calories: 2000, protein_g: 140, fat_g: 70, carbs_g: 220 },
        },
      });
    }
    if (path === '/api/v1/nutrition/diary' && request.method() === 'GET') {
      return route.fulfill({
        json: {
          diary_date: url.searchParams.get('diary_date') || '2026-08-19',
          timezone: 'Europe/Moscow',
          meals: [
            {
              meal_type: 'breakfast',
              entries,
              totals: entries.length ? yogurtEntry.nutrition : zeroNutrition,
            },
            { meal_type: 'lunch', entries: [], totals: zeroNutrition },
            { meal_type: 'dinner', entries: [], totals: zeroNutrition },
            { meal_type: 'snacks', entries: [], totals: zeroNutrition },
          ],
          totals: repeatCandidate
            ? yogurtEntry.nutrition
            : {
                energy_kcal: '2020.00',
                protein_g: '141.000',
                fat_g: '69.000',
                carbs_g: '221.000',
                fiber_g: null,
              },
          targets: {
            energy_kcal: '2000.00',
            protein_g: '140.000',
            fat_g: '70.000',
            carbs_g: '220.000',
          },
          remaining: repeatCandidate
            ? {
                energy_kcal: '1847.00',
                protein_g: '122.900',
                fat_g: '66.400',
                carbs_g: '209.200',
              }
            : {
                energy_kcal: '-20.00',
                protein_g: '-1.000',
                fat_g: '1.000',
                carbs_g: '-1.000',
              },
          status: entries.length ? dayStatus : 'unlogged',
          status_is_explicit: dayStatus === 'complete',
          repeat_candidate: repeatCandidate ?? null,
        },
      });
    }
    if (path === '/api/v1/nutrition/plans/day' && request.method() === 'GET') {
      return route.fulfill({ json: plannerDay(url.searchParams.get('plan_date') || '2026-08-19') });
    }
    if (path === '/api/v1/nutrition/grocery-list' && request.method() === 'GET') {
      return route.fulfill({ json: groceryResponse() });
    }
    if (path === '/api/v1/nutrition/grocery-list' && request.method() === 'PUT') {
      groceryGenerated = true;
      return route.fulfill({ json: groceryResponse() });
    }
    if (path === '/api/v1/nutrition/grocery-list/items' && request.method() === 'POST') {
      const body = request.postDataJSON() as {
        name: string;
        amount: string | null;
        amount_unit: 'g' | 'ml' | 'piece' | 'serving' | null;
      };
      groceryItems = [
        ...groceryItems,
        {
          id: 302,
          source_kind: 'manual' as const,
          food_id: null,
          name: body.name,
          brand: null,
          amount: body.amount,
          amount_unit: body.amount_unit,
          checked: false,
          owned: false,
          sources: [],
        },
      ];
      return route.fulfill({ status: 201, json: groceryResponse() });
    }
    if (path.startsWith('/api/v1/nutrition/grocery-list/items/') && request.method() === 'PATCH') {
      const id = Number(path.split('/').at(-1));
      const body = request.postDataJSON() as Partial<(typeof groceryItems)[number]>;
      groceryItems = groceryItems.map((item) => (item.id === id ? { ...item, ...body } : item));
      return route.fulfill({ json: groceryResponse() });
    }
    if (path.startsWith('/api/v1/nutrition/grocery-list/items/') && request.method() === 'DELETE') {
      const id = Number(path.split('/').at(-1));
      groceryItems = groceryItems.filter((item) => item.id !== id);
      return route.fulfill({ json: groceryResponse() });
    }
    if (path === '/api/v1/nutrition/plans/week' && request.method() === 'GET') {
      const days = [
        '2026-08-17',
        '2026-08-18',
        '2026-08-19',
        '2026-08-20',
        '2026-08-21',
        '2026-08-22',
        '2026-08-23',
      ].map(plannerDay);
      return route.fulfill({
        json: {
          week_start: '2026-08-17',
          week_end: '2026-08-23',
          timezone: 'Europe/Moscow',
          days,
          planned: plannerPlanned,
          targets: plannerTargets,
          remaining: plannerRemaining,
          nutrition_complete: false,
        },
      });
    }
    if (path === '/api/v1/nutrition/plans/suggestions' && request.method() === 'GET') {
      return route.fulfill({
        json: {
          mode: 'deterministic',
          diary_date: url.searchParams.get('plan_date') || '2026-08-19',
          targets: plannerTargets,
          remaining: plannerRemaining,
          remaining_confidence: 'exact',
          limitations: ['Это варианты из уже сохранённых продуктов, рецептов и шаблонов.'],
          max_candidates: 6,
          candidates: [
            {
              candidate_id: 'food:7',
              candidate_kind: 'food',
              identity_id: 7,
              name: oatmealFood.name,
              items: [
                {
                  position: 0,
                  item_kind: 'food',
                  food_id: oatmealFood.id,
                  recipe_id: null,
                  name: oatmealFood.name,
                  brand: oatmealFood.brand,
                  amount: '100.000',
                  amount_unit: 'g',
                  nutrition: plannerPlanned,
                  nutrition_confidence: 'exact',
                },
              ],
              nutrition: plannerPlanned,
              nutrition_confidence: 'exact',
              sources: ['recent'],
              reasons: ['recent'],
            },
          ],
        },
      });
    }
    if (
      (path === '/api/v1/nutrition/plans/suggestions/preview' ||
        path === '/api/v1/nutrition/diary/suggestions/preview') &&
      request.method() === 'POST'
    ) {
      const body = request.postDataJSON() as {
        diary_date?: string;
        plan_date?: string;
        meal_type: string;
        items: { position?: number; food_id: number; amount: string; amount_unit: string }[];
      };
      const planPreview = path.includes('/plans/');
      const date = body.diary_date ?? body.plan_date ?? '2026-08-19';
      const amount = Number(body.items[0]?.amount ?? '100') / 100;
      const addition = {
        energy_kcal: String(Number(oatmealFood.energy_kcal_per_100g) * amount),
        protein_g: String(Number(oatmealFood.protein_g_per_100g) * amount),
        fat_g: planPreview ? String(Number(oatmealFood.fat_g_per_100g) * amount) : null,
        carbs_g: String(Number(oatmealFood.carbs_g_per_100g) * amount),
        fiber_g: String(Number(oatmealFood.fiber_g_per_100g) * amount),
      };
      const before = planPreview ? plannerPlanned : yogurtEntry.nutrition;
      const after = {
        energy_kcal: String(Number(before.energy_kcal) + Number(addition.energy_kcal)),
        protein_g: String(Number(before.protein_g) + Number(addition.protein_g)),
        fat_g:
          before.fat_g === null || addition.fat_g === null
            ? null
            : String(Number(before.fat_g) + Number(addition.fat_g)),
        carbs_g: String(Number(before.carbs_g) + Number(addition.carbs_g)),
        fiber_g:
          before.fiber_g === null || addition.fiber_g === null
            ? null
            : String(Number(before.fiber_g) + Number(addition.fiber_g)),
      };
      return route.fulfill({
        json: {
          diary_date: date,
          meal_type: body.meal_type,
          items: body.items.map((item, index) => ({
            ...item,
            position: item.position ?? index,
            recipe_id: null,
            nutrition: addition,
          })),
          before,
          addition,
          after,
          diary: yogurtEntry.nutrition,
          planned: plannerPlanned,
          projected_after: after,
          targets: plannerTargets,
          target_id: 1,
          target_source: 'manual',
          target_effective_from: date,
          target_weight_kg: null,
          target_goal: null,
          target_estimated_bmr_kcal: null,
          target_estimated_tdee_kcal: null,
          constraint_status: 'not_set',
          constraint_messages: [],
          preference_message: null,
          preview_token: createHash('sha256').update(JSON.stringify(body)).digest('hex'),
        },
      });
    }
    if (path === '/api/v1/nutrition/plans/fill' && request.method() === 'POST') {
      plannerRevision += 1;
      return route.fulfill({ json: plannerDay('2026-08-19') });
    }
    if (path === '/api/v1/nutrition/plans/items/101/action' && request.method() === 'POST') {
      const body = request.postDataJSON() as { action: 'consume' | 'skip' };
      plannerRevision += 1;
      plannerStatus = body.action === 'skip' ? 'skipped' : 'consumed';
      plannerDiaryEntryId = body.action === 'skip' ? null : 222;
      return route.fulfill({
        json: {
          action: body.action,
          item: {
            ...plannerItem,
            status: plannerStatus,
            diary_entry_id: plannerDiaryEntryId,
          },
          day: plannerDay('2026-08-19'),
          diary_entry_id: plannerDiaryEntryId,
          replayed: false,
          diagnostic: body.action === 'skip' ? 'planned_item_skipped' : 'planned_item_consumed',
        },
      });
    }
    if (path === '/api/v1/nutrition/diary/suggestions' && request.method() === 'GET') {
      const suggestions: NutritionSuggestionsResponse = {
        mode: 'deterministic',
        diary_date: url.searchParams.get('diary_date') || '2026-08-19',
        targets: {
          energy_kcal: '2000.00',
          protein_g: '140.000',
          fat_g: '70.000',
          carbs_g: '220.000',
        },
        remaining: {
          energy_kcal: '500.00',
          protein_g: '30.000',
          fat_g: null,
          carbs_g: '60.000',
        },
        remaining_confidence: 'partial',
        remaining_includes_plan: false,
        not_calculable: false,
        limitations: ['Часть БЖУ неизвестна: неполные записи не превращаются в нули.'],
        max_candidates: 6,
        candidates: [
          {
            candidate_id: 'food:7',
            candidate_kind: 'food',
            identity_id: 7,
            name: oatmealFood.name,
            items: [
              {
                position: 0,
                item_kind: 'food',
                food_id: oatmealFood.id,
                recipe_id: null,
                name: oatmealFood.name,
                brand: oatmealFood.brand,
                amount: '100.000',
                amount_unit: 'g',
                nutrition: {
                  energy_kcal: oatmealFood.energy_kcal_per_100g,
                  protein_g: oatmealFood.protein_g_per_100g,
                  fat_g: null,
                  carbs_g: oatmealFood.carbs_g_per_100g,
                  fiber_g: oatmealFood.fiber_g_per_100g,
                },
                nutrition_confidence: 'partial',
              },
            ],
            nutrition: {
              energy_kcal: oatmealFood.energy_kcal_per_100g,
              protein_g: oatmealFood.protein_g_per_100g,
              fat_g: null,
              carbs_g: oatmealFood.carbs_g_per_100g,
              fiber_g: oatmealFood.fiber_g_per_100g,
            },
            nutrition_confidence: 'partial',
            sources: ['recent'],
            reasons: ['recent', 'protein_fit', 'partial_nutrition'],
          },
        ],
      };
      return route.fulfill({ json: suggestions });
    }
    if (path === '/api/v1/nutrition/diary/suggestions/commit' && request.method() === 'POST') {
      suggestionCommitCount += 1;
      lastSuggestionCommit = request.postDataJSON();
      return route.fulfill({
        status: 201,
        json: {
          operation_kind: 'suggestion',
          diary_date: '2026-08-19',
          meal_type: 'dinner',
          entries: [],
          replayed: false,
        },
      });
    }
    if (path === '/api/v1/nutrition/foods/recent') {
      return route.fulfill({ json: { items: [oatmealFood], total: 1, limit: 12, offset: 0 } });
    }
    if (path === '/api/v1/nutrition/foods/favorites') {
      return route.fulfill({ json: { items: [oatmealFood], total: 1, limit: 12, offset: 0 } });
    }
    if (path === '/api/v1/nutrition/recipes' && request.method() === 'GET') {
      return route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } });
    }
    if (path === '/api/v1/nutrition/templates' && request.method() === 'GET') {
      return route.fulfill({ json: { items: [], total: 0, limit: 50, offset: 0 } });
    }
    if (path === '/api/v1/nutrition/foods/search') {
      const includeExternal = url.searchParams.get('include_external') === 'true';
      const query = url.searchParams.get('q') ?? '';
      const isPotatoSearch = query.includes('картофель');
      const isEggSearch = query.includes('яйцо');
      const isGenericStateSearch = isPotatoSearch || isEggSearch;
      const externalFoods = isPotatoSearch
        ? externalPotatoFoods
        : isEggSearch
          ? externalEggFoods
          : externalRiceFoods;
      return route.fulfill({
        json: {
          items: isGenericStateSearch ? [] : [riceFood],
          external_items: includeExternal ? externalFoods : [],
          total: isGenericStateSearch ? 0 : 1,
          limit: 20,
          offset: 0,
          provider_status: includeExternal ? 'available' : 'not_requested',
          provider_statuses: includeExternal
            ? [
                { provider: 'open_food_facts', status: 'available', result_count: 0 },
                {
                  provider: 'usda_fdc',
                  status: 'available',
                  result_count: externalFoods.length,
                },
              ]
            : [],
        },
      });
    }
    if (path === '/api/v1/nutrition/foods' && request.method() === 'POST') {
      return route.fulfill({ status: 201, json: importedRiceFood });
    }
    if (path === '/api/v1/nutrition/diary/status' && request.method() === 'PUT') {
      dayStatus = 'complete';
      return route.fulfill({
        json: {
          diary_date: '2026-08-19',
          timezone: 'Europe/Moscow',
          meals: [
            { meal_type: 'breakfast', entries, totals: yogurtEntry.nutrition },
            { meal_type: 'lunch', entries: [], totals: zeroNutrition },
            { meal_type: 'dinner', entries: [], totals: zeroNutrition },
            { meal_type: 'snacks', entries: [], totals: zeroNutrition },
          ],
          totals: yogurtEntry.nutrition,
          targets: null,
          remaining: null,
          status: dayStatus,
          status_is_explicit: true,
        },
      });
    }
    if (path === '/api/v1/nutrition/diary/entries' && request.method() === 'POST') {
      const body = request.postDataJSON() as {
        diary_date: string;
        meal_type: FoodDiaryEntry['meal_type'];
        logged_at?: string | null;
        quick_add?: {
          name?: string | null;
          energy_kcal: number;
          protein_g?: number | null;
          fat_g?: number | null;
          carbs_g?: number | null;
        };
        food_id?: number | null;
        amount?: number;
        amount_unit?: 'g' | 'serving';
      };
      const isQuick = Boolean(body.quick_add);
      const selectedFood = body.food_id === importedRiceFood.id ? importedRiceFood : oatmealFood;
      const created: FoodDiaryEntry = {
        ...yogurtEntry,
        id: 22,
        diary_date: body.diary_date,
        meal_type: body.meal_type,
        food_id: isQuick ? null : selectedFood.id,
        entry_kind: isQuick ? 'quick_add' : 'food',
        logged_at: body.logged_at ?? null,
        food_name: body.quick_add?.name || (isQuick ? 'Быстрый ввод' : selectedFood.name),
        food_brand: null,
        amount:
          !isQuick && selectedFood.id === importedRiceFood.id
            ? String(body.amount ?? 100)
            : '1.000',
        amount_unit:
          !isQuick && selectedFood.id === importedRiceFood.id
            ? (body.amount_unit ?? 'g')
            : 'serving',
        weight_g:
          !isQuick && selectedFood.id === importedRiceFood.id
            ? String(body.amount ?? 100)
            : '50.000',
        serving_amount: !isQuick && selectedFood.id === importedRiceFood.id ? null : '1.000',
        serving_unit: !isQuick && selectedFood.id === importedRiceFood.id ? null : 'serving',
        serving_weight_g: !isQuick && selectedFood.id === importedRiceFood.id ? null : '50.000',
        nutrition: isQuick
          ? {
              energy_kcal: String(body.quick_add?.energy_kcal ?? 0),
              protein_g:
                body.quick_add?.protein_g == null ? null : String(body.quick_add.protein_g),
              fat_g: body.quick_add?.fat_g == null ? null : String(body.quick_add.fat_g),
              carbs_g: body.quick_add?.carbs_g == null ? null : String(body.quick_add.carbs_g),
              fiber_g: null,
            }
          : selectedFood.id === importedRiceFood.id
            ? {
                energy_kcal: '130.00',
                protein_g: '2.700',
                fat_g: '0.300',
                carbs_g: '28.000',
                fiber_g: '0.400',
              }
            : {
                energy_kcal: '180.00',
                protein_g: '6.000',
                fat_g: '3.000',
                carbs_g: '31.000',
                fiber_g: '4.000',
              },
      };
      entries = [...entries, created];
      return route.fulfill({ status: 201, json: created });
    }
    if (path === '/api/v1/nutrition/diary/copy/product/preview' && request.method() === 'POST') {
      const body = request.postDataJSON() as {
        source_entry_id: number;
        source_date: string;
        target_date: string;
        source_meal_type: FoodDiaryEntry['meal_type'];
        target_meal_type: FoodDiaryEntry['meal_type'];
      };
      const source = entries.find((entry) => entry.id === body.source_entry_id);
      if (!source) return route.fulfill({ status: 404, json: { detail: 'Entry not found' } });
      return route.fulfill({
        json: {
          copy_scope: 'product',
          source_date: body.source_date,
          source_meal_type: body.source_meal_type,
          target_date: body.target_date,
          target_meal_type: body.target_meal_type,
          entries: [source],
          preview_token: 'inline-preview-token-1234567890',
          previewed_at: '2026-08-19T08:00:00Z',
        },
      });
    }
    return route.fulfill({ status: 404, json: { detail: `Unhandled ${path}` } });
  });

  return {
    releaseHydrationLoading,
    getSuggestionCommitCount: () => suggestionCommitCount,
    getLastSuggestionCommit: () => lastSuggestionCommit,
  };
}

async function assertTask748MobileSafeArea(page: Page, grocery: Locator): Promise<void> {
  const controls: [Locator, Locator, Locator] = [
    grocery.getByLabel('Название продукта'),
    grocery.getByLabel('Количество'),
    grocery.getByLabel('Единица'),
  ];
  const addButton = grocery.getByRole('button', { name: 'Добавить в список', exact: true });
  const updateToast = page.locator('.toast').filter({ hasText: 'Список покупок обновлён' });

  await grocery.getByRole('button', { name: 'Обновить список', exact: true }).click();
  await expect(updateToast).toBeVisible();
  await controls[0].fill('Соль');
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });

  const readGeometry = () =>
    page.evaluate(() => {
      const readRect = (element: Element | null) => {
        if (!element) return null;
        const box = element.getBoundingClientRect();
        return { top: box.top, right: box.right, bottom: box.bottom, left: box.left };
      };
      const action = Array.from(document.querySelectorAll<HTMLElement>('button')).find(
        (element) => element.textContent?.trim() === 'Добавить в список',
      );
      return {
        controls: [
          readRect(document.querySelector('#grocery-manual-name')),
          readRect(document.querySelector('#grocery-manual-amount')),
          readRect(document.querySelector('#grocery-manual-unit')),
        ],
        action: readRect(action ?? null),
        dock: readRect(document.querySelector('#appBottomNav')),
        toast: readRect(document.querySelector('.toast:not([aria-hidden="true"])')),
        viewport: { width: window.innerWidth, height: window.innerHeight },
        scrollWidth: document.documentElement.scrollWidth,
      };
    });

  await addButton.scrollIntoViewIfNeeded();
  await expect(updateToast).toHaveAttribute('data-motion-phase', 'open');
  const actionGeometry = await readGeometry();
  expect(actionGeometry.action).not.toBeNull();
  expect(actionGeometry.controls[2]).not.toBeNull();
  expect(actionGeometry.dock).not.toBeNull();
  expect(actionGeometry.toast).not.toBeNull();
  expect(actionGeometry.action!.bottom).toBeLessThanOrEqual(actionGeometry.dock!.top);
  expect(actionGeometry.controls[2]!.bottom).toBeLessThanOrEqual(actionGeometry.dock!.top);
  expect(actionGeometry.toast!.bottom).toBeLessThanOrEqual(actionGeometry.dock!.top);
  expect(actionGeometry.action!.bottom).toBeLessThanOrEqual(actionGeometry.toast!.top);
  expect(actionGeometry.action!.left).toBeGreaterThanOrEqual(0);
  expect(actionGeometry.action!.right).toBeLessThanOrEqual(actionGeometry.viewport.width);
  expect(actionGeometry.scrollWidth).toBeLessThanOrEqual(actionGeometry.viewport.width);

  const actionTopBeforeToastDismiss = actionGeometry.action!.top;
  const scrollYBeforeToastDismiss = await page.evaluate(() => window.scrollY);
  for (const control of controls) {
    await control.scrollIntoViewIfNeeded();
    const controlGeometry = await readGeometry();
    const controlIndex = controls.indexOf(control);
    expect(controlGeometry.controls[controlIndex]).not.toBeNull();
    expect(controlGeometry.controls[controlIndex]!.top).toBeGreaterThanOrEqual(0);
    expect(controlGeometry.controls[controlIndex]!.bottom).toBeLessThanOrEqual(
      controlGeometry.dock!.top,
    );
  }
  await addButton.scrollIntoViewIfNeeded();
  await expect(updateToast.getByRole('button', { name: 'Закрыть сообщение' })).toBeVisible();
  await updateToast.getByRole('button', { name: 'Закрыть сообщение' }).click();
  await expect(updateToast).toBeHidden();
  expect(
    Math.abs((await page.evaluate(() => window.scrollY)) - scrollYBeforeToastDismiss),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs((await addButton.boundingBox())!.y - actionTopBeforeToastDismiss),
  ).toBeLessThanOrEqual(1);
}

test('Task 746 meal planner stays separate from diary on mobile day and week views', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition&date=2026-08-19');

  const extras = page.getByTestId('nutrition-extras');
  await expect(extras).toBeVisible();
  const planner = page.getByTestId('meal-planner');
  await expect(planner).toBeVisible();
  await planner.locator('summary').click();
  await expect(planner.getByText('План против цели', { exact: true })).toBeVisible();
  await expect(
    planner.locator('.meal-planner__slots').getByText('Овсяная каша', { exact: true }),
  ).toBeVisible();
  const breakfast = page.getByRole('region', { name: 'Завтрак' });
  const breakfastToggle = breakfast.getByRole('button', { name: 'Завтрак', exact: true });
  await expect(breakfastToggle).toHaveAttribute('aria-expanded', 'false');
  await breakfastToggle.click();
  await expect(breakfast.getByText('Греческий йогурт', { exact: true })).toBeVisible();

  await planner.getByRole('tab', { name: 'Неделя', exact: true }).click();
  await expect(planner.getByText('План недели', { exact: true })).toBeVisible();
  await expect(planner.getByRole('button', { name: 'Открыть день', exact: true })).toHaveCount(7);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('Task 747 mocked TMA keeps plan fill explicit and bridges one planned item to diary', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.Telegram = {
      WebApp: {
        initData: 'signed-task-747-init-data',
        initDataUnsafe: {},
        version: '8.0',
        platform: 'android',
        colorScheme: 'light',
        themeParams: {},
        viewportHeight: 844,
        viewportStableHeight: 844,
        safeAreaInset: { top: 24, right: 0, bottom: 18, left: 0 },
        contentSafeAreaInset: { top: 8, right: 0, bottom: 10, left: 0 },
        ready() {},
        expand() {},
        onEvent() {},
        offEvent() {},
        setHeaderColor() {},
        setBackgroundColor() {},
        setBottomBarColor() {},
      },
    };
  });
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition&date=2026-08-19#tgWebAppPlatform=android');

  const planner = page.getByTestId('meal-planner');
  await planner.locator('summary').click();
  const planSuggestions = planner.getByRole('region', { name: 'Варианты для плана' });
  await expect(planSuggestions.getByRole('button', { name: 'Проверить вариант' })).toBeVisible({
    timeout: 15_000,
  });
  const fillRequest = page.waitForRequest(
    (request) =>
      request.url().includes('/api/v1/nutrition/plans/fill') && request.method() === 'POST',
  );
  await planSuggestions.getByRole('button', { name: 'Проверить вариант' }).click();
  await expect(planSuggestions.getByRole('button', { name: 'Добавить в план' })).toBeEnabled();
  await planSuggestions.getByRole('button', { name: 'Добавить в план' }).click();
  expect((await fillRequest).postDataJSON()).toMatchObject({
    candidate_id: 'food:7',
    expected_revision: 1,
  });

  const actionRequest = page.waitForRequest(
    (request) =>
      request.url().includes('/api/v1/nutrition/plans/items/101/action') &&
      request.method() === 'POST',
  );
  await planner.getByRole('button', { name: 'Съел Овсяная каша' }).click();
  expect((await actionRequest).postDataJSON()).toEqual({
    action: 'consume',
    expected_revision: 2,
  });
  await expect(planner.getByText('Съедено', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('Task 748 grocery list derives recipe items and keeps manual changes usable on mobile', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockNutritionApi(page);
  await page.route('**/api/v1/coach-nutrition-proposals', (route) => route.fulfill({ json: [] }));
  const proposalsLoaded = page.waitForResponse('**/api/v1/coach-nutrition-proposals');
  await page.goto('/app?section=nutrition&date=2026-08-19');
  await proposalsLoaded;
  await expect(page.getByText('Загружаем предложения тренера…')).toHaveCount(0);

  await expect(
    page.getByTestId('meal-planner').getByText('План питания', { exact: true }),
  ).toBeVisible();
  const grocery = page.getByTestId('grocery-list');
  await expect(grocery).toBeVisible();
  await expect(grocery.getByText('Список покупок', { exact: true })).toBeVisible();
  await expect(page.getByText('Nutrition Planning', { exact: true })).toHaveCount(0);
  await grocery.locator('summary').click();
  await expect(grocery.getByText('Список ещё не сформирован', { exact: true })).toBeVisible();
  await grocery.getByRole('button', { name: 'Сформировать список', exact: true }).click();
  await expect(grocery.getByText('Овсяная каша', { exact: true })).toBeVisible();
  await expect(
    grocery.getByText('Каша с яблоком · Завтрак · 19 авг.', { exact: true }),
  ).toBeVisible();

  const bought = grocery.getByRole('checkbox', { name: 'Куплено: Овсяная каша' });
  await bought.click();
  await expect(bought).toBeChecked();
  const owned = grocery.getByRole('checkbox', { name: 'Уже есть: Овсяная каша' });
  await owned.click();
  await expect(owned).toBeChecked();
  const addButton = grocery.getByRole('button', { name: 'Добавить в список', exact: true });
  await assertTask748MobileSafeArea(page, grocery);
  await addButton.click();

  const manual = grocery.locator('.grocery-list__item').filter({ hasText: 'Соль' });
  await expect(manual).toBeVisible();
  await manual.getByRole('button', { name: 'Изменить', exact: true }).click();
  await manual.getByLabel('Название').fill('Морская соль');
  await manual.getByRole('button', { name: 'Сохранить', exact: true }).click();
  await expect(grocery.getByText('Морская соль', { exact: true })).toBeVisible();
  await manual.getByRole('button', { name: 'Удалить', exact: true }).click();
  await expect(grocery.getByText('Морская соль', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('Task 748 grocery list keeps its primary action clear in mocked TMA dark mode', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.addInitScript(() => {
    window.Telegram = {
      WebApp: {
        initData: 'signed-task-748-init-data',
        initDataUnsafe: {},
        version: '8.0',
        platform: 'android',
        colorScheme: 'dark',
        themeParams: {},
        viewportHeight: 844,
        viewportStableHeight: 844,
        safeAreaInset: { top: 24, right: 0, bottom: 18, left: 0 },
        contentSafeAreaInset: { top: 8, right: 0, bottom: 10, left: 0 },
        ready() {},
        expand() {},
        onEvent() {},
        offEvent() {},
        setHeaderColor() {},
        setBackgroundColor() {},
        setBottomBarColor() {},
      },
    };
  });
  await mockNutritionApi(page);
  await page.route('**/api/v1/coach-nutrition-proposals', (route) => route.fulfill({ json: [] }));
  const proposalsLoaded = page.waitForResponse('**/api/v1/coach-nutrition-proposals');
  await page.goto('/app?section=nutrition&date=2026-08-19#tgWebAppPlatform=android');
  await proposalsLoaded;
  await expect(page.getByText('Загружаем предложения тренера…')).toHaveCount(0);

  const grocery = page.getByTestId('grocery-list');
  await expect(grocery).toBeVisible();
  await grocery.locator('summary').click();
  await grocery.getByRole('button', { name: 'Сформировать список', exact: true }).click();
  await expect(grocery.getByText('Овсяная каша', { exact: true })).toBeVisible();
  const bought = grocery.getByRole('checkbox', { name: 'Куплено: Овсяная каша' });
  await bought.click();
  await expect(bought).toBeChecked();
  await assertTask748MobileSafeArea(page, grocery);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('diary suggestions collapse and reopen with the keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition&date=2026-08-19');
  const suggestions = page.getByRole('region', { name: 'Варианты из вашей еды' });
  const toggle = suggestions.getByRole('button', { name: 'Варианты из вашей еды' });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(suggestions.getByRole('button', { name: 'Проверить вариант' })).toBeHidden();
  await toggle.focus();
  await page.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(suggestions.getByRole('button', { name: 'Проверить вариант' })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(suggestions.getByRole('button', { name: 'Проверить вариант' })).toBeHidden();
  await expect(toggle).toBeFocused();
});

test('macro-aware suggestions show partial evidence and require an editable confirmation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const apiState = await mockNutritionApi(page);
  await page.goto('/app?section=nutrition&date=2026-08-19');

  const suggestions = page.getByRole('region', { name: 'Варианты из вашей еды' });
  await suggestions.getByRole('button', { name: 'Варианты из вашей еды' }).click();
  await expect(suggestions).toBeVisible();
  await expect(suggestions.getByText('Частичные БЖУ', { exact: true })).toBeVisible();
  await expect(
    suggestions.getByText('Часть БЖУ неизвестна: неполные записи не превращаются в нули.'),
  ).toBeVisible();
  await suggestions.getByRole('button', { name: 'Проверить вариант' }).click();
  const amount = suggestions.getByLabel('Количество');
  await amount.fill('150');
  await suggestions.getByLabel('Приём пищи').selectOption('dinner');
  await expect.poll(apiState.getSuggestionCommitCount).toBe(0);

  await expect(suggestions.getByRole('button', { name: 'Добавить выбранное' })).toBeEnabled();
  await suggestions.getByRole('button', { name: 'Добавить выбранное' }).click();
  await expect.poll(apiState.getSuggestionCommitCount).toBe(1);
  expect(apiState.getLastSuggestionCommit()).toEqual({
    diary_date: '2026-08-19',
    meal_type: 'dinner',
    items: [{ food_id: 7, amount: '150', amount_unit: 'g' }],
    preview_token: expect.stringMatching(/^[0-9a-f]{64}$/),
  });
});

test('Task 81A groups nutrition into five cards and keeps profile choices compact', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockNutritionApi(page, 'data', null);
  await page.goto('/app?section=nutrition&date=2026-08-19&hydration=quick');

  const presetTitle = page
    .getByRole('region', { name: 'Гидратация' })
    .getByText('Мои кружки и бутылки', { exact: true });
  const cardTitles = [
    nutritionDaySummary(page).getByRole('heading', { name: 'КБЖУ', exact: true }),
    nutritionDaySummary(page).locator('.nutrition-completeness__toggle'),
    page.locator('.nutrition-food-card__header h2'),
    presetTitle,
  ];
  const titlePositions: number[] = [];
  for (const heading of cardTitles) {
    await expect(heading).toBeVisible();
    titlePositions.push((await heading.boundingBox())?.y ?? 0);
  }
  expect(titlePositions).toEqual([...titlePositions].sort((left, right) => left - right));
  const foodCard = page.locator('.nutrition-food-card');
  const firstMeal = foodCard.getByRole('region', { name: 'Завтрак', exact: true });
  await expect(firstMeal).toHaveCount(1);
  const [foodCardBox, firstMealBox] = await Promise.all([
    foodCard.boundingBox(),
    firstMeal.boundingBox(),
  ]);
  expect(firstMealBox!.x - foodCardBox!.x).toBeGreaterThanOrEqual(14);
  expect(
    foodCardBox!.x + foodCardBox!.width - firstMealBox!.x - firstMealBox!.width,
  ).toBeGreaterThanOrEqual(14);
  await expect(presetTitle).toBeVisible();
  await page.screenshot({
    fullPage: true,
    path: '../.artifacts/runtime/tests/screenshots/task-81A/desktop-light-five-cards.png',
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const mobileCards = [
    page.getByRole('navigation', { name: 'Неделя дневника' }),
    nutritionDaySummary(page),
    nutritionDaySummary(page).locator('.nutrition-completeness'),
    page.locator('.nutrition-food-card'),
    page.locator('.hydration-card'),
  ];
  const mobileCardPositions: number[] = [];
  for (const card of mobileCards) {
    await expect(card).toBeVisible();
    mobileCardPositions.push((await card.boundingBox())?.y ?? 0);
  }
  expect(mobileCardPositions).toEqual([...mobileCardPositions].sort((left, right) => left - right));
  const [mobileFoodCardBox, mobileFirstMealBox] = await Promise.all([
    foodCard.boundingBox(),
    firstMeal.boundingBox(),
  ]);
  expect(mobileFirstMealBox!.x - mobileFoodCardBox!.x).toBeGreaterThanOrEqual(12);
  expect(
    mobileFoodCardBox!.x +
      mobileFoodCardBox!.width -
      mobileFirstMealBox!.x -
      mobileFirstMealBox!.width,
  ).toBeGreaterThanOrEqual(12);
  const hydrationPreferences = page.getByRole('region', { name: 'Гидратация' });
  await hydrationPreferences.getByText('Личный ориентир', { exact: true }).click();
  const saveSex = page.getByText('Сохранить выбранный пол в профиле', { exact: true });
  await expect(saveSex).toBeVisible();
  expect(await saveSex.evaluate((element) => getComputedStyle(element).whiteSpace)).toBe('nowrap');
  expect((await saveSex.boundingBox())?.height).toBeLessThanOrEqual(24);
  await page.locator('.nutrition-diary').screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-81A/mobile-light-ordered-cards-round-2.png',
  });
  const hydration = page.getByRole('region', { name: 'Гидратация' });
  await hydration.getByText('Мои кружки и бутылки', { exact: true }).click();
  await hydration.scrollIntoViewIfNeeded();
  await hydration.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-81A/mobile-light-expanded-profile-and-containers.png',
  });
});

test('hydration visual evidence: mobile web compact and quick add', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
  await page.setViewportSize({ width: 390, height: 844 });
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition&date=2026-08-19');
  const hydration = page.getByRole('region', { name: 'Гидратация' });
  await expect(hydration).toBeVisible();
  await expect(page.getByText('850 из 2200 мл')).toBeVisible();
  await hydration.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-81/mobile-web-light-compact.png',
  });
  await hydration.getByRole('button', { name: /Стакан.*250 мл/ }).click();
  await expect(hydration.getByText('Добавлено 250 мл')).toBeVisible();
  await hydration.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-81/mobile-web-light-quick-add-undo.png',
  });
});

test('the nutrition shortcut focuses water, then one press records it', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
  await page.setViewportSize({ width: 390, height: 844 });
  const hydrationApi = await mockNutritionApi(page, 'loading');
  await page.goto('/app?section=nutrition&date=2026-08-19');
  const shortcut = page.getByRole('button', { name: 'Добавить воду', exact: true });
  await expect(shortcut).toBeInViewport({ ratio: 1 });
  await expect(shortcut).toHaveClass(/ui-button--primary/);
  await expect(shortcut.locator('svg')).toHaveAttribute('data-icon', 'plus');
  await page.keyboard.press('Tab');
  await shortcut.focus();
  await page.keyboard.press('Enter');
  hydrationApi.releaseHydrationLoading();
  const hydration = page.getByRole('region', { name: 'Гидратация' });
  const preset = hydration.getByRole('button', { name: /Стакан.*250 мл/ });
  await expect(preset).toBeFocused();
  await expect(preset).toBeInViewport({ ratio: 1 });
  const dock = page.locator('#appBottomNav');
  const dockBox = await dock.boundingBox();
  if (dockBox) {
    const presetBox = await preset.boundingBox();
    expect(presetBox!.y + presetBox!.height).toBeLessThan(dockBox.y);
  }
  await preset.press('Enter');
  await expect(hydration.getByText('Добавлено 250 мл')).toBeVisible();
  await expect(hydration.getByText('1100 из 2200 мл', { exact: true })).toBeVisible();
});

for (const width of [320, 360, 393, 430, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`#1441 hydration AFTER ${width} ${theme}`, async ({ page }, testInfo) => {
      await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
      await page.setViewportSize({ width, height: width === 1280 ? 900 : 844 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
      await mockNutritionApi(page);
      await page.goto('/app?section=nutrition&date=2026-08-19');
      const hydration = page.getByRole('region', { name: 'Гидратация' });
      await expect(hydration.getByText('850 из 2200 мл')).toBeVisible();
      await hydration.screenshot({ path: testInfo.outputPath('filled.png') });
      await hydration.getByText('Другой напиток или объём').click();
      await expect(hydration.getByText(/не изменяет калории и кофеин/)).toBeVisible();
      await hydration.screenshot({ path: testInfo.outputPath('custom.png') });
      await page.getByRole('button', { name: 'Добавить воду', exact: true }).click();
      const preset = hydration.getByRole('button', { name: /Стакан.*250 мл/ });
      await expect(preset).toBeFocused();
      await page.screenshot({ path: testInfo.outputPath('viewport.png') });
      await preset.click();
      await expect(hydration.getByText('Добавлено 250 мл')).toBeVisible();
      await hydration.screenshot({ path: testInfo.outputPath('undo.png') });
      await expect(preset).toBeEnabled();
      await preset.click();
      await expect(hydration.getByText('Последние 3 · всего 4')).toBeVisible();
      await hydration.getByRole('button', { name: 'Показать всю историю' }).click();
      await expect(hydration.locator('.hydration-history .hydration-entry')).toHaveCount(4);
      const historyAction = hydration
        .locator('.hydration-history .hydration-entry')
        .first()
        .getByRole('button', { name: /^Изменить запись:/ });
      const deleteAction = hydration
        .locator('.hydration-history .hydration-entry')
        .first()
        .getByRole('button', { name: /^Удалить запись:/ });
      const historyActionBox = await historyAction.boundingBox();
      const deleteActionBox = await deleteAction.boundingBox();
      expect(historyActionBox!.width).toBeGreaterThanOrEqual(44);
      expect(historyActionBox!.height).toBeGreaterThanOrEqual(44);
      expect(deleteActionBox!.width).toBeGreaterThanOrEqual(44);
      expect(deleteActionBox!.height).toBeGreaterThanOrEqual(44);
      expect(
        deleteActionBox!.x - historyActionBox!.x - historyActionBox!.width,
      ).toBeGreaterThanOrEqual(8);
      await hydration.screenshot({ path: testInfo.outputPath('history-open.png') });
      if (width < 500) {
        const lastAction = hydration
          .locator('.hydration-history .hydration-entry')
          .last()
          .getByRole('button', { name: /^Удалить запись:/ });
        await lastAction.focus();
        await expect(lastAction).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await expect(lastAction).toBeFocused();
        await expect(lastAction).toHaveCSS('outline-style', 'solid');
        const actionBox = await lastAction.boundingBox();
        const dockBox = await page.locator('#appBottomNav').boundingBox();
        if (dockBox) expect(actionBox!.y + actionBox!.height).toBeLessThan(dockBox.y);
        await page.screenshot({ path: testInfo.outputPath('history-focus.png') });
      }
    });
  }
}

test('hydration history keeps the last three visible and preserves native disclosures', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition&date=2026-08-19');

  const hydration = page.getByRole('region', { name: 'Гидратация' });
  const rows = hydration.locator('.hydration-history .hydration-entry');
  const preset = hydration.getByRole('button', { name: /Стакан.*250 мл/ });
  await expect(hydration.getByText('2 записи', { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(hydration.getByRole('button', { name: 'Показать всю историю' })).toHaveCount(0);

  await preset.click();
  await expect(hydration.getByText('3 записи', { exact: true })).toBeVisible();
  await preset.click();
  await expect(hydration.getByText('Последние 3 · всего 4', { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(3);

  await hydration.getByRole('button', { name: 'Показать всю историю' }).click();
  await expect(hydration.getByText('Вся история · всего 4', { exact: true })).toBeVisible();
  await expect(rows).toHaveCount(4);
  await hydration.getByRole('button', { name: 'Свернуть историю' }).click();
  await expect(rows).toHaveCount(3);

  const details = hydration.locator('details');
  await expect(details).toHaveCount(3);
  for (const detail of await details.all()) {
    const summary = detail.locator(':scope > summary');
    await expect(summary.locator('svg[data-icon="disclosure-closed"]')).toHaveCount(1);
    await summary.press('Enter');
    await expect(detail).toHaveAttribute('open', '');
    await summary.press('Space');
    await expect(detail).not.toHaveAttribute('open', '');
  }
});

test('hydration visual evidence: mocked TMA dark expanded and reduced motion', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    window.Telegram = {
      WebApp: {
        initData: 'signed-task-81-init-data',
        initDataUnsafe: {},
        version: '8.0',
        platform: 'android',
        colorScheme: 'dark',
        themeParams: {},
        viewportHeight: 844,
        viewportStableHeight: 844,
        safeAreaInset: { top: 24, right: 0, bottom: 18, left: 0 },
        contentSafeAreaInset: { top: 8, right: 0, bottom: 10, left: 0 },
        ready() {},
        expand() {},
        onEvent() {},
        offEvent() {},
        setHeaderColor() {},
        setBackgroundColor() {},
        setBottomBarColor() {},
      },
    };
  });
  await mockNutritionApi(page);
  await page.goto(
    '/app?section=nutrition&date=2026-08-19&hydration=quick#tgWebAppPlatform=android',
  );
  const hydration = page.getByRole('region', { name: 'Гидратация' });
  await hydration.getByText('Личный ориентир', { exact: true }).click();
  await expect(hydration.getByText(/для здоровых взрослых/i)).toBeVisible();
  await expect(hydration.getByRole('progressbar', { name: 'Прогресс гидратации' })).toHaveAttribute(
    'aria-valuetext',
    '850 из 2200 миллилитров, 39%',
  );
  await hydration.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-81/mock-tma-dark-expanded-reduced-motion.png',
  });
});

test.describe('#1441 hydration progress', () => {
  test.use({ deviceScaleFactor: 2 });

  for (const theme of ['dark', 'light'] as const) {
    for (const percent of [0, 25, 50, 75, 100, 103]) {
      test(`${theme} ${percent}% preserves the actual amount and caps the circular fill`, async ({
        page,
      }, info) => {
        await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
        await page.setViewportSize({ width: 390, height: 844 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
        await mockNutritionApi(page, 'data', 'female', percent);
        await page.goto('/app?section=nutrition&date=2026-08-19&hydration=quick');

        const hydration = page.getByRole('region', { name: 'Гидратация' });
        const bar = hydration.getByRole('progressbar', { name: 'Прогресс гидратации' });
        await expect(bar).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(bar).toHaveAttribute(
          'aria-valuetext',
          `${percent * 10} из 1000 миллилитров, ${percent}%`,
        );
        await expect(bar).toHaveAttribute('aria-valuenow', String(Math.min(percent * 10, 1000)));
        await expect(bar.locator('strong')).toHaveText(`${percent}%`);
        expect(
          await bar.locator('span').evaluate((element) => (element as HTMLElement).style.height),
        ).toBe(`${Math.min(percent, 100)}%`);
        const bounds = await bar.boundingBox();
        expect(bounds!.width).toBeCloseTo(bounds!.height, 0);
        if (percent <= 25 || percent >= 75) {
          const contrast = await bar.locator('strong').evaluate((text, value) => {
            const background =
              value >= 75 ? text.parentElement!.querySelector('span')! : text.parentElement!;
            const luminance = (value: string) => {
              const channels = value
                .match(/[\d.]+/g)!
                .slice(0, 3)
                .map((channel) => {
                  const normalized = Number(channel) / 255;
                  return normalized <= 0.04045
                    ? normalized / 12.92
                    : ((normalized + 0.055) / 1.055) ** 2.4;
                });
              return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
            };
            const foreground = luminance(getComputedStyle(text).color);
            const surface = luminance(getComputedStyle(background).backgroundColor);
            return (Math.max(foreground, surface) + 0.05) / (Math.min(foreground, surface) + 0.05);
          }, percent);
          expect(contrast).toBeGreaterThanOrEqual(4.5);
        }
        if (percent > 100)
          await expect(hydration.getByText('Выше ориентира на 30 мл')).toBeVisible();
        expect(bounds!.width).toBeGreaterThan(0);

        if (CAPTURE_974_AFTER) {
          await mkdir(ISSUE_974_AFTER_DIR, { recursive: true });
          await hydration.screenshot({
            path: resolve(ISSUE_974_AFTER_DIR, `${info.project.name}-${theme}-${percent}.png`),
            scale: 'device',
          });
        }
      });
    }

    test(`${theme} disabled goal is shown as unknown, not zero progress`, async ({
      page,
    }, info) => {
      await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
      await page.setViewportSize({ width: 390, height: 844 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
      await mockNutritionApi(page, 'data', 'female', undefined, false);
      const hydrationResponse = page.waitForResponse((response) => {
        const url = new URL(response.url());
        return (
          url.pathname === '/api/v1/nutrition/hydration' && response.request().method() === 'GET'
        );
      });
      await page.goto('/app?section=nutrition&date=2026-08-19&hydration=quick');
      const hydrationPayload = await (await hydrationResponse).json();
      expect(hydrationPayload.goal).toMatchObject({ enabled: false, target_ml: null });
      expect(hydrationPayload.progress_percent).toBeNull();
      const hydration = page.getByRole('region', { name: 'Гидратация' });
      await expect(hydration.getByText('850 мл записано', { exact: true })).toBeVisible();
      await expect(hydration.getByText('Ориентир не задан')).toBeVisible();
      await expect(hydration.getByRole('progressbar', { name: 'Прогресс гидратации' })).toHaveCount(
        0,
      );
      if (CAPTURE_974_AFTER) {
        await mkdir(ISSUE_974_AFTER_DIR, { recursive: true });
        await hydration.screenshot({
          path: resolve(ISSUE_974_AFTER_DIR, `${info.project.name}-${theme}-disabled.png`),
          scale: 'device',
        });
      }
    });
  }
});

for (const mode of ['light', 'dark'] as const) {
  test(`hydration visual evidence: desktop ${mode} expanded`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme: mode });
    await mockNutritionApi(page);
    await page.goto('/app?section=nutrition&date=2026-08-19&hydration=quick');
    const hydration = page.getByRole('region', { name: 'Гидратация' });
    await hydration.getByText('Мои кружки и бутылки', { exact: true }).click();
    await expect(hydration.getByText('Термокружка · 420 мл · Чай')).toBeVisible();
    await hydration.screenshot({
      path: `../.artifacts/runtime/tests/screenshots/task-81/desktop-${mode}-expanded.png`,
    });
  });
}

for (const state of ['loading', 'error', 'empty'] as const) {
  test(`hydration visual evidence: ${state} state`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
    await page.setViewportSize({ width: 390, height: 844 });
    const hydrationApi = await mockNutritionApi(page, state);
    await page.goto('/app?section=nutrition&date=2026-08-19');
    const hydration = page.locator('.hydration-card');
    await expect(hydration).toBeVisible();
    if (state === 'loading') {
      await expect(hydration.getByText('Загружаем гидратацию…')).toBeVisible();
      hydrationApi.releaseHydrationLoading();
      await expect(hydration.getByText('850 из 2200 мл', { exact: true })).toBeVisible();
    }
    if (state === 'error')
      await expect(
        hydration.getByText('Сервис временно недоступен. Попробуйте ещё раз.'),
      ).toBeVisible();
    if (state === 'empty') await expect(hydration.getByText('0 мл записано')).toBeVisible();
    await hydration.screenshot({
      path: `../.artifacts/runtime/tests/screenshots/task-81/mobile-${state}.png`,
    });
  });
}

test('hydration touch matrix has no horizontal overflow and keeps controls reachable', async ({
  browser,
}) => {
  for (const viewport of [
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
  ]) {
    const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await mockNutritionApi(page);
    await page.goto('/app?section=nutrition&date=2026-08-19&hydration=quick');
    const hydration = page.getByRole('region', { name: 'Гидратация' });
    await expect(hydration).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    const quickButtons = hydration.locator('.hydration-presets .ui-button');
    for (let index = 0; index < (await quickButtons.count()); index += 1) {
      const box = await quickButtons.nth(index).boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    await hydration.getByText('Другой напиток или объём').click();
    const customVolume = hydration.getByRole('region', {
      name: 'Другой напиток или объём',
      exact: true,
    });
    const volume = customVolume.getByLabel('Объём, мл');
    await expect(volume).toHaveCount(1);
    await volume.focus();
    await expect(volume).toBeFocused();
    await expect(volume).toBeInViewport();
    await context.close();
  }
});

const russianSearchVisualCases = [
  { label: 'desktop-1280', viewport: { width: 1280, height: 900 }, dark: false },
  { label: 'desktop-1280-dark', viewport: { width: 1280, height: 900 }, dark: true },
  { label: 'mobile-web-360', viewport: { width: 360, height: 800 }, dark: false },
  { label: 'dark-mobile-390', viewport: { width: 390, height: 844 }, dark: true },
  { label: 'mobile-web-430', viewport: { width: 430, height: 932 }, dark: false },
] as const;

for (const current of russianSearchVisualCases) {
  test(`Russian multi-variant food search visual evidence (${current.label})`, async ({ page }) => {
    const unexpectedBrowserProblems: string[] = [];
    page.on('console', (message) => {
      const text = message.text();
      const expectedHarnessNoise =
        text === 'Service Worker registration blocked by Playwright' ||
        text === 'Failed to load resource: the server responded with a status of 404 (Not Found)';
      if (!expectedHarnessNoise && (message.type() === 'warning' || message.type() === 'error')) {
        unexpectedBrowserProblems.push(`${message.type()}: ${text}`);
      }
    });
    page.on('pageerror', (error) => unexpectedBrowserProblems.push(`pageerror: ${error.message}`));
    await page.setViewportSize(current.viewport);
    await page.emulateMedia({ colorScheme: current.dark ? 'dark' : 'light' });
    await mockNutritionApi(page);
    await page.goto('/app?section=nutrition');
    const breakfast = page.getByRole('region', { name: 'Завтрак' });
    await breakfast.getByRole('button', { name: /Добавить/ }).click();
    const search = page.getByRole('searchbox', { name: 'Найти продукт' });
    await search.fill('рис');
    const clearSearch = page.getByRole('button', { name: 'Очистить поиск', exact: true });
    await expect(clearSearch).toBeVisible();
    await expect(clearSearch).toBeInViewport();
    await expect(search).toHaveClass(/nutrition-picker__search-input--has-clear/);
    expect(await page.locator('.nutrition-picker__search-clear').count()).toBe(1);
    const searchGeometry = await search.evaluate((input) => {
      const styles = getComputedStyle(input);
      const inputRect = input.getBoundingClientRect();
      const clear = input.parentElement?.querySelector('button');
      const clearRect = clear?.getBoundingClientRect();
      return {
        paddingRight: Number.parseFloat(styles.paddingRight),
        inputRect: { left: inputRect.left, right: inputRect.right },
        clearRect: clearRect
          ? {
              left: clearRect.left,
              right: clearRect.right,
              width: clearRect.width,
              height: clearRect.height,
            }
          : null,
      };
    });
    expect(searchGeometry.paddingRight).toBeGreaterThanOrEqual(48);
    expect(searchGeometry.clearRect?.width).toBeGreaterThanOrEqual(44);
    expect(searchGeometry.clearRect?.height).toBeGreaterThanOrEqual(43.5);
    expect(searchGeometry.clearRect?.right).toBeLessThanOrEqual(searchGeometry.inputRect.right);
    await search.focus();
    await expect(search).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(clearSearch).toBeFocused();
    expect(await clearSearch.evaluate((button) => button.matches(':focus-visible'))).toBe(true);
    await clearSearch.click();
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(clearSearch).not.toBeAttached();
    await search.fill('рис');
    await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await search.fill('рис');
    await expect(page.getByText('Рис белый приготовленный, без добавления масла')).toBeVisible();
    await expect(page.getByText('Рис бурый приготовленный, без добавления масла')).toBeVisible();
    await expect(page.getByText('Рис дикий приготовленный, без добавления масла')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
      current.viewport.width,
    );
    expect(unexpectedBrowserProblems).toEqual([]);
    await page.screenshot({
      path: `../.artifacts/runtime/tests/screenshots/task-114a/russian-food-variants-${current.label}.png`,
    });
  });
}

const foodPickerAcceptanceCases = [
  { label: '320-light', width: 320, height: 844, colorScheme: 'light' as const },
  { label: '320-dark', width: 320, height: 844, colorScheme: 'dark' as const },
  { label: '360-light', width: 360, height: 844, colorScheme: 'light' as const },
  { label: '360-dark', width: 360, height: 844, colorScheme: 'dark' as const },
  { label: '393-light', width: 393, height: 844, colorScheme: 'light' as const },
  { label: '393-dark', width: 393, height: 844, colorScheme: 'dark' as const },
  { label: '430-light', width: 430, height: 844, colorScheme: 'light' as const },
  { label: '430-dark', width: 430, height: 844, colorScheme: 'dark' as const },
];

test.describe('Food picker mobile acceptance for #946-#948', () => {
  test('keeps the search visible, preserves full product data and uses readable action states', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await mockNutritionApi(page);
    let favoriteState = false;
    let favoriteRequests = 0;
    await page.route('**/api/v1/nutrition/foods/search*', async (route) => {
      const url = new URL(route.request().url());
      const query = url.searchParams.get('q') ?? '';
      const includeExternal = url.searchParams.get('include_external') === 'true';
      const isRice = query.includes('рис');
      const isPotato = query.includes('картофель');
      const localItems = isRice
        ? [
            { ...importedRiceFood, is_favorite: favoriteState, nutrition_basis_kind: 'per_100_g' },
            { ...verifiedRiceFood, nutrition_basis_kind: 'per_100_g' },
          ]
        : isPotato
          ? localPotatoFoods
          : [];
      await route.fulfill({
        json: {
          items: localItems,
          external_items: includeExternal
            ? isPotato
              ? externalPotatoFoods
              : isRice
                ? externalRiceFoods
                : []
            : [],
          total: localItems.length,
          limit: 20,
          offset: 0,
          provider_status: includeExternal ? 'available' : 'not_requested',
        },
      });
    });
    await page.route('**/api/v1/nutrition/foods/*/favorite', async (route) => {
      favoriteRequests += 1;
      favoriteState = route.request().method() === 'PUT';
      await route.fulfill({
        status: 200,
        json: { ...importedRiceFood, is_favorite: favoriteState },
      });
    });
    const project = test.info().project.name.replace(/[^a-z0-9-]+/gi, '-');
    const setViewportHeight = async (height: number) => {
      const viewport = page.viewportSize();
      if (!viewport) throw new Error('Food picker viewport is not configured');
      await page.setViewportSize({ width: viewport.width, height });
      await expect
        .poll(() =>
          page.evaluate(() =>
            document.documentElement.style.getPropertyValue('--yfc-viewport-height'),
          ),
        )
        .toBe(`${height}px`);
    };

    for (const current of foodPickerAcceptanceCases) {
      favoriteState = false;
      favoriteRequests = 0;
      await page.setViewportSize({ width: current.width, height: current.height });
      await page.emulateMedia({ colorScheme: current.colorScheme });
      await page.goto('/app?section=nutrition');

      await expect(page.getByRole('heading', { name: 'Питание', exact: true })).toBeVisible();
      const breakfast = page.getByRole('region', { name: 'Завтрак' });
      await expect(breakfast.getByRole('button', { name: /Добавить/ })).toBeVisible();
      await breakfast.getByRole('button', { name: /Добавить/ }).click();
      const search = page.getByRole('searchbox', { name: 'Найти продукт' });
      await expect(search).toBeVisible();
      await search.fill('рис');
      const riceRow = page
        .locator('.nutrition-food-result')
        .filter({ hasText: 'Рис белый приготовленный, без добавления масла' })
        .first();
      await expect(riceRow).toBeVisible();
      await expect(riceRow).toContainText('130 ккал / 100 г');
      const verifiedRiceRow = page
        .locator('.nutrition-food-result')
        .filter({ hasText: 'Рис бурый нешлифованный, отварной' })
        .first();
      await expect(verifiedRiceRow).toBeVisible();
      await expect(verifiedRiceRow).toContainText('Проверено YFC');
      await expect(riceRow.locator('.nutrition-food-result__select-label')).toHaveCount(0);
      const batchChoice = riceRow.locator('.nutrition-food-result__batch');
      await expect(batchChoice).toHaveText('Выбрать');
      await expect(batchChoice).toHaveAttribute('aria-pressed', 'false');
      const edit = riceRow.getByRole('button', { name: /Изменить Рис белый/ });
      await expect(edit).toBeVisible();
      await expect(verifiedRiceRow.getByRole('button', { name: /Изменить/ })).toHaveCount(0);

      const riceLayout = await riceRow.evaluate((row) => {
        const title = row.querySelector<HTMLElement>('.nutrition-food-result__main strong');
        const select = row.querySelector<HTMLElement>('.nutrition-food-result__select');
        const titleStyle = title ? getComputedStyle(title) : null;
        return {
          rowOverflow: row.scrollWidth > row.clientWidth,
          titleOverflow: title ? title.scrollWidth > title.clientWidth : true,
          titleWhiteSpace: titleStyle?.whiteSpace,
          titleOverflowMode: titleStyle?.textOverflow,
          selectWidth: select?.getBoundingClientRect().width ?? 0,
        };
      });
      expect(riceLayout.rowOverflow).toBe(false);
      expect(riceLayout.titleOverflow).toBe(false);
      expect(riceLayout.titleWhiteSpace).toBe('normal');
      expect(riceLayout.titleOverflowMode).toBe('clip');
      expect(riceLayout.selectWidth).toBeGreaterThan(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        current.width,
      );

      await search.blur();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset.yfcKeyboard))
        .toBe('hidden');
      await page.screenshot({
        path: test.info().outputPath(`${project}-${current.label}-search-closed.png`),
      });

      await search.focus();
      await setViewportHeight(420);
      const [searchBox, panelBox] = await Promise.all([
        search.boundingBox(),
        page.locator('.nutrition-picker__panel').boundingBox(),
      ]);
      expect(searchBox).not.toBeNull();
      expect(panelBox).not.toBeNull();
      expect(searchBox!.y + searchBox!.height).toBeLessThanOrEqual(420);
      expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(420);
      await expect(page.locator('.nutrition-food-results')).toBeVisible();
      await page.screenshot({
        path: test.info().outputPath(`${project}-${current.label}-keyboard-open-rice-search.png`),
      });

      const riceGeometry = await page.evaluate(() => {
        const viewport = window.visualViewport;
        const search = document.querySelector<HTMLElement>('#nutrition-food-search');
        const firstResult = document.querySelector<HTMLElement>('.nutrition-food-result--picker');
        const firstTitle = firstResult?.querySelector<HTMLElement>(
          '.nutrition-food-result__main strong',
        );
        const firstFacts = firstResult?.querySelector<HTMLElement>(
          '.nutrition-food-result__main span',
        );
        const resultRows = Array.from(
          document.querySelectorAll<HTMLElement>('.nutrition-food-result--picker'),
        );
        const secondaryActions = document.querySelector<HTMLElement>(
          '.nutrition-picker__secondary-tools',
        );
        const rect = (element: HTMLElement | null) => {
          if (!element) return null;
          const bounds = element.getBoundingClientRect();
          return { top: bounds.top, bottom: bounds.bottom, height: bounds.height };
        };
        if (
          !viewport ||
          !search ||
          !firstResult ||
          !firstTitle ||
          !firstFacts ||
          !secondaryActions
        ) {
          throw new Error('Food picker geometry nodes are missing');
        }
        const visible = (bounds: { top: number; bottom: number } | null) =>
          Boolean(
            bounds &&
            bounds.top >= viewport.offsetTop - 0.5 &&
            bounds.bottom <= viewport.offsetTop + viewport.height + 0.5,
          );
        const firstResultBounds = rect(firstResult);
        return {
          viewport: {
            offsetTop: viewport.offsetTop,
            height: viewport.height,
          },
          scrollY: window.scrollY,
          resultsScrollTop: document.querySelector<HTMLElement>('.nutrition-picker__search-flow')
            ?.scrollTop,
          search: rect(search),
          firstResult: firstResultBounds,
          firstTitle: rect(firstTitle),
          firstFacts: rect(firstFacts),
          firstTitleText: firstTitle.textContent,
          firstFactsText: firstFacts.textContent,
          firstResultVisible: visible(firstResultBounds),
          searchVisible: visible(rect(search)),
          firstTitleVisible: visible(rect(firstTitle)),
          firstFactsVisible: visible(rect(firstFacts)),
          secondaryAfterResults:
            resultRows.length > 0 && firstResultBounds
              ? secondaryActions.getBoundingClientRect().top >=
                resultRows.at(-1)!.getBoundingClientRect().bottom - 0.5
              : false,
        };
      });
      expect(riceGeometry.viewport).toMatchObject({ offsetTop: 0, height: 420 });
      expect(riceGeometry.scrollY).toBe(0);
      expect(riceGeometry.resultsScrollTop).toBe(0);
      expect(riceGeometry.searchVisible).toBe(true);
      expect(riceGeometry.firstResultVisible).toBe(true);
      expect(riceGeometry.firstTitleVisible).toBe(true);
      expect(riceGeometry.firstFactsVisible).toBe(true);
      expect(riceGeometry.firstTitleText).toContain('Рис белый приготовленный');
      expect(riceGeometry.firstFactsText).toContain('130 ккал / 100 г');
      expect(riceGeometry.secondaryAfterResults).toBe(true);

      const scrollProof = await page.evaluate(() => {
        const flow = document.querySelector<HTMLElement>('.nutrition-picker__search-flow');
        if (!flow) throw new Error('Food picker results scroll container is missing');
        const pageScrollY = window.scrollY;
        const before = flow.scrollTop;
        flow.scrollTop = flow.scrollHeight;
        return { before, pageScrollY, after: flow.scrollTop };
      });
      expect(scrollProof.after).toBeGreaterThan(scrollProof.before);
      expect(scrollProof.pageScrollY).toBe(0);
      await page.screenshot({
        path: test.info().outputPath(`${project}-${current.label}-keyboard-open-rice-results.png`),
      });
      await page.evaluate(() => {
        const flow = document.querySelector<HTMLElement>('.nutrition-picker__search-flow');
        if (flow) flow.scrollTop = 0;
      });

      await setViewportHeight(current.height);
      await search.blur();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset.yfcKeyboard))
        .toBe('hidden');

      await search.fill('картофель');
      await expect(
        page.getByText('Картофель жареный по-домашнему из свежего картофеля', { exact: true }),
      ).toBeVisible();
      await expect(page.getByText('289 ккал / 100 г', { exact: true })).toBeVisible();
      await expect(page.locator('.nutrition-food-result--picker')).toHaveCount(3);
      await expect(page.locator('.nutrition-food-result--picker').first()).toContainText(
        'Проверено YFC',
      );
      await setViewportHeight(420);
      await page.screenshot({
        path: test.info().outputPath(`${project}-${current.label}-potato-results.png`),
      });

      await search.fill('неизвестный продукт');
      const emptyState = page.getByText(
        'Здесь пока пусто. Найдите продукт по названию или создайте свой.',
        { exact: true },
      );
      await expect(emptyState).toBeVisible();
      const emptyGeometry = await page.evaluate(() => {
        const empty = document.querySelector<HTMLElement>('.nutrition-picker__empty');
        const secondary = document.querySelector<HTMLElement>('.nutrition-picker__secondary-tools');
        if (!empty || !secondary) throw new Error('Empty food picker state is missing');
        return {
          emptyBottom: empty.getBoundingClientRect().bottom,
          secondaryTop: secondary.getBoundingClientRect().top,
        };
      });
      expect(emptyGeometry.secondaryTop).toBeGreaterThanOrEqual(emptyGeometry.emptyBottom - 0.5);
      await page.screenshot({
        path: test.info().outputPath(`${project}-${current.label}-keyboard-open-empty.png`),
      });

      await setViewportHeight(current.height);
      await search.fill('рис');
      await expect(riceRow).toBeVisible();
      await search.blur();
      await expect
        .poll(() => page.evaluate(() => document.documentElement.dataset.yfcKeyboard))
        .toBe('hidden');
      const action = riceRow.locator('.nutrition-food-result__select');
      const favorite = riceRow.locator('.nutrition-food-result__favorite');
      await favorite.click();
      await expect.poll(() => favoriteRequests).toBeGreaterThan(0);
      await expect.poll(() => favoriteState).toBe(true);
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect(action).toBeVisible();
      await expect(favorite).toHaveAttribute('aria-pressed', 'true');
      await edit.click();
      await expect(page.getByRole('heading', { name: 'Изменить продукт' })).toBeVisible();
      await page.getByRole('button', { name: 'Отмена', exact: true }).click();
      await expect(riceRow).toBeVisible();
      for (const control of [favorite, edit]) {
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThanOrEqual(44);
        expect(box!.height).toBeGreaterThanOrEqual(44);
      }

      await action.hover();
      await page.mouse.down();
      await expect.poll(() => action.evaluate((button) => button.matches(':active'))).toBe(true);
      const pressedState = await action.evaluate((button) => {
        const parseColor = (value: string) => {
          const channels = value.match(/[\d.]+/g)?.map(Number) ?? [];
          const alpha = value.match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)/i)?.[1];
          if (value.trim() === 'transparent' || alpha === '0') return null;
          if (channels.length < 3) return null;
          return value.trim().startsWith('color(')
            ? channels.slice(0, 3)
            : channels.slice(0, 3).map((channel) => channel / 255);
        };
        const luminance = (channels: number[]) => {
          const weights = [0.2126, 0.7152, 0.0722];
          return channels.reduce((total, normalized, index) => {
            const linear =
              normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
            return total + linear * (weights[index] ?? 0);
          }, 0);
        };
        const styles = getComputedStyle(button);
        const card = button.closest<HTMLElement>('.nutrition-food-result');
        const background =
          parseColor(styles.backgroundColor) ||
          (card ? parseColor(getComputedStyle(card).backgroundColor) : null);
        const foreground = parseColor(styles.color);
        if (!background || !foreground)
          return {
            ratio: 0,
            background: styles.backgroundColor,
            color: styles.color,
            active: button.matches(':active'),
            hover: button.matches(':hover'),
          };
        const light = Math.max(luminance(background), luminance(foreground));
        const dark = Math.min(luminance(background), luminance(foreground));
        return {
          ratio: (light + 0.05) / (dark + 0.05),
          background: styles.backgroundColor,
          color: styles.color,
          active: button.matches(':active'),
          hover: button.matches(':hover'),
        };
      });
      expect(pressedState.ratio).toBeGreaterThanOrEqual(4.5);
      await page.screenshot({
        path: test.info().outputPath(`${project}-${current.label}-pressed.png`),
      });
      await page.mouse.up();
      await expect(
        page.getByRole('heading', {
          name: 'Рис белый приготовленный, без добавления масла',
          exact: true,
        }),
      ).toBeVisible();
      await expect(page.getByRole('spinbutton', { name: 'Количество' })).toBeFocused();
      await expect(page.getByLabel('Единица')).toHaveValue('g');
      await page.screenshot({
        path: test.info().outputPath(`${project}-${current.label}-selected.png`),
      });
      await page.getByRole('button', { name: 'Выбрать другое' }).click();
      await page.getByRole('button', { name: 'Закрыть добавление' }).click();
      await expect(page.getByRole('dialog')).not.toBeAttached();
    }
  });
});

test('variant B keeps the first result visible in mocked TMA with safe-area insets', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 844 });
  await installTelegramHarness(page, {
    colorScheme: 'dark',
    viewportHeight: 844,
    viewportStableHeight: 844,
    safeAreaInset: { top: 24, right: 0, bottom: 20, left: 0 },
    contentSafeAreaInset: { top: 24, right: 0, bottom: 20, left: 0 },
  });
  await mockNutritionApi(page);
  await page.route('**/api/v1/nutrition/foods/search*', async (route) => {
    const query = new URL(route.request().url()).searchParams.get('q') ?? '';
    const isRice = query.includes('рис');
    await route.fulfill({
      json: {
        items: isRice
          ? [
              { ...importedRiceFood, nutrition_basis_kind: 'per_100_g' },
              { ...verifiedRiceFood, nutrition_basis_kind: 'per_100_g' },
            ]
          : [],
        external_items: [],
        total: isRice ? 2 : 0,
        limit: 20,
        offset: 0,
        provider_status: 'not_requested',
      },
    });
  });

  await page.goto('/app?section=nutrition');
  await page
    .getByRole('region', { name: 'Завтрак' })
    .getByRole('button', { name: /Добавить/ })
    .click();
  const search = page.getByRole('searchbox', { name: 'Найти продукт' });
  await search.fill('рис');
  const emptyResults = page.locator('.nutrition-food-result--picker');
  await expect(emptyResults).toHaveCount(2);
  await search.focus();

  await page.setViewportSize({ width: 393, height: 420 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.style.getPropertyValue('--yfc-viewport-height')),
    )
    .toBe('420px');

  const geometry = await page.evaluate(() => {
    const viewport = window.visualViewport;
    const searchInput = document.querySelector<HTMLElement>('#nutrition-food-search');
    const firstResult = document.querySelector<HTMLElement>('.nutrition-food-result--picker');
    const title = firstResult?.querySelector<HTMLElement>('.nutrition-food-result__main strong');
    const facts = firstResult?.querySelector<HTMLElement>('.nutrition-food-result__main span');
    if (!viewport || !searchInput || !firstResult || !title || !facts) {
      throw new Error('Mocked TMA food picker geometry nodes are missing');
    }
    const visible = (element: HTMLElement) => {
      const bounds = element.getBoundingClientRect();
      return bounds.top >= viewport.offsetTop - 0.5 && bounds.bottom <= viewport.height + 0.5;
    };
    const rootStyle = getComputedStyle(document.documentElement);
    return {
      viewportHeight: viewport.height,
      searchVisible: visible(searchInput),
      titleVisible: visible(title),
      factsVisible: visible(facts),
      titleText: title.textContent,
      factsText: facts.textContent,
      safeTop: rootStyle.getPropertyValue('--yfc-tg-safe-top').trim(),
      safeBottom: rootStyle.getPropertyValue('--yfc-tg-safe-bottom').trim(),
      scrollY: window.scrollY,
      flowScrollTop: document.querySelector<HTMLElement>('.nutrition-picker__search-flow')
        ?.scrollTop,
    };
  });
  expect(geometry).toMatchObject({
    viewportHeight: 420,
    searchVisible: true,
    titleVisible: true,
    factsVisible: true,
    safeTop: '24px',
    safeBottom: '20px',
    scrollY: 0,
    flowScrollTop: 0,
  });
  expect(geometry.titleText).toContain('Рис белый приготовленный');
  expect(geometry.factsText).toContain('130 ккал / 100 г');

  await page.screenshot({
    path: test.info().outputPath('tma-393-dark-keyboard-open-rice.png'),
  });
  await page.setViewportSize({ width: 393, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.style.getPropertyValue('--yfc-viewport-height')),
    )
    .toBe('844px');
  await search.blur();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.yfcKeyboard))
    .toBe('hidden');
  await expect(search).toHaveValue('рис');
});

for (const theme of ['light', 'dark'] as const) {
  test(`951 batch keeps search, first result and confirmation visible with a mocked TMA keyboard ${theme}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installTelegramHarness(page, {
      colorScheme: theme,
      viewportHeight: 844,
      viewportStableHeight: 844,
      safeAreaInset: { top: 24, right: 0, bottom: 20, left: 0 },
      contentSafeAreaInset: { top: 24, right: 0, bottom: 20, left: 0 },
    });
    await mockNutritionApi(page);
    await page.route('**/api/v1/nutrition/diary/batch/preview', (route) =>
      route.fulfill({
        json: {
          energy_kcal: '130',
          protein_g: '2',
          fat_g: '1',
          carbs_g: '28',
          fiber_g: null,
        },
      }),
    );
    await page.route('**/api/v1/nutrition/foods/search*', (route) =>
      route.fulfill({
        json: {
          items: [
            { ...importedRiceFood, nutrition_basis_kind: 'per_100_g' },
            { ...verifiedRiceFood, nutrition_basis_kind: 'per_100_g' },
          ],
          external_items: [],
          total: 2,
          limit: 20,
          offset: 0,
          provider_status: 'not_requested',
        },
      }),
    );
    await page.goto('/app?section=nutrition');
    await page
      .getByRole('region', { name: 'Завтрак' })
      .getByRole('button', { name: /Добавить/ })
      .click();
    const search = page.getByRole('searchbox', { name: 'Найти продукт' });
    await search.fill('рис');
    const first = page.locator('.nutrition-food-result--picker').first();
    await first.getByRole('button', { name: /в подборку/ }).click();
    const confirm = page.getByRole('button', { name: 'Добавить в дневник', exact: true });
    await expect(confirm).toBeEnabled();
    await search.focus();
    await page.setViewportSize({ width: 390, height: 420 });
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.documentElement.style.getPropertyValue('--yfc-viewport-height'),
        ),
      )
      .toBe('420px');
    const geometry = await page.evaluate(() => {
      const viewport = window.visualViewport;
      const searchInput = document.querySelector<HTMLElement>('#nutrition-food-search');
      const title = document.querySelector<HTMLElement>(
        '.nutrition-food-result--picker .nutrition-food-result__main strong',
      );
      const facts = document.querySelector<HTMLElement>(
        '.nutrition-food-result--picker .nutrition-food-result__main span',
      );
      const footer = document.querySelector<HTMLElement>('.nutrition-batch__footer');
      const button = footer?.querySelector<HTMLElement>('button');
      if (!viewport || !searchInput || !title || !facts || !footer || !button)
        throw new Error('Missing batch keyboard geometry nodes');
      const visible = (element: HTMLElement, bottom = viewport.height) => {
        const bounds = element.getBoundingClientRect();
        return bounds.top >= viewport.offsetTop - 0.5 && bounds.bottom <= bottom + 0.5;
      };
      return {
        searchVisible: visible(searchInput),
        titleVisible: visible(title, footer.getBoundingClientRect().top),
        factsVisible: visible(facts, footer.getBoundingClientRect().top),
        buttonVisible: visible(button),
        scrollY: window.scrollY,
        flowScrollTop: document.querySelector<HTMLElement>('.nutrition-picker__search-flow')
          ?.scrollTop,
        bounds: Object.fromEntries(
          Object.entries({ searchInput, title, facts, footer, button }).map(([name, element]) => [
            name,
            {
              top: element.getBoundingClientRect().top,
              bottom: element.getBoundingClientRect().bottom,
            },
          ]),
        ),
      };
    });
    await page.screenshot({ path: info.outputPath('keyboard-diagnostic.png') });
    console.log('951_KEYBOARD_GEOMETRY', JSON.stringify(geometry));
    expect(geometry).toMatchObject({
      searchVisible: true,
      titleVisible: true,
      factsVisible: true,
      buttonVisible: true,
      scrollY: 0,
      flowScrollTop: 0,
    });
    const dir = resolve('..', 'docs', 'ux-proposals', 'issue-951', 'after');
    await mkdir(dir, { recursive: true });
    await page.screenshot({
      path: resolve(dir, `tma-${info.project.name}-390x420-${theme}-keyboard.png`),
    });
  });
}

test('Russian search shows separate preparation states with their own macros', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition');
  const breakfast = page.getByRole('region', { name: 'Завтрак' });
  await breakfast.getByRole('button', { name: /Добавить/ }).click();
  await page.getByRole('searchbox', { name: 'Найти продукт' }).fill('картофель');

  await expect(
    page.getByText('Картофель запечённый, способ приготовления не указан'),
  ).toBeVisible();
  await expect(page.getByText('Картофель отварной, способ приготовления не указан')).toBeVisible();
  await expect(page.getByText('Картофель фри из свежего картофеля, жареный')).toBeVisible();
  await expect(page.getByText('Картофель жареный по-домашнему из свежего картофеля')).toBeVisible();
  await expect(page.getByText('Картофельное пюре, способ приготовления не указан')).toBeVisible();
  await expect(page.getByText('93 ккал / 100 г')).toBeVisible();
  await expect(page.getByText('87 ккал / 100 г')).toBeVisible();
  await expect(page.getByText('289 ккал / 100 г')).toBeVisible();
  await page.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-114a/russian-food-preparation-states-mobile-390.png',
  });
  await page.getByText('Картофель фри из свежего картофеля, жареный').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-114a/russian-food-preparation-states-lower-mobile-390.png',
  });
});

test('Russian preparation states and oil variants apply beyond potatoes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition');
  const breakfast = page.getByRole('region', { name: 'Завтрак' });
  await breakfast.getByRole('button', { name: /Добавить/ }).click();
  await page.getByRole('searchbox', { name: 'Найти продукт' }).fill('яйцо');

  await expect(page.getByText('Яйцо целое варёное или пашот')).toBeVisible();
  await expect(page.getByText('Яйцо целое жареное без добавления масла')).toBeVisible();
  await expect(page.getByText('Яйцо целое жареное с растительным маслом')).toBeVisible();
  await expect(page.getByText('Яйцо целое жареное со сливочным маслом')).toBeVisible();
  await expect(page.getByText('155 ккал / 100 г')).toBeVisible();
  await expect(page.getByText('174 ккал / 100 г')).toBeVisible();
  const friedWithOil = page.getByRole('article').filter({
    hasText: 'Яйцо целое жареное с растительным маслом',
  });
  const friedWithButter = page.getByRole('article').filter({
    hasText: 'Яйцо целое жареное со сливочным маслом',
  });
  await expect(friedWithOil).toHaveCount(1);
  await expect(friedWithButter).toHaveCount(1);
  await expect(friedWithOil).toContainText('196 ккал / 100 г');
  await expect(friedWithButter).toContainText('196 ккал / 100 г');
  await page.getByText('Яйцо целое жареное с растительным маслом').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-114a/russian-food-oil-variants-mobile-390.png',
  });
});

test('nutrition diary is responsive, keyboard-safe and supports local quick add', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-19T09:00:00+03:00'));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition');

  await expect(page.getByRole('heading', { name: 'Питание', exact: true })).toBeVisible();
  const initiallyCollapsedBreakfast = page.getByRole('region', { name: 'Завтрак' });
  const breakfastToggle = initiallyCollapsedBreakfast.getByRole('button', {
    name: 'Завтрак',
    exact: true,
  });
  await expect(breakfastToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(initiallyCollapsedBreakfast.getByText('Греческий йогурт')).not.toBeVisible();
  await breakfastToggle.click();
  await expect(initiallyCollapsedBreakfast.getByText('Греческий йогурт')).toBeVisible();
  await expect(nutritionDaySummary(page)).toHaveCount(1);
  await expect(nutritionDaySummary(page)).toBeVisible();
  await expect(page.getByText('Немного выше ориентира: 20 ккал')).toBeVisible();
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 768, height: 900 },
    { width: 390, height: 844 },
    { width: 360, height: 740 },
  ]) {
    await page.setViewportSize(viewport);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    const week = page.getByRole('navigation', { name: 'Неделя дневника' });
    await expect(week.locator('button[aria-current="date"]')).toBeVisible();
    await expect(week.locator('button[aria-pressed="true"]')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Дата дневника' })).not.toBeAttached();
    const selectedDay = week.locator('button[aria-pressed="true"]');
    expect((await selectedDay.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    const summary = nutritionDaySummary(page);
    const targetBadge = summary.getByText('Базовая цель', { exact: true });
    const [weekBox, summaryBox, targetBadgeBox] = await Promise.all([
      week.boundingBox(),
      summary.boundingBox(),
      targetBadge.boundingBox(),
    ]);
    expect(weekBox).not.toBeNull();
    expect(summaryBox).not.toBeNull();
    expect(targetBadgeBox).not.toBeNull();
    expect(summaryBox!.y).toBeGreaterThanOrEqual(weekBox!.y + weekBox!.height);
    expect(targetBadgeBox!.y).toBeGreaterThanOrEqual(weekBox!.y + weekBox!.height);
  }

  const compactBreakfast = page.getByRole('region', { name: 'Завтрак' });
  const compactLunch = page.getByRole('region', { name: 'Обед' });
  const entry = compactBreakfast.getByRole('listitem');
  await expect(entry).toHaveCount(1);
  const [entryBox, headerBox] = await Promise.all([
    entry.boundingBox(),
    compactBreakfast.locator('.nutrition-meal__header').boundingBox(),
  ]);
  expect(entryBox).not.toBeNull();
  expect(headerBox).not.toBeNull();
  expect(entryBox!.height).toBeLessThanOrEqual(96);
  expect(headerBox!.height).toBeLessThanOrEqual(124);
  await expect(compactLunch.getByRole('button', { name: 'Обед', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect((await compactLunch.boundingBox())?.height).toBeLessThanOrEqual(88);
  await compactLunch.getByRole('button', { name: 'Обед', exact: true }).click();
  await expect(compactLunch.getByRole('button', { name: 'Обед', exact: true })).toHaveAttribute(
    'aria-expanded',
    'true',
  );
  await expect(
    compactLunch.getByText('Добавьте продукт — недавние будут под рукой.'),
  ).toBeVisible();
  await compactLunch.getByRole('button', { name: 'Обед', exact: true }).click();
  for (const action of await entry.locator('.nutrition-entry__actions button').all()) {
    const height = (await action.boundingBox())?.height;
    expect(height).toBeDefined();
    // Normalize Firefox coordinate rounding without changing the 44px minimum.
    expect(Math.round(height! * 16_384) / 16_384).toBeGreaterThanOrEqual(44);
  }
  await compactBreakfast.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-113A-round-5/nutrition-collapsible-meals-360.png',
  });

  await page.getByRole('button', { name: 'Предыдущая неделя' }).click();
  await expect(page.getByRole('heading', { name: 'Неделя', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Следующая неделя' }).click();
  await expect(page.getByRole('heading', { name: 'Эта неделя', exact: true })).toBeVisible();

  await openQuickAdd(page);
  const calories = page.getByRole('spinbutton', { name: 'Калории' });
  await expect(calories).toHaveAttribute('inputmode', 'decimal');
  await expect(calories).toHaveAttribute('enterkeyhint', 'next');
  await page
    .getByRole('textbox', { name: 'Название или контекст (необязательно)' })
    .fill('Обед вне дома');
  await calories.fill('640');
  await page.getByLabel('Время (необязательно)').fill('13:10');
  await expect(page.getByRole('button', { name: 'Сохранить Quick Add' })).toBeInViewport();
  await page.getByRole('button', { name: 'Сохранить Quick Add' }).click();
  await expect(page.getByRole('dialog')).not.toBeAttached();
  await expect(page.getByText('Обед вне дома')).toBeVisible();
  await expect(
    page.getByText('Приблизительно · своя оценка · частичные БЖУ · 13:10'),
  ).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  await page.getByRole('button', { name: /Изменить статус/ }).click();
  await page.getByRole('button', { name: 'День заполнен' }).click();
  await expect(page.getByText('День подтверждён')).toBeVisible();

  const breakfast = page.getByRole('region', { name: 'Завтрак' });
  const addButton = breakfast.getByRole('button', { name: /Добавить/ });
  await addButton.focus();
  await page.keyboard.press('Enter');
  const photoEntry = page.getByRole('button', { name: 'По фото этикетки' });
  const search = page.getByRole('searchbox', { name: 'Найти продукт' });
  await expect(search).toBeFocused();
  await expect(photoEntry).toBeVisible();
  await expect(search).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ввести вручную' })).toBeVisible();
  await expect(page.getByRole('button', { name: /штрихкод/i })).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Избранное' })).not.toBeVisible();
  await page.getByText('Каталог и фильтры', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Избранное' })).toBeVisible();
  await page.getByText('Другие способы добавления').click();
  await expect(page.getByRole('button', { name: 'Рецепты' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeAttached();
  await expect(addButton).toBeFocused();

  await addButton.click();
  const productResult = page.locator('.nutrition-food-result').filter({ hasText: 'Овсяная каша' });
  const favoriteButton = productResult.locator('.nutrition-food-result__favorite');
  await expect(favoriteButton).toBeVisible();
  const favoriteGeometry = await favoriteButton.evaluate((button) => {
    const buttonRect = button.getBoundingClientRect();
    const icon = button.querySelector<SVGElement>('.yfc-icon');
    const iconRect = icon?.getBoundingClientRect();
    const rowRect = button.closest('.nutrition-food-result')?.getBoundingClientRect();
    return {
      button: {
        left: buttonRect.left,
        right: buttonRect.right,
        top: buttonRect.top,
        bottom: buttonRect.bottom,
        width: buttonRect.width,
        height: buttonRect.height,
      },
      icon: iconRect
        ? {
            centerX: iconRect.left + iconRect.width / 2,
            centerY: iconRect.top + iconRect.height / 2,
          }
        : null,
      row: rowRect
        ? { left: rowRect.left, right: rowRect.right, top: rowRect.top, bottom: rowRect.bottom }
        : null,
    };
  });
  expect(favoriteGeometry.button.width).toBeGreaterThanOrEqual(44);
  expect(favoriteGeometry.button.height).toBeGreaterThanOrEqual(44);
  expect(favoriteGeometry.row).not.toBeNull();
  expect(favoriteGeometry.button.left).toBeGreaterThan(favoriteGeometry.row!.left);
  expect(favoriteGeometry.button.right).toBeLessThan(favoriteGeometry.row!.right);
  expect(favoriteGeometry.icon).not.toBeNull();
  expect(
    Math.abs(
      favoriteGeometry.icon!.centerX -
        (favoriteGeometry.button.left + favoriteGeometry.button.width / 2),
    ),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(
      favoriteGeometry.icon!.centerY -
        (favoriteGeometry.button.top + favoriteGeometry.button.height / 2),
    ),
  ).toBeLessThanOrEqual(1);
  await expect(favoriteButton).toHaveAttribute('aria-pressed', 'true');
  await favoriteButton.focus();
  await expect(favoriteButton).toBeFocused();
  await page.getByRole('button', { name: 'Выбрать Овсяная каша', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Количество' })).toHaveValue('1');
  await page.getByRole('button', { name: 'Добавить в дневник' }).click();
  await expect(page.getByRole('dialog')).not.toBeAttached();
  await expect(page.locator('.nutrition-entry').filter({ hasText: 'Овсяная каша' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);

  const oatmeal = page.locator('.nutrition-entry').filter({ hasText: 'Овсяная каша' });
  await oatmeal.getByRole('button', { name: 'Повторить Овсяная каша' }).click();
  await expect(page.getByRole('dialog', { name: 'Повторить продукт' })).toBeVisible();
  await expect(page.getByText('Новые записи добавятся к уже существующим.')).toBeVisible();
  await page.getByRole('dialog', { name: 'Повторить продукт' }).screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-536/nutrition-repeat-preview-mobile-360.png',
  });
  await expect(page.getByRole('textbox', { name: 'Дата назначения' })).toHaveValue('2026-08-19');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeAttached();
});

for (const theme of ['light', 'dark'] as const) {
  for (const width of [320, 360, 390, 393, 430]) {
    test(`Quick Add geometry ${theme} ${width}px`, async ({ page }, testInfo) => {
      await mockNutritionApi(page);
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((selectedTheme) => {
        localStorage.setItem('app-theme', selectedTheme);
      }, theme);
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/app?section=nutrition');
      await openQuickAdd(page);
      const calories = page.getByRole('spinbutton', { name: 'Калории' });
      const time = page.getByLabel('Время (необязательно)');
      await expect(calories).toBeVisible();
      await expect(time).toBeVisible();

      for (const state of ['empty', 'filled', 'keyboard-safe-area-long-label'] as const) {
        if (state === 'empty') {
          await expect(calories).toHaveValue('');
          await expect(time).toHaveValue('');
          await calories.focus();
        } else {
          await calories.fill('512.5');
          await time.fill('23:59');
          await expect(time).toHaveAttribute('type', 'time');
          if (state === 'keyboard-safe-area-long-label') {
            await page.evaluate(() => {
              const root = document.documentElement;
              root.style.setProperty('--yfc-layout-safe-left', '24px');
              root.style.setProperty('--yfc-layout-safe-right', '24px');
              root.style.setProperty('--yfc-layout-safe-bottom', '20px');
              document.querySelector('label[for="nutrition-quick-time"]')!.textContent =
                'Время (необязательно) — можно заполнить позднее';
            });
            await page.setViewportSize({ width, height: 420 });
          }
          await time.focus();
          await time.scrollIntoViewIfNeeded();
          await expect(time).toBeFocused();
          await expect(calories).toHaveValue('512.5');
          await expect(time).toHaveValue('23:59');
        }
        const geometry = await page.evaluate(() => {
          const measure = (selector: string) => {
            const node = document.querySelector<HTMLElement>(selector);
            if (!node) throw new Error(`Quick Add geometry node missing: ${selector}`);
            const rect = node.getBoundingClientRect();
            const style = getComputedStyle(node);
            return {
              left: rect.left,
              right: rect.right,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              height: rect.height,
              scrollWidth: node.scrollWidth,
              clientWidth: node.clientWidth,
              boxShadow: style.boxShadow,
              outlineStyle: style.outlineStyle,
            };
          };
          return {
            viewport: { width: innerWidth, height: innerHeight },
            colorScheme: document.documentElement.dataset.colorScheme,
            keyboard: document.documentElement.dataset.yfcKeyboard,
            safeLeft: getComputedStyle(document.documentElement)
              .getPropertyValue('--yfc-layout-safe-left')
              .trim(),
            safeRight: getComputedStyle(document.documentElement)
              .getPropertyValue('--yfc-layout-safe-right')
              .trim(),
            page: {
              scrollWidth: document.documentElement.scrollWidth,
              clientWidth: document.documentElement.clientWidth,
            },
            calories: measure('#nutrition-quick-calories'),
            time: measure('.nutrition-quick-add__primary-fields .time-control'),
            nativeTime: measure('#nutrition-quick-time'),
            timeLabel: measure('label[for="nutrition-quick-time"]'),
            body: measure('.nutrition-quick-add'),
          };
        });
        await page.screenshot({
          path: testInfo.outputPath(`quick-add-${state}.png`),
          animations: 'disabled',
        });
        const geometryPath = testInfo.outputPath(`geometry-${state}.json`);
        await writeFile(
          geometryPath,
          JSON.stringify(
            { browser: testInfo.project.name, theme, width, state, ...geometry },
            null,
            2,
          ),
        );
        await testInfo.attach(`geometry-${state}.json`, {
          path: geometryPath,
          contentType: 'application/json',
        });

        expect.soft(geometry.page.scrollWidth).toBeLessThanOrEqual(geometry.page.clientWidth + 1);
        expect.soft(geometry.colorScheme).toBe(theme);
        expect.soft(geometry.body.scrollWidth).toBeLessThanOrEqual(geometry.body.clientWidth + 1);
        for (const control of [geometry.calories, geometry.time, geometry.nativeTime]) {
          expect.soft(control.left).toBeGreaterThanOrEqual(geometry.body.left + 4);
          expect.soft(control.right).toBeLessThanOrEqual(geometry.body.right - 4);
          expect.soft(control.scrollWidth).toBeLessThanOrEqual(control.clientWidth + 1);
          expect.soft(control.height).toBeGreaterThanOrEqual(44);
        }
        expect
          .soft(Math.abs(geometry.calories.height - geometry.time.height))
          .toBeLessThanOrEqual(1);
        expect.soft(Math.abs(geometry.calories.width - geometry.time.width)).toBeLessThanOrEqual(1);
        if (width > 380) {
          expect
            .soft(Math.abs(geometry.calories.bottom - geometry.time.bottom))
            .toBeLessThanOrEqual(1);
        }
        expect.soft(geometry.timeLabel.right).toBeLessThanOrEqual(geometry.body.right - 4);
        if (state !== 'empty') {
          expect.soft(geometry.time.boxShadow).not.toBe('none');
          expect.soft(geometry.time.top).toBeGreaterThanOrEqual(geometry.body.top + 4);
          expect.soft(geometry.time.bottom).toBeLessThanOrEqual(geometry.body.bottom - 4);
          if (state === 'keyboard-safe-area-long-label') {
            expect.soft(geometry.keyboard).toBe('visible');
            expect.soft(geometry.safeLeft).toBe('24px');
            expect.soft(geometry.safeRight).toBe('24px');
          }
        } else {
          expect.soft(geometry.calories.outlineStyle).not.toBe('none');
        }
      }
    });
  }
}

test('dark nutrition uses the shared lime status and progress accents', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('app-theme', 'dark'));
  await mockNutritionApi(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/app?section=nutrition');

  const status = page.getByText('Базовая цель', { exact: true });
  await expect(status).toHaveCSS('background-color', 'rgb(34, 34, 34)');
  await expect(status).toHaveCSS('border-color', 'rgb(89, 111, 56)');
  await expect(status).toHaveCSS('color', 'rgb(185, 234, 114)');
  await expect(
    page.getByRole('progressbar', { name: /Калории:/ }).locator(':scope > span'),
  ).toHaveCSS('background-color', 'rgb(178, 245, 32)');
  const activeNutrition = page.getByRole('link', { name: 'Питание', exact: true });
  await expect(activeNutrition).toHaveAttribute('aria-current', 'page');
  await expectSelectedChoice(activeNutrition);
  const lunch = page.getByRole('region', { name: 'Обед' });
  await expect(lunch.getByRole('button', { name: 'Обед', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect((await lunch.boundingBox())?.height).toBeLessThanOrEqual(88);
  await lunch.scrollIntoViewIfNeeded();
  await lunch.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-113A-round-5/nutrition-collapsible-meals-dark-390x844.png',
  });
});

test('Russian search supplements local food with USDA generic result and persists the diary entry', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-08-19T09:00:00+03:00'));
  await page.setViewportSize({ width: 390, height: 844 });
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition');

  const breakfast = page.getByRole('region', { name: 'Завтрак' });
  await breakfast.getByRole('button', { name: /Добавить/ }).click();
  const search = page.getByRole('searchbox', { name: 'Найти продукт' });
  await search.fill('рис');

  await expect(
    page.getByRole('button', { name: 'Выбрать Рис домашний', exact: true }),
  ).toBeVisible();
  await expect(page.getByText('Рис белый приготовленный, без добавления масла')).toBeVisible();
  await expect(page.getByText('Рис бурый приготовленный, без добавления масла')).toBeVisible();
  await expect(page.getByText('Рис дикий приготовленный, без добавления масла')).toBeVisible();
  await expect(page.getByText(/CC0-1.0/).first()).toBeVisible();
  await page.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-114a/generic-rice-search-390x844.png',
  });
  await page
    .getByText('Рис белый приготовленный, без добавления масла')
    .locator('..')
    .locator('..')
    .getByRole('button', { name: 'Выбрать продукт' })
    .click();
  const amount = page.getByRole('spinbutton', { name: 'Количество' });
  await expect(amount).toHaveValue('100');
  await expect(amount).toBeFocused();
  await page.getByRole('button', { name: 'Добавить в дневник' }).click();

  await expect(page.getByRole('dialog')).not.toBeAttached();
  const entry = page
    .locator('.nutrition-entry')
    .filter({ hasText: 'Рис белый приготовленный, без добавления масла' });
  await expect(entry).toContainText('130');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.reload();
  const breakfastAfterReload = page.getByRole('region', { name: 'Завтрак' });
  const reloadedToggle = breakfastAfterReload.getByRole('button', { name: 'Завтрак', exact: true });
  await expect(reloadedToggle).toHaveAttribute('aria-expanded', 'false');
  await reloadedToggle.click();
  const reloadedEntry = page
    .locator('.nutrition-entry')
    .filter({ hasText: 'Рис белый приготовленный, без добавления масла' });
  await expect(reloadedEntry).toBeVisible();
  await reloadedEntry.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: '../.artifacts/runtime/tests/screenshots/task-114a/generic-rice-added-390x844.png',
  });
});

for (const width of [360, 393, 430]) {
  for (const theme of ['light', 'dark'] as const) {
    for (const runtime of ['web', 'tma'] as const) {
      test(`#868 water intent ${width} ${theme} ${runtime}`, async ({ page }, testInfo) => {
        await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
        await page.setViewportSize({ width, height: 844 });
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
        if (runtime === 'tma') {
          await installTelegramHarness(page, {
            colorScheme: theme,
            viewportHeight: 844,
            safeAreaInset: { top: 24, bottom: 34, left: 0, right: 0 },
            contentSafeAreaInset: { top: 16, bottom: 0, left: 0, right: 0 },
          });
        }
        const apiState = await mockNutritionApi(page, 'loading');
        await page.goto('/app?section=nutrition');
        await expect(page.getByText('Загружаем гидратацию…')).toBeVisible();
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
        await page.goto('/app?section=today');
        const water = async () => {
          await page.getByRole('button', { name: 'Быстро добавить', exact: true }).click();
          await page.getByRole('link', { name: 'Вода', exact: true }).click();
        };
        await water();
        await expect(page).toHaveURL(/hydration=quick/);
        apiState.releaseHydrationLoading();
        const hydration = page.getByRole('region', { name: 'Гидратация' });
        const preset = hydration.getByRole('button', { name: /Стакан.*250 мл/ });
        await expect(preset).toBeInViewport({ ratio: 1 });
        await expect(preset).toBeFocused();
        await expect(page).not.toHaveURL(/hydration=quick/);
        const dock = page.locator('#appBottomNav');
        const presetBox = await preset.boundingBox();
        const dockBox = await dock.boundingBox();
        if (dockBox) expect(presetBox!.y + presetBox!.height).toBeLessThan(dockBox.y);
        await page.screenshot({ path: testInfo.outputPath('water-intent-visible.png') });
        if (width === 360) {
          await capture1429(
            page,
            `${testInfo.project.name}-${theme}-${width}-${runtime}-water-intent.png`,
            false,
          );
        }
        await preset.click();
        await expect(hydration.getByText('Добавлено 250 мл')).toBeVisible();
        await expect(hydration.getByText('1100 из 2200 мл', { exact: true })).toBeVisible();
        await hydration.getByText('Другой напиток или объём').click();
        const volume = hydration
          .getByRole('region', { name: 'Другой напиток или объём' })
          .getByLabel('Объём, мл');
        await volume.fill('425');
        await page.evaluate(() => {
          if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
          window.scrollTo(0, 0);
        });
        await water();
        await expect(preset).toBeInViewport({ ratio: 1 });
        await expect(page).not.toHaveURL(/hydration=quick/);
        await expect(volume).toHaveValue('425');
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.goBack();
        await expect(page).not.toHaveURL(/hydration=quick/);
        await expect(volume).toHaveValue('425');
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width + 1,
        );
        await page.reload();
        await expect(
          hydration.getByRole('region', { name: 'Другой напиток или объём' }),
        ).toHaveCount(0);
        await hydration.getByText('Другой напиток или объём').click();
        await expect(
          hydration
            .getByRole('region', { name: 'Другой напиток или объём' })
            .getByLabel('Объём, мл'),
        ).toBeVisible();
        await expect(preset).not.toBeFocused();
      });
    }
  }
}

async function capture1429(page: Page, name: string, fullPage = true) {
  if (!process.env.CAPTURE_1429_AFTER_DIR) return;
  await mkdir(process.env.CAPTURE_1429_AFTER_DIR, { recursive: true });
  await page.screenshot({
    path: resolve(process.env.CAPTURE_1429_AFTER_DIR, name),
    fullPage,
    ...(name.endsWith('.jpg') ? { type: 'jpeg', quality: 65 } : {}),
  });
}

for (const width of [320, 360, 393, 430, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`#1430 meal totals ${width} ${theme}`, async ({ page }, testInfo) => {
      await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
      await mockNutritionApi(page);
      const partial: FoodDiaryEntry = {
        ...yogurtEntry,
        id: 22,
        meal_type: 'lunch',
        entry_kind: 'quick_add',
        food_id: null,
        food_name: 'Обед вне дома',
        nutrition: { ...zeroNutrition, energy_kcal: '207', protein_g: null, carbs_g: null },
      };
      const dinner: FoodDiaryEntry = {
        ...yogurtEntry,
        id: 24,
        meal_type: 'dinner',
        food_name: 'Рыба с овощами',
        nutrition: {
          ...zeroNutrition,
          energy_kcal: '501',
          protein_g: '24.5',
          fat_g: '18.2',
          carbs_g: '40.9',
        },
      };
      const snack: FoodDiaryEntry = {
        ...yogurtEntry,
        id: 23,
        meal_type: 'snacks',
        food_name: 'Фрукты',
        nutrition: { ...zeroNutrition, energy_kcal: '224', protein_g: '6.05', carbs_g: '12.34' },
      };
      await page.route('**/api/v1/nutrition/diary?*', (route) =>
        route.fulfill({
          json: {
            diary_date: '2026-08-19',
            timezone: 'Europe/Moscow',
            meals: [
              { meal_type: 'breakfast', entries: [yogurtEntry], totals: yogurtEntry.nutrition },
              { meal_type: 'lunch', entries: [partial], totals: partial.nutrition },
              { meal_type: 'dinner', entries: [dinner], totals: dinner.nutrition },
              { meal_type: 'snacks', entries: [snack], totals: snack.nutrition },
            ],
            totals: {
              ...zeroNutrition,
              energy_kcal: '1085',
              protein_g: null,
              fat_g: '21.8',
              carbs_g: null,
            },
            targets: null,
            remaining: null,
            status: 'incomplete',
            status_is_explicit: false,
          },
        }),
      );
      await page.goto('/app?section=nutrition');
      const totals = nutritionDaySummary(page).getByLabel('Сумма макронутриентов');
      await expect(totals).toBeVisible();
      await expect(totals).toContainText('Белки— г');
      await expect(totals).toContainText('Жиры21,8 г');
      await expect(totals).toContainText('Углеводы— г');
      if (process.env.MACRO_STATE_CAPTURE_DIR) {
        await mkdir(process.env.MACRO_STATE_CAPTURE_DIR, { recursive: true });
        await nutritionDaySummary(page).screenshot({
          path: resolve(
            process.env.MACRO_STATE_CAPTURE_DIR,
            `${testInfo.project.name}-${theme}-${width}-no-goal.png`,
          ),
        });
      }
      for (const name of ['Завтрак', 'Обед', 'Ужин', 'Перекусы']) {
        const toggle = page
          .getByRole('region', { name })
          .getByRole('button', { name, exact: true });
        await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      }

      const card = page.locator('.nutrition-food-card');
      await card.evaluate((element) => element.scrollIntoView({ block: 'start' }));
      if (process.env.CAPTURE_1430_DIR) {
        await mkdir(process.env.CAPTURE_1430_DIR, { recursive: true });
        const name = `${testInfo.project.name}-${theme}-${width}`;
        await card.screenshot({ path: resolve(process.env.CAPTURE_1430_DIR, `${name}-meals.png`) });
        if (width === 393) {
          await page.screenshot({
            path: resolve(process.env.CAPTURE_1430_DIR, `${name}-viewport.png`),
          });
        }
      }

      const summaries = card.locator('.nutrition-meal__header > div:first-child > span');
      expect(
        (await summaries.allTextContents()).map((text) => text.replace(/\u00a0/g, ' ')),
      ).toEqual([
        '153 ккал · Б 17,1 · Ж 3,6 · У 10,8 г · 1 запись',
        '207 ккал · Б — · Ж 0 · У — г · 1 запись',
        '501 ккал · Б 24,5 · Ж 18,2 · У 40,9 г · 1 запись',
        '224 ккал · Б 6,1 · Ж 0 · У 12,3 г · 1 запись',
      ]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width + 1,
      );
      const geometry = await card.locator('.nutrition-meal__header').evaluateAll((headers) =>
        headers.map((header) => {
          const summary = header.querySelector<HTMLElement>(':scope > div:first-child > span')!;
          const button = header.querySelector<HTMLElement>('.nutrition-meal__actions button')!;
          const summaryRect = summary.getBoundingClientRect();
          const buttonRect = button.getBoundingClientRect();
          return {
            summaryRight: summaryRect.right,
            summaryTop: summaryRect.top,
            summaryScroll: summary.scrollWidth,
            summaryWidth: summary.clientWidth,
            buttonLeft: buttonRect.left,
            buttonBottom: buttonRect.bottom,
            buttonRight: buttonRect.right,
            buttonHeight: buttonRect.height,
          };
        }),
      );
      for (const row of geometry) {
        expect(
          row.summaryRight <= row.buttonLeft + 1 || row.summaryTop >= row.buttonBottom - 1,
        ).toBe(true);
        expect(row.summaryScroll).toBeLessThanOrEqual(row.summaryWidth + 1);
        expect(row.buttonHeight).toBeGreaterThanOrEqual(44);
        expect(Math.abs(row.buttonRight - geometry[0]!.buttonRight)).toBeLessThanOrEqual(1);
      }
      if (width < 500) {
        const [cardBox, dockBox] = await Promise.all([
          card.boundingBox(),
          page.locator('#appBottomNav').boundingBox(),
        ]);
        expect(cardBox!.y + cardBox!.height).toBeLessThanOrEqual(dockBox!.y);
      }
      const breakfast = page.getByRole('region', { name: 'Завтрак' });
      const toggle = breakfast.getByRole('button', { name: 'Завтрак', exact: true });
      await toggle.focus();
      await expect(toggle).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(breakfast.getByText('Греческий йогурт')).toBeVisible();
      await expect(breakfast.locator('.nutrition-meal__header')).toContainText('Б 17,1');
      await page.keyboard.press('Space');
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`#1430 totals refresh after add, edit and delete ${theme}`, async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
    await page.setViewportSize({ width: 393, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
    await mockNutritionApi(page);
    let current: FoodDiaryEntry | null = null;
    await page.route('**/api/v1/nutrition/diary?*', (route) =>
      route.fulfill({
        json: {
          diary_date: '2026-08-19',
          timezone: 'Europe/Moscow',
          meals: [
            {
              meal_type: 'breakfast',
              entries: current ? [current] : [],
              totals: current?.nutrition ?? zeroNutrition,
            },
            ...(['lunch', 'dinner', 'snacks'] as const).map((meal_type) => ({
              meal_type,
              entries: [],
              totals: zeroNutrition,
            })),
          ],
          totals: current?.nutrition ?? zeroNutrition,
          targets: null,
          remaining: null,
          status: current ? 'incomplete' : 'unlogged',
          status_is_explicit: false,
        },
      }),
    );
    await page.route('**/api/v1/nutrition/diary/entries', (route) => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON().meal_type).toBe('breakfast');
      current = {
        ...yogurtEntry,
        food_name: 'Овсяная каша',
        nutrition: {
          ...zeroNutrition,
          energy_kcal: '180',
          protein_g: '6',
          fat_g: '3',
          carbs_g: '31',
        },
      };
      return route.fulfill({ status: 201, json: current });
    });
    await page.route('**/api/v1/nutrition/diary/entries/*', (route) => {
      if (route.request().method() === 'PATCH') {
        expect(route.request().postDataJSON().amount).toBe(150);
        current = {
          ...current!,
          amount: '150',
          nutrition: { ...current!.nutrition, energy_kcal: '270', protein_g: '9.25' },
        };
        return route.fulfill({ json: current });
      }
      expect(route.request().method()).toBe('DELETE');
      current = null;
      return route.fulfill({ status: 204, body: '' });
    });

    await page.goto('/app?section=nutrition');
    const breakfast = page.getByRole('region', { name: 'Завтрак' });
    const summary = breakfast.locator('.nutrition-meal__header > div:first-child > span');
    const capture = async (state: string) => {
      if (!process.env.CAPTURE_1430_DIR) return;
      await mkdir(process.env.CAPTURE_1430_DIR, { recursive: true });
      await page.locator('.nutrition-food-card').screenshot({
        path: resolve(
          process.env.CAPTURE_1430_DIR,
          `${testInfo.project.name}-${theme}-393-${state}.png`,
        ),
      });
    };
    await expect(summary).toHaveText('Пока без записей');
    await breakfast.getByRole('button', { name: /Добавить/ }).click();
    await page.getByRole('button', { name: 'Выбрать Овсяная каша', exact: true }).click();
    await page.getByRole('button', { name: 'Добавить в дневник' }).click();
    await expect(summary).toHaveText('180 ккал · Б 6 · Ж 3 · У 31 г · 1 запись');
    await capture('added');

    const toggle = breakfast.getByRole('button', { name: 'Завтрак', exact: true });
    if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
    await breakfast.getByRole('button', { name: 'Изменить Овсяная каша' }).click();
    await breakfast.getByRole('spinbutton', { name: 'Количество' }).fill('150');
    await breakfast.getByRole('button', { name: 'Сохранить' }).click();
    await expect(summary).toHaveText('270 ккал · Б 9,3 · Ж 3 · У 31 г · 1 запись');
    await capture('edited');

    await breakfast.getByRole('button', { name: 'Удалить Овсяная каша' }).click();
    await page
      .getByRole('dialog', { name: 'Удалить запись?' })
      .getByRole('button', { name: 'Удалить' })
      .click();
    await expect(summary).toHaveText('Пока без записей');
    await capture('deleted');
  });

  test(`#1430 long values with enlarged text ${theme}`, async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
    await mockNutritionApi(page);
    const totals = {
      ...zeroNutrition,
      energy_kcal: '12345678.9',
      protein_g: '123456.78',
      fat_g: '0',
      carbs_g: '98765.4',
    };
    await page.route('**/api/v1/nutrition/diary?*', (route) =>
      route.fulfill({
        json: {
          diary_date: '2026-08-19',
          timezone: 'Europe/Moscow',
          meals: [
            { meal_type: 'breakfast', entries: [yogurtEntry], totals },
            ...(['lunch', 'dinner', 'snacks'] as const).map((meal_type) => ({
              meal_type,
              entries: [],
              totals: zeroNutrition,
            })),
          ],
          totals,
          targets: null,
          remaining: null,
          status: 'incomplete',
          status_is_explicit: false,
        },
      }),
    );
    await page.goto('/app?section=nutrition');
    const breakfast = page.getByRole('region', { name: 'Завтрак' });
    const toggle = breakfast.getByRole('button', { name: 'Завтрак', exact: true });
    await toggle.click();
    const summary = breakfast.locator('.nutrition-meal__header > div:first-child > span');
    await expect(summary).toContainText('12 345 679 ккал');
    await expect(summary).toContainText('Б 123 456,8');
    await page.addStyleTag({
      content:
        '.nutrition-meal__header h2 { font-size: 2.1rem !important; } .nutrition-meal__header > div > span { font-size: 1.52rem !important; }',
    });
    const titleLines = await toggle
      .locator('span')
      .first()
      .evaluate((element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getClientRects().length;
      });
    expect(titleLines).toBe(1);
    const dimensions = await summary.evaluate((element) => ({
      scroll: element.scrollWidth,
      client: element.clientWidth,
    }));
    expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      321,
    );
    const action = breakfast.getByRole('button', { name: /Добавить/ });
    const [textBox, actionBox] = await Promise.all([summary.boundingBox(), action.boundingBox()]);
    expect(
      textBox!.x + textBox!.width <= actionBox!.x + 1 ||
        textBox!.y >= actionBox!.y + actionBox!.height - 1,
    ).toBe(true);
    if (process.env.CAPTURE_1430_DIR) {
      await mkdir(process.env.CAPTURE_1430_DIR, { recursive: true });
      await breakfast.screenshot({
        path: resolve(
          process.env.CAPTURE_1430_DIR,
          `${testInfo.project.name}-${theme}-320-text-200.png`,
        ),
      });
    }
  });
}

for (const width of [320, 360, 393, 430, 1280, 1440]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`#1429 diary priority ${width} ${theme}`, async ({ page }, testInfo) => {
      await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
      await page.setViewportSize({ width, height: width < 500 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
      await mockNutritionApi(page, 'data', 'female', undefined, true, {
        source_date: '2026-08-18',
        source_meal_type: 'lunch',
        entry_count: 1,
      });
      await page.route('**/api/v1/coach-nutrition-proposals', (route) =>
        route.fulfill({ json: [] }),
      );
      await page.goto('/app?section=nutrition');
      await expect(page.getByText('Загружаем предложения тренера…')).toHaveCount(0);

      const selectors = [
        '.nutrition-day-summary',
        '.nutrition-food-card',
        '.hydration-card',
        '.nutrition-suggestions',
      ];
      for (const selector of selectors) await expect(page.locator(selector)).toBeVisible();
      await expect(nutritionDaySummary(page).locator('.nutrition-completeness')).toBeVisible();
      await expect(
        page.getByRole('region', { name: 'Обед' }).getByTestId('nutrition-repeat-default'),
      ).toBeVisible();
      const positions = await page.evaluate(
        (items) =>
          items.map((selector) => {
            const element = document.querySelector(selector)!;
            return {
              top: element.getBoundingClientRect().top,
              index: [...element.parentElement!.children].indexOf(element),
            };
          }),
        selectors,
      );
      expect(positions.map((position) => position.index)).toEqual(
        [...positions.map((position) => position.index)].sort((a, b) => a - b),
      );
      expect(positions.map((position) => position.top)).toEqual(
        [...positions.map((position) => position.top)].sort((a, b) => a - b),
      );
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width + 1,
      );
      const days = page.locator('.nutrition-diary .week-strip__day');
      await expect(days).toHaveCount(7);
      for (const day of await days.all()) {
        const box = (await day.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      }
      const actions = page.locator('.nutrition-diary__primary-actions button');
      await expect(actions).toHaveCount(2);
      await expect(actions.nth(0)).toHaveAccessibleName('Добавить еду в текущий приём пищи');
      await expect(actions.nth(1)).toHaveAccessibleName('Добавить воду');
      const actionBoxes = await Promise.all([
        actions.nth(0).boundingBox(),
        actions.nth(1).boundingBox(),
      ]);
      expect(actionBoxes[0]!.y).toBeCloseTo(actionBoxes[1]!.y, 0);
      expect(actionBoxes[0]!.width).toBeCloseTo(actionBoxes[1]!.width, 0);
      const backgrounds = await actions.evaluateAll((items) =>
        items.map((item) => getComputedStyle(item).backgroundColor),
      );
      expect(backgrounds[0]).toEqual(backgrounds[1]);
      for (const action of await actions.all()) {
        const dimensions = await action.evaluate((button) => ({
          scroll: button.scrollWidth,
          client: button.clientWidth,
        }));
        expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client + 1);
        expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      if (width < 500) {
        const presets = page.locator('.hydration-presets .ui-button');
        const firstRow = await Promise.all(
          [0, 1, 2].map((index) => presets.nth(index).boundingBox()),
        );
        expect(firstRow[0]?.y).toBe(firstRow[1]?.y);
        expect(firstRow[0]?.y).toBe(firstRow[2]?.y);
      }
      const extension =
        testInfo.project.name === 'webkit' && theme === 'dark' && width >= 1280 ? 'jpg' : 'png';
      await capture1429(page, `${testInfo.project.name}-${theme}-${width}-partial.${extension}`);
    });
  }
}

test('#1440 primary actions keep visible keyboard focus in order', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 844 });
  await mockNutritionApi(page);
  await page.goto('/app?section=nutrition');
  const food = page.getByTestId('nutrition-add-product');
  const water = page.getByRole('button', { name: 'Добавить воду', exact: true });
  for (
    let index = 0;
    index < 80 && !(await food.evaluate((el) => el === document.activeElement));
    index += 1
  ) {
    await page.keyboard.press('Tab');
  }
  for (const action of [food, water]) {
    await expect(action).toBeFocused();
    expect(await action.evaluate((el) => el.matches(':focus-visible'))).toBe(true);
    expect(
      await action.evaluate((el) => {
        const css = getComputedStyle(el);
        return css.outlineStyle !== 'none' || css.boxShadow !== 'none';
      }),
    ).toBe(true);
    await page.keyboard.press('Tab');
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`#1429 one-click repeat advances and undo preserves keyboard access ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
    await page.setViewportSize({ width: 393, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
    await mockNutritionApi(page);
    await page.route('**/api/v1/coach-nutrition-proposals', (route) => route.fulfill({ json: [] }));
    const proposalsLoaded = page.waitForResponse('**/api/v1/coach-nutrition-proposals');
    let copiedEntries: FoodDiaryEntry[] = [];
    let undoAttempts = 0;
    let copyKey = '';
    const copied = {
      ...yogurtEntry,
      id: 91,
      created_at: '2026-08-19T10:00:00',
      updated_at: '2026-08-19T10:00:00',
    };
    const second = {
      ...copied,
      id: 92,
      food_id: 7,
      food_name: 'Овсяная каша',
      food_brand: null,
      amount: '100.000',
      weight_g: '100.000',
      nutrition: {
        energy_kcal: '360.00',
        protein_g: '12.000',
        fat_g: '6.000',
        carbs_g: '62.000',
        fiber_g: '8.000',
      },
    };
    const combined = {
      energy_kcal: '513.00',
      protein_g: '29.100',
      fat_g: '9.600',
      carbs_g: '72.800',
      fiber_g: '8.000',
    };
    await page.route('**/api/v1/nutrition/diary?*', async (route) => {
      await route.fulfill({
        json: {
          diary_date: '2026-08-19',
          timezone: 'Europe/Moscow',
          meals: [
            {
              meal_type: 'breakfast',
              entries: copiedEntries,
              totals:
                copiedEntries.length === 2
                  ? combined
                  : (copiedEntries[0]?.nutrition ?? zeroNutrition),
            },
            ...['lunch', 'dinner', 'snacks'].map((meal_type) => ({
              meal_type,
              entries: [],
              totals: zeroNutrition,
            })),
          ],
          totals:
            copiedEntries.length === 2 ? combined : (copiedEntries[0]?.nutrition ?? zeroNutrition),
          targets: {
            energy_kcal: '2000.00',
            protein_g: '140.000',
            fat_g: '70.000',
            carbs_g: '220.000',
          },
          remaining:
            copiedEntries.length === 2
              ? {
                  energy_kcal: '1487.00',
                  protein_g: '110.900',
                  fat_g: '60.400',
                  carbs_g: '147.200',
                }
              : copiedEntries.length === 1
                ? {
                    energy_kcal: '1640.00',
                    protein_g: '128.000',
                    fat_g: '64.000',
                    carbs_g: '158.000',
                  }
                : {
                    energy_kcal: '2000.00',
                    protein_g: '140.000',
                    fat_g: '70.000',
                    carbs_g: '220.000',
                  },
          status: copiedEntries.length ? 'incomplete' : 'unlogged',
          status_is_explicit: false,
          repeat_candidate: {
            source_date: '2026-08-18',
            source_meal_type: copiedEntries.length ? 'lunch' : 'breakfast',
            entry_count: copiedEntries.length ? 1 : 2,
          },
        },
      });
    });
    await page.route('**/api/v1/nutrition/diary/copy/meal/preview', (route) =>
      route.fulfill({
        json: {
          copy_scope: 'meal',
          source_date: '2026-08-18',
          source_meal_type: 'breakfast',
          target_date: '2026-08-19',
          target_meal_type: 'breakfast',
          entries: [copied, second],
          preview_token: 'preview-token-1234567890',
          previewed_at: '2026-08-19T08:00:00',
        },
      }),
    );
    await page.route('**/api/v1/nutrition/diary/copy/meal', async (route) => {
      expect(route.request().headers()['x-require-empty-meal']).toBe('true');
      expect(route.request().postDataJSON().preview_token).toBe('preview-token-1234567890~quick');
      const key = route.request().headers()['idempotency-key'];
      if (!key) throw new Error('Missing repeat idempotency key');
      if (!copyKey) {
        copyKey = key;
        return route.fulfill({ status: 503, json: { detail: 'temporary failure' } });
      }
      expect(key).toBe(copyKey);
      copiedEntries = [copied, second];
      await route.fulfill({ status: 201, json: { entries: copiedEntries, replayed: false } });
    });
    await page.route('**/api/v1/nutrition/diary/entries/*', async (route) => {
      expect(route.request().headers()['x-diary-entry-version']).toBe(copied.created_at);
      expect(new URL(route.request().url()).pathname).toMatch(/~undo$/);
      const id = Number(
        new URL(route.request().url()).pathname.split('/').at(-1)?.replace('~undo', ''),
      );
      if (!copiedEntries.some((item) => item.id === id)) return route.fulfill({ status: 404 });
      if (id === second.id && ++undoAttempts === 1)
        return route.fulfill({ status: 409, json: { detail: 'entry changed' } });
      copiedEntries = copiedEntries.filter((item) => item.id !== id);
      await route.fulfill({ status: 204 });
    });
    await page.goto('/app?section=nutrition');
    await proposalsLoaded;
    await expect(page.getByText('Загружаем предложения тренера…')).toHaveCount(0);
    const repeat = page.getByTestId('nutrition-repeat-default');
    await expect(page.getByText('Завтрак за 18.08.2026 — в дневник за 19.08.2026')).toBeVisible();
    await capture1429(page, `${testInfo.project.name}-${theme}-393-empty.png`);
    await repeat.scrollIntoViewIfNeeded();
    await repeat.focus();
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await page.keyboard.press('Enter');
    await expect(
      page.getByText('Не удалось проверить, добавлен ли завтрак. Попробуйте ещё раз.'),
    ).toBeVisible();
    await capture1429(page, `${testInfo.project.name}-${theme}-393-repeat-error.png`);
    await repeat.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Завтрак добавлен')).toBeVisible();
    await expect(page.getByText('Обед за 18.08.2026 — в дневник за 19.08.2026')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(
      Math.abs((await page.evaluate(() => window.scrollY)) - scrollBefore),
    ).toBeLessThanOrEqual(1);
    await capture1429(page, `${testInfo.project.name}-${theme}-393-added.png`);
    const undo = page.getByRole('button', { name: 'Отменить повтор завтрака' });
    await undo.focus();
    await page.keyboard.press('Enter');
    const retryUndo = page.getByRole('button', { name: 'Повторить отмену завтрака' });
    await expect(retryUndo).toBeVisible();
    await expect(retryUndo).toBeEnabled();
    await capture1429(page, `${testInfo.project.name}-${theme}-393-undo-error.png`);
    await retryUndo.focus();
    await expect(retryUndo).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Повтор завтрака отменён')).toBeVisible();
    await expect(page.getByText('Завтрак за 18.08.2026 — в дневник за 19.08.2026')).toBeVisible();
    await capture1429(page, `${testInfo.project.name}-${theme}-393-undone.png`);
    const breakfast = page.getByRole('region', { name: 'Завтрак' });
    await breakfast.getByRole('button', { name: 'Завтрак', exact: true }).click();
    await breakfast.getByRole('button', { name: 'Повторить вчера' }).click();
    await expect(page.getByRole('dialog', { name: 'Повторить приём пищи' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Подтвердить' })).toBeEnabled();
    await capture1429(page, `${testInfo.project.name}-${theme}-393-manual.png`);
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`#1429 full diary keeps four meals above hydration ${theme}`, async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
    await page.setViewportSize({ width: 393, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
    await mockNutritionApi(page);
    await page.route('**/api/v1/nutrition/diary?*', (route) =>
      route.fulfill({
        json: {
          diary_date: '2026-08-19',
          timezone: 'Europe/Moscow',
          meals: ['breakfast', 'lunch', 'dinner', 'snacks'].map((meal_type, index) => ({
            meal_type,
            entries: [{ ...yogurtEntry, id: 100 + index, meal_type }],
            totals: yogurtEntry.nutrition,
          })),
          totals: {
            energy_kcal: '612.00',
            protein_g: '68.400',
            fat_g: '14.400',
            carbs_g: '43.200',
            fiber_g: null,
          },
          targets: {
            energy_kcal: '2000.00',
            protein_g: '140.000',
            fat_g: '70.000',
            carbs_g: '220.000',
          },
          remaining: {
            energy_kcal: '1388.00',
            protein_g: '71.600',
            fat_g: '55.600',
            carbs_g: '176.800',
          },
          status: 'complete',
          status_is_explicit: true,
          repeat_candidate: null,
        },
      }),
    );
    await page.goto('/app?section=nutrition');
    await expect(page.getByRole('region', { name: 'Перекусы' })).toBeVisible();
    await expect(page.getByTestId('nutrition-repeat-default')).toHaveCount(0);
    await capture1429(page, `${testInfo.project.name}-${theme}-393-full.png`);
  });

  test(`#1429 undo remains available after the final repeat ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
    await page.setViewportSize({ width: 393, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
    await mockNutritionApi(page);
    let completed = false;
    const copied = {
      ...yogurtEntry,
      id: 110,
      meal_type: 'snacks',
      created_at: '2026-08-19T10:00:00',
      updated_at: '2026-08-19T10:00:00',
    };
    await page.route('**/api/v1/nutrition/diary?*', (route) =>
      route.fulfill({
        json: {
          diary_date: '2026-08-19',
          timezone: 'Europe/Moscow',
          meals: ['breakfast', 'lunch', 'dinner', 'snacks'].map((meal_type, index) => ({
            meal_type,
            entries:
              meal_type === 'snacks'
                ? completed
                  ? [copied]
                  : []
                : [{ ...yogurtEntry, id: 111 + index, meal_type }],
            totals: meal_type === 'snacks' && !completed ? zeroNutrition : yogurtEntry.nutrition,
          })),
          totals: yogurtEntry.nutrition,
          targets: null,
          remaining: null,
          status: 'incomplete',
          status_is_explicit: false,
          repeat_candidate: completed
            ? null
            : { source_date: '2026-08-18', source_meal_type: 'snacks', entry_count: 1 },
        },
      }),
    );
    await page.route('**/api/v1/nutrition/diary/copy/meal/preview', (route) =>
      route.fulfill({ json: { preview_token: 'preview-token-1234567890' } }),
    );
    await page.route('**/api/v1/nutrition/diary/copy/meal', async (route) => {
      completed = true;
      await route.fulfill({ status: 201, json: { entries: [copied], replayed: false } });
    });
    await page.goto('/app?section=nutrition');
    await page.getByTestId('nutrition-repeat-default').click();
    await expect(page.getByRole('button', { name: 'Отменить повтор перекусов' })).toBeVisible();
    await expect(page.getByTestId('nutrition-repeat-default')).toHaveCount(0);
    await capture1429(page, `${testInfo.project.name}-${theme}-393-last.png`);
  });

  test(`#1429 hydration stays usable when the food diary fails ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
    await page.setViewportSize({ width: 320, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
    await mockNutritionApi(page);
    await page.route('**/api/v1/nutrition/diary?*', (route) =>
      route.fulfill({ status: 503, json: { detail: 'Дневник временно недоступен' } }),
    );
    await page.goto('/app?section=nutrition');
    const hydration = page.getByRole('region', { name: 'Гидратация' });
    const preset = hydration.getByRole('button', { name: /Стакан.*250 мл/ });
    await expect(preset).toBeVisible();
    await capture1429(page, `${testInfo.project.name}-${theme}-320-diary-error.png`);
    await preset.click();
    await expect(hydration.getByText('Добавлено 250 мл')).toBeVisible();
  });
}

test('#1429 PWA standalone keeps the global water action reachable', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
  await page.setViewportSize({ width: 393, height: 844 });
  await page.addInitScript(() => {
    const match = window.matchMedia.bind(window);
    window.matchMedia = (query) => {
      const result = match(query);
      if (query === '(display-mode: standalone)')
        Object.defineProperty(result, 'matches', { value: true });
      return result;
    };
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true });
  });
  await mockNutritionApi(page);
  await page.goto('/app?section=today');
  expect(await page.evaluate(() => matchMedia('(display-mode: standalone)').matches)).toBe(true);
  await page.getByRole('button', { name: 'Быстро добавить', exact: true }).click();
  await page.getByRole('link', { name: 'Вода', exact: true }).click();
  const preset = page
    .getByRole('region', { name: 'Гидратация' })
    .getByRole('button', { name: /Стакан.*250 мл/ });
  await expect(preset).toBeInViewport({ ratio: 1 });
  await expect(preset).toBeFocused();
  await expect(page).not.toHaveURL(/hydration=quick/);
  const dock = page.locator('#appBottomNav');
  const presetBox = await preset.boundingBox();
  const dockBox = await dock.boundingBox();
  if (dockBox) expect(presetBox!.y + presetBox!.height).toBeLessThan(dockBox.y);
});

test('#1429 water add edit delete and selected dates stay in sync', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
  await page.setViewportSize({ width: 360, height: 844 });
  await mockNutritionApi(page, 'data', 'female', undefined, true, undefined, true);
  await page.goto('/app?section=nutrition');
  const hydration = page.getByRole('region', { name: 'Гидратация' });
  await expect(hydration.getByText('850 из 2200 мл')).toBeVisible();
  const row = hydration.locator('.hydration-entry').filter({ hasText: '350 мл' });
  await row.getByRole('button', { name: /^Изменить запись:/ }).click();
  const editor = hydration.locator('.hydration-entry__editor');
  await editor.getByLabel('Объём, мл').fill('450');
  await editor.getByRole('button', { name: 'Сохранить' }).click();
  await expect(hydration.getByText('950 из 2200 мл')).toBeVisible();
  const updated = hydration.locator('.hydration-entry').filter({ hasText: '450 мл' });
  await updated.getByRole('button', { name: /^Удалить запись:/ }).click();
  await page
    .getByRole('dialog', { name: 'Удалить напиток?' })
    .getByRole('button', { name: 'Удалить' })
    .click();
  await expect(hydration.getByText('500 из 2200 мл')).toBeVisible();
  await hydration.getByRole('button', { name: /Стакан.*250 мл/ }).click();
  await expect(hydration.getByText('750 из 2200 мл')).toBeVisible();
  await expect(hydration.getByText('Добавлено 250 мл')).toBeVisible();
  await page.getByRole('button', { name: /18 августа/i }).click();
  await expect(hydration.getByText('0 из 2200 мл')).toBeVisible();
  await expect(hydration.getByText('Добавлено 250 мл')).toHaveCount(0);
  await expect(hydration.getByRole('button', { name: 'Отменить', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: /19 августа/i }).click();
  await expect(hydration.getByText('750 из 2200 мл')).toBeVisible();
  await hydration.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect(hydration.getByText('500 из 2200 мл')).toBeVisible();
});

test('water undo cannot remove an entry moved in another tab', async ({ page, context }) => {
  const entries: HydrationEntry[] = [];
  const otherTab = await context.newPage();
  for (const tab of [page, otherTab]) {
    await tab.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
    await mockNutritionApi(tab, 'empty', 'female', undefined, true, undefined, true, entries);
  }
  await page.goto('/app?section=nutrition');
  const water = page.getByRole('region', { name: 'Гидратация' });
  await water.getByRole('button', { name: /Стакан.*250 мл/ }).click();
  await expect(water.getByText('Добавлено 250 мл')).toBeVisible();

  await otherTab.goto('/app?section=nutrition');
  const otherWater = otherTab.getByRole('region', { name: 'Гидратация' });
  const row = otherWater.locator('.hydration-entry').filter({ hasText: '250 мл' });
  await row.getByRole('button', { name: /^Изменить/ }).click();
  const editor = otherWater.locator('.hydration-entry__editor');
  await editor.getByLabel('Дата и время').fill('2026-08-18T10:00');
  await editor.getByRole('button', { name: 'Сохранить' }).click();
  await expect(row).toHaveCount(0);

  await water.getByRole('button', { name: 'Отменить', exact: true }).click();
  await expect(page.getByText('Запись изменилась.')).toBeVisible();
  await expect(water.getByRole('button', { name: 'Отменить', exact: true })).toHaveCount(0);
  expect(entries).toHaveLength(1);
  expect(entries[0]).toMatchObject({ diary_date: '2026-08-18', volume_ml: 250 });
  const targets = otherTab.waitForResponse((response) =>
    response.url().includes('/nutrition/targets/for-date?target_date=2026-08-18'),
  );
  const suggestions = otherTab.waitForResponse((response) =>
    response.url().includes('/nutrition/diary/suggestions?diary_date=2026-08-18'),
  );
  await otherTab.getByRole('button', { name: /18 августа/i }).click();
  await Promise.all([targets, suggestions]);
  await expect(otherWater.locator('.hydration-entry').filter({ hasText: '250 мл' })).toBeVisible();
  await otherTab.waitForLoadState('networkidle');
});

test('#1429 primary actions remain reachable with 200% text scaling', async ({
  page,
}, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
  await page.setViewportSize({ width: 320, height: 844 });
  await mockNutritionApi(page, 'data', 'female', undefined, true, {
    source_date: '2026-08-18',
    source_meal_type: 'lunch',
    entry_count: 1,
  });
  await page.goto('/app?section=nutrition');
  await page.setViewportSize({ width: 390, height: 844 });
  const primaryActionLabel = page.getByTestId('nutrition-add-product').locator('span');
  await expect(primaryActionLabel).toBeVisible();
  expect(
    await primaryActionLabel.evaluate((element) => element.getBoundingClientRect().height),
  ).toBeLessThan(28);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  const repeat = page.getByTestId('nutrition-repeat-default');
  const addFood = page.getByTestId('nutrition-add-product');
  const water = page
    .getByRole('region', { name: 'Гидратация' })
    .getByRole('button', { name: /Стакан.*250 мл/ });
  await expect(repeat).toBeVisible();
  await expect(addFood).toBeVisible();
  await expect(water).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(321);
  for (const button of [repeat, addFood, water]) {
    const size = await button.evaluate((element) => ({
      width: element.clientWidth,
      content: element.scrollWidth,
    }));
    expect(size.content, (await button.textContent()) ?? '').toBeLessThanOrEqual(size.width + 1);
  }
  await capture1429(page, `${testInfo.project.name}-light-320-text-200.png`, false);
});

for (const theme of ['light', 'dark'] as const) {
  test(`#1429 water remains available while the diary loads ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-08-19T13:00:00+03:00'));
    await page.setViewportSize({ width: 393, height: 844 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((mode) => localStorage.setItem('app-theme', mode), theme);
    await mockNutritionApi(page);
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/api/v1/nutrition/diary?*', async (route) => {
      await pending;
      await route.fulfill({ status: 503, json: { detail: 'Дневник временно недоступен' } });
    });
    try {
      await page.goto('/app?section=nutrition');
      await expect(page.getByText('Загружаем дневник…')).toBeVisible();
      await expect(
        page
          .getByRole('region', { name: 'Гидратация' })
          .getByRole('button', { name: /Стакан.*250 мл/ }),
      ).toBeVisible();
      await capture1429(page, `${testInfo.project.name}-${theme}-393-diary-loading.png`);
    } finally {
      release();
    }
  });
}
