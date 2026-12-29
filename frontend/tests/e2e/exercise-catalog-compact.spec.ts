import { expect, test } from '@playwright/test';
import { expectNoHorizontalOverflow, MOBILE_CONTEXTS } from './fixtures/mobile-tma';
import { installPlatformApi } from './fixtures/platform-api';

test('#1202 catalog offers a typo result without changing exercise identity', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('app-theme', 'light'));
  await page.setViewportSize({ width: 393, height: 844 });
  await installPlatformApi(page, { browserSession: true });
  await page.route('**/api/v1/programs/exercises', (route) =>
    route.fulfill({
      json: [
        {
          id: 1,
          title: 'Жим гантелей лёжа',
          slug: 'dumbbell-press',
          primary_muscle: 'Грудь',
          equipment: 'Гантели',
          primary_muscle_ids: [],
          secondary_muscle_ids: [],
          equipment_ids: [],
          alternatives: [],
          difficulty_level: 'beginner',
          is_custom: false,
          is_personalized: false,
          has_guide: false,
        },
        {
          id: 2,
          title: 'Жим штанги лёжа',
          slug: 'barbell-press',
          primary_muscle: 'Грудь',
          equipment: 'Штанга',
          primary_muscle_ids: [],
          secondary_muscle_ids: [],
          equipment_ids: [],
          alternatives: [],
          difficulty_level: 'beginner',
          is_custom: false,
          is_personalized: false,
          has_guide: false,
        },
      ],
    }),
  );
  await page.goto('/app?section=catalog');
  const search = page.getByRole('searchbox', { name: 'Поиск' });
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'light');
  const accentText = await search.evaluate((el) => {
    const sample = document.createElement('span');
    sample.style.color = 'var(--v2-accent-text)';
    el.parentElement!.appendChild(sample);
    const color = getComputedStyle(sample).color;
    sample.remove();
    return color;
  });
  await expect(page.getByRole('button', { name: 'На грудь с гантелями' })).toHaveCSS(
    'color',
    accentText,
  );
  await search.fill('жим гантелй');
  await expect(page.getByRole('button', { name: 'Сбросить фильтры' })).toHaveCSS(
    'color',
    accentText,
  );
  await expect(page.locator('.exercise-catalog-item')).toHaveCount(1);
  await expect(page.locator('.exercise-catalog-item')).toContainText('Жим гантелей лёжа');
  await expectNoHorizontalOverflow(page);
  await search.fill('неттакогоупражнения');
  await expect(page.locator('.exercise-catalog-item')).toHaveCount(0);
});

test('client exercise rows stay compact-first across supported mobile widths', async ({ page }) => {
  await installPlatformApi(page, { browserSession: true, longExerciseName: true });
  await page.route('**/api/v1/programs/exercises', async (route) => {
    await route.fulfill({
      json: [
        {
          id: 1,
          title: 'Тяга верхнего блока с длинным названием для проверки переноса',
          slug: 'lat-pulldown',
          primary_muscle: 'Спина',
          equipment: 'Тросовый блок',
          primary_muscle_ids: ['back'],
          secondary_muscle_ids: ['biceps'],
          equipment_ids: ['cable'],
          alternatives: [],
          difficulty_level: 'beginner',
          is_custom: false,
          is_personalized: false,
          has_guide: true,
        },
        {
          id: 3,
          title: 'Гоблет-присед с гирей',
          slug: 'goblet-squat',
          primary_muscle: 'Квадрицепс',
          equipment: 'Гиря',
          primary_muscle_ids: ['quadriceps'],
          secondary_muscle_ids: ['glutes'],
          equipment_ids: ['kettlebell'],
          aliases: ['гоблет', 'goblet squat', 'kettlebell goblet squat'],
          alternatives: [],
          difficulty_level: 'beginner',
          is_custom: false,
          is_personalized: false,
          has_guide: true,
        },
        {
          id: 4,
          title: 'Гоблет-присед с гирей',
          slug: 'kettlebell-goblet-squat',
          canonical_slug: 'goblet-squat',
          primary_muscle: 'Ноги',
          equipment: 'Гиря',
          primary_muscle_ids: ['legs'],
          secondary_muscle_ids: ['glutes'],
          equipment_ids: ['kettlebell'],
          aliases: [],
          alternatives: [],
          difficulty_level: 'beginner',
          is_custom: false,
          is_personalized: false,
          has_guide: true,
        },
        {
          id: 2,
          title: 'Приседания со штангой',
          slug: 'barbell-squat',
          primary_muscle: 'Ноги',
          equipment: 'Штанга',
          primary_muscle_ids: ['legs'],
          secondary_muscle_ids: ['core'],
          equipment_ids: ['barbell'],
          alternatives: [],
          difficulty_level: 'intermediate',
          is_custom: false,
          is_personalized: false,
          has_guide: true,
        },
      ],
    });
  });

  for (const [name, viewport] of Object.entries(MOBILE_CONTEXTS)) {
    await page.setViewportSize(viewport);
    await page.goto('/app?section=catalog');
    await expect(page.getByRole('heading', { name: 'Упражнения', exact: true })).toBeVisible();

    const rows = page.locator('.exercise-catalog-item');
    await expect(rows.first()).toBeVisible();
    const rowHeights = await rows.evaluateAll((items) =>
      items.slice(0, 3).map((item) => item.getBoundingClientRect().height),
    );
    expect(rowHeights.length).toBeGreaterThan(0);
    expect(Math.max(...rowHeights)).toBeLessThanOrEqual(128);

    const primaryAction = rows.first().getByRole('button', { name: /Техника и детали|Подробнее/ });
    expect((await primaryAction.boundingBox())?.height).toBeGreaterThanOrEqual(44);

    const overhang = await primaryAction.evaluate(
      (button) => button.scrollWidth - button.clientWidth,
    );
    expect(overhang).toBeLessThanOrEqual(1);
    const search = page.getByRole('searchbox', { name: 'Поиск' });
    await search.fill('goblet squat');
    await expect(search).toBeFocused();
    await expect(page.locator('.exercise-catalog-item')).toHaveCount(1);
    await expect(page.locator('.exercise-catalog-item')).toContainText('Гоблет-присед с гирей');
    const resultBox = await rows.first().boundingBox();
    expect(resultBox).not.toBeNull();
    expect(resultBox!.y).toBeLessThan(viewport.height);
    await expectNoHorizontalOverflow(page);
    await page.screenshot({
      path: `../.artifacts/screenshots/task-120D/${test.info().project.name}-exercise-catalog-${name}-${viewport.width}.png`,
      fullPage: true,
    });

    const filterButton = page.getByRole('button', { name: 'Фильтры', exact: true });
    const resultButton = rows.first().getByRole('button', { name: /Техника и детали|Подробнее/ });
    const createToggle = page.locator('.exercise-create > summary');
    const clearSearch = page.getByRole('button', { name: 'Очистить поиск', exact: true });
    const reset = page.getByRole('button', { name: 'Сбросить фильтры' });
    await expect(page.locator('.exercise-catalog__filters')).toHaveCount(0);
    await search.press('Tab');
    await expect(clearSearch).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(filterButton).toBeFocused();
    await filterButton.press('Enter');
    const sheet = page.getByRole('dialog', { name: 'Фильтры упражнений' });
    const controls = sheet.getByRole('combobox');
    await expect(controls).toHaveCount(3);
    await expect(controls.first()).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(controls.nth(1)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(controls.nth(2)).toBeFocused();
    await controls.nth(2).selectOption({ index: 1 });
    await page.keyboard.press('Shift+Tab');
    await expect(controls.nth(1)).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(controls.first()).toBeFocused();
    await expectNoHorizontalOverflow(page);
    await page.keyboard.press('Escape');
    await expect(filterButton).toBeFocused();
    await filterButton.click();
    await expect(controls.nth(2)).toHaveValue('');
    await sheet.getByRole('button', { name: 'Показать результаты' }).click();
    await expect(filterButton).toBeFocused();
    for (const button of [reset, resultButton, createToggle]) {
      await page.keyboard.press('Tab');
      await expect(button).toBeFocused();
    }
    for (const button of [resultButton, reset, filterButton, clearSearch, search]) {
      await page.keyboard.press('Shift+Tab');
      await expect(button).toBeFocused();
    }
    await search.press('ArrowDown');
    await expect(resultButton).toBeFocused();
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/app?section=catalog');
  const desktopSearch = page.getByRole('searchbox', { name: 'Поиск' });
  await desktopSearch.fill('гоблет');
  await expect(page.locator('.exercise-catalog-item')).toHaveCount(1);
  await expect(page.locator('.exercise-catalog-item')).toContainText('Гоблет-присед с гирей');
  const [desktopResultBox, desktopFiltersBox] = await Promise.all([
    page.locator('.exercise-catalog-item').first().boundingBox(),
    page.locator('.exercise-catalog__filters').boundingBox(),
  ]);
  expect(desktopResultBox).not.toBeNull();
  expect(desktopFiltersBox).not.toBeNull();
  expect(desktopFiltersBox!.y).toBeLessThan(desktopResultBox!.y);
  const desktopStructure = await page.evaluate(() => {
    const filters = document.querySelector('.exercise-catalog__filters');
    const count = document.querySelector('.exercise-catalog__count');
    const list = document.querySelector('.exercise-catalog-list');
    if (!filters || !count || !list) {
      throw new Error('Desktop exercise catalog search structure is incomplete');
    }
    const follows = (before: Element, after: Element) =>
      Boolean(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING);
    return {
      filtersBeforeCount: follows(filters, count),
      countBeforeResults: follows(count, list),
      filtersOrder: getComputedStyle(filters).order,
      resultsOrder: getComputedStyle(list).order,
    };
  });
  expect(desktopStructure).toEqual({
    filtersBeforeCount: true,
    countBeforeResults: true,
    filtersOrder: '0',
    resultsOrder: '0',
  });
  const desktopFilter = page.locator('.exercise-catalog__filters select').first();
  const desktopClear = page.getByRole('button', { name: 'Очистить поиск', exact: true });
  await desktopSearch.press('Tab');
  await expect(desktopClear).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(desktopFilter).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(desktopClear).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(desktopSearch).toBeFocused();
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: `../.artifacts/screenshots/task-120D/${test.info().project.name}-exercise-catalog-desktop-1280.png`,
    fullPage: true,
  });
});
