import { expect, test, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { installPlatformApi } from './fixtures/platform-api';
import { expectNoHorizontalOverflow } from './fixtures/mobile-tma';

const FIXED_DATE = '2026-09-06';
const CAPTURE_EVIDENCE = process.env.YFC_CAPTURE_TASK_294_EVIDENCE === '1';
const EVIDENCE_DIR = resolve(
  process.cwd(),
  '..',
  '..',
  '..',
  'tasks',
  '294',
  'evidence',
  'screenshots',
);

async function enableAiCoach(page: Page): Promise<void> {
  await page.route('**/api/v1/ai-coach/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname.endsWith('/status')) {
      await route.fulfill({
        json: { ui_enabled: true, generic_available: true, personal_available: true },
      });
      return;
    }
    if (url.pathname.endsWith('/quota')) {
      await route.fulfill({
        json: {
          limit: 20,
          used: 2,
          remaining: 18,
          reset_at: '2026-09-07T12:00:00+03:00',
          retry_after_seconds: 86400,
          can_send: true,
        },
      });
      return;
    }
    if (url.pathname.endsWith('/conversations')) {
      await route.fulfill({ json: { items: [] } });
      return;
    }
    if (url.pathname.endsWith('/memory')) {
      await route.fulfill({
        json: {
          status: 'revoked',
          scope: 'ai_coach_memory_v1',
          consent_version: 'ai-coach-memory-v1',
          categories: [],
          category_labels: {},
          purpose: 'Отдельный контекст.',
          retention_notice: 'История и память разделены.',
          max_items: 20,
          consent_source: 'test',
          items: [],
          granted_at: null,
          paused_at: null,
          revoked_at: '2026-09-06T12:00:00Z',
        },
      });
      return;
    }
    await route.fallback();
  });
}

async function openApp(page: Page, section: string): Promise<void> {
  await page.goto(`/app?section=${section}`);
  await expect(page.locator('.app-shell')).toBeVisible();
}

test('Task 294 keeps domain content before contextual AI and removes Today AI CTA', async ({
  page,
}) => {
  await installPlatformApi(page, { browserSession: true, fixedDate: FIXED_DATE });
  await enableAiCoach(page);
  await page.setViewportSize({ width: 390, height: 844 });

  await openApp(page, 'today');
  await expect(page.getByTestId('ai-coach-contextual-entry-today')).toHaveCount(0);

  for (const surface of [
    { section: 'nutrition', testId: 'ai-coach-contextual-entry-nutrition' },
    { section: 'programs', testId: 'ai-coach-contextual-entry-program' },
    { section: 'progress', testId: 'ai-coach-contextual-entry-progress' },
  ]) {
    await openApp(page, surface.section);
    const entry = page.getByTestId(surface.testId);
    await expect(entry).toBeVisible();
    await expect(entry).toContainText('контекст экрана');
    await expect(entry).toContainText('перед отправкой');
    await expect(entry).not.toContainText('рядом');
    await expect(
      entry.evaluate((node) => node.parentElement?.lastElementChild === node),
    ).resolves.toBe(true);
    await expectNoHorizontalOverflow(page);
  }
});

test('Task 294 keeps mobile action and section surfaces bounded', async ({ page }) => {
  await installPlatformApi(page, {
    browserSession: true,
    fixedDate: FIXED_DATE,
    programHistory: 'many',
    measurementHistory: 'many',
  });
  await enableAiCoach(page);
  await page.setViewportSize({ width: 390, height: 844 });

  await openApp(page, 'nutrition');
  const addProduct = page.getByTestId('nutrition-add-product');
  await expect(addProduct).toBeVisible();
  const addProductGeometry = await addProduct.evaluate((button) => {
    const icon = button.querySelector('[data-icon="plus"]')?.getBoundingClientRect();
    const label = button.querySelector('span')?.getBoundingClientRect();
    const buttonBox = button.getBoundingClientRect();
    return {
      buttonCenter: buttonBox.left + buttonBox.width / 2,
      contentCenter: icon && label ? (icon.left + label.right) / 2 : Number.NaN,
    };
  });
  expect(
    Math.abs(addProductGeometry.buttonCenter - addProductGeometry.contentCenter),
  ).toBeLessThanOrEqual(2);
  await expect(page.locator('.nutrition-day-summary')).toHaveCSS('border-top-width', '1px');
  await expectNoHorizontalOverflow(page);

  await openApp(page, 'programs');
  const planAction = page.getByRole('link', { name: 'Управление программой', exact: true });
  await expect(planAction).toHaveCount(1);
  await expect(
    page.getByRole('link', { name: 'Открыть управление программой', exact: true }),
  ).toHaveCount(0);
  await expect(planAction).toBeVisible();
  const mobilePlanSummary = page.locator('.program-active__summary');
  const mobilePlanGeometry = await Promise.all([
    planAction.boundingBox(),
    mobilePlanSummary.boundingBox(),
  ]);
  expect(mobilePlanGeometry[0]).not.toBeNull();
  expect(mobilePlanGeometry[1]).not.toBeNull();
  expect(mobilePlanGeometry[0]!.x).toBeGreaterThanOrEqual(mobilePlanGeometry[1]!.x - 1);
  expect(mobilePlanGeometry[0]!.x + mobilePlanGeometry[0]!.width).toBeLessThanOrEqual(
    mobilePlanGeometry[1]!.x + mobilePlanGeometry[1]!.width + 1,
  );

  await page.setViewportSize({ width: 1280, height: 900 });
  await openApp(page, 'programs');
  const desktopPlanGeometry = await Promise.all([
    page.getByRole('link', { name: 'Управление программой', exact: true }).boundingBox(),
    page.locator('.demo-capability-fieldset').boundingBox(),
  ]);
  expect(desktopPlanGeometry[0]).not.toBeNull();
  expect(desktopPlanGeometry[1]).not.toBeNull();
  expect(desktopPlanGeometry[0]!.width).toBeLessThan(desktopPlanGeometry[1]!.width - 16);

  await openApp(page, 'today');
  const todayNutrition = page.locator('.today-nutrition');
  await expect(todayNutrition).toBeVisible();
  await expect(todayNutrition.locator('.today-nutrition__content > div')).toHaveCount(2);
  await expect(todayNutrition.locator('.today-nutrition__food-group')).toBeVisible();
  await expect(todayNutrition.locator('.today-nutrition__water')).toBeVisible();
  await expect(todayNutrition.locator('[data-icon="nav-nutrition"]')).toHaveAttribute(
    'width',
    '16',
  );
  await expect(todayNutrition.getByRole('link', { name: '+ Еда' })).toBeVisible();
  await expect(todayNutrition.getByRole('link', { name: '+ Вода' })).toBeVisible();
  const desktopFoodGroupColumns = await todayNutrition
    .locator('.today-nutrition__food-group')
    .evaluate((group) => getComputedStyle(group).gridTemplateColumns);
  expect(desktopFoodGroupColumns).not.toContain('auto');
  await expectNoHorizontalOverflow(page);
});

test('Task 294 keeps Progress desktop hierarchy and Profile disclosures readable on mobile', async ({
  page,
}) => {
  await installPlatformApi(page, {
    browserSession: true,
    fixedDate: FIXED_DATE,
    programHistory: 'many',
    measurementHistory: 'many',
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });

  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    for (const width of [1024, 1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await openApp(page, 'progress');
      const overview = page.locator('.progress-overview');
      const primaryGrid = overview.locator('.progress-overview__primary-grid');
      const rightStack = primaryGrid.locator('.progress-overview__right-stack');
      const trend = overview.locator('.progress-trend-panel');
      const metrics = overview.locator('.progress-overview__metrics');
      const metricCards = metrics.locator('.progress-overview__metric');
      const insights = overview.locator('.progress-overview__analysis-row');
      const insightCards = insights.locator('.progress-insights__column');
      const adherence = insights.locator('.progress-overview__adherence');
      const trendBox = await trend.boundingBox();
      const primaryGridBox = await primaryGrid.boundingBox();
      const rightStackBox = await rightStack.boundingBox();
      const metricsBox = await metrics.boundingBox();
      const metricCardBoxes = await Promise.all(
        (await metricCards.all()).map((card) => card.boundingBox()),
      );
      const insightRowBox = await insights.boundingBox();
      const insightCardBoxes = await Promise.all(
        (await insightCards.all()).map((card) => card.boundingBox()),
      );
      const adherenceBox = await adherence.boundingBox();
      expect(trendBox).not.toBeNull();
      expect(primaryGridBox).not.toBeNull();
      expect(rightStackBox).not.toBeNull();
      expect(metricsBox).not.toBeNull();
      expect(metricCardBoxes).toHaveLength(4);
      expect(metricCardBoxes.every((box) => box !== null)).toBe(true);
      expect(insightRowBox).not.toBeNull();
      expect(insightCardBoxes).toHaveLength(2);
      expect(insightCardBoxes.every((box) => box !== null)).toBe(true);
      expect(adherenceBox).not.toBeNull();
      await expect(insights.locator(':scope > *')).toHaveCount(3);
      expect(await insights.getByRole('heading', { name: 'Что идёт хорошо' })).toBeVisible();
      expect(await insights.getByRole('heading', { name: 'Что требует внимания' })).toBeVisible();
      await expect(adherence).toContainText('Выполнение плана');

      const primaryAlignment = await primaryGrid.evaluate((grid) => {
        const styles = getComputedStyle(grid);
        return { alignItems: styles.alignItems, gridTemplateAreas: styles.gridTemplateAreas };
      });
      const rightStackStyles = await rightStack.evaluate((stack) => {
        const styles = getComputedStyle(stack);
        return {
          alignContent: styles.alignContent,
          gridTemplateColumns: styles.gridTemplateColumns,
        };
      });
      const insightStyles = await insights.evaluate((grid) => {
        const styles = getComputedStyle(grid);
        return { alignItems: styles.alignItems, gridTemplateColumns: styles.gridTemplateColumns };
      });
      expect(primaryAlignment.alignItems).toBe('start');
      expect(rightStackStyles.alignContent).toBe('start');
      expect(insightStyles.alignItems).toBe('start');
      expect(insightStyles.gridTemplateColumns.split(' ')).toHaveLength(2);
      expect(insightRowBox!.x).toBeGreaterThanOrEqual(rightStackBox!.x - 1);
      expect(insightRowBox!.x + insightRowBox!.width).toBeLessThanOrEqual(
        rightStackBox!.x + rightStackBox!.width + 1,
      );
      expect(insightRowBox!.y).toBeGreaterThanOrEqual(metricsBox!.y + metricsBox!.height - 1);
      expect(
        metricCardBoxes.every(
          (box) =>
            box!.x >= metricsBox!.x - 1 &&
            box!.x + box!.width <= metricsBox!.x + metricsBox!.width + 1 &&
            box!.y >= metricsBox!.y - 1 &&
            box!.y + box!.height <= metricsBox!.y + metricsBox!.height + 1,
        ),
      ).toBe(true);

      const firstRow = metricCardBoxes.slice(0, 2);
      const secondRow = metricCardBoxes.slice(2);
      expect(Math.abs(firstRow[0]!.y - firstRow[1]!.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(secondRow[0]!.y - secondRow[1]!.y)).toBeLessThanOrEqual(1);
      expect(secondRow[0]!.y).toBeGreaterThan(firstRow[0]!.y);
      expect(Math.abs(firstRow[0]!.x - secondRow[0]!.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(firstRow[1]!.x - secondRow[1]!.x)).toBeLessThanOrEqual(1);
      expect(adherenceBox!.width).toBeGreaterThanOrEqual(insightRowBox!.width - 1);
      expect(adherenceBox!.y).toBeGreaterThanOrEqual(
        Math.max(...insightCardBoxes.map((box) => box!.y + box!.height)) - 1,
      );

      if (width >= 1101) {
        expect(Math.abs(trendBox!.y - metricsBox!.y)).toBeLessThanOrEqual(1);
        expect(trendBox!.x + trendBox!.width).toBeLessThanOrEqual(rightStackBox!.x + 1);
        expect(Math.abs(metricsBox!.x - rightStackBox!.x)).toBeLessThanOrEqual(1);
        expect(trendBox!.width).toBeGreaterThan(firstRow[0]!.width);
        expect(primaryAlignment.gridTemplateAreas).toContain('trend');
        expect(primaryAlignment.gridTemplateAreas).toContain('right');
      } else {
        expect(trendBox!.y + trendBox!.height).toBeLessThanOrEqual(rightStackBox!.y + 1);
        expect(Math.abs(rightStackBox!.x - primaryGridBox!.x)).toBeLessThanOrEqual(1);
      }

      expect(insightRowBox!.height).toBeGreaterThan(0);
      await expectNoHorizontalOverflow(page);
    }
  }

  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, 'progress');
  const mobileOverview = page.locator('.progress-overview');
  const mobilePrimaryGrid = mobileOverview.locator('.progress-overview__primary-grid');
  const mobileMetrics = mobileOverview.locator('.progress-overview__metrics');
  const mobileTrend = mobileOverview.locator('.progress-trend-panel');
  const mobileInsights = mobileOverview.locator('.progress-overview__analysis-row');
  const mobileMetricsBox = await mobileMetrics.boundingBox();
  const mobileTrendBox = await mobileTrend.boundingBox();
  const mobileInsightsBox = await mobileInsights.boundingBox();
  const mobilePrimaryStyles = await mobilePrimaryGrid.evaluate((grid) => ({
    columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
    areas: getComputedStyle(grid).gridTemplateAreas,
  }));
  expect(mobileMetricsBox).not.toBeNull();
  expect(mobileTrendBox).not.toBeNull();
  expect(mobileInsightsBox).not.toBeNull();
  expect(mobilePrimaryStyles.columns).toBe(1);
  expect(mobilePrimaryStyles.areas).toContain('metrics');
  expect(mobilePrimaryStyles.areas).toContain('trend');
  expect(mobilePrimaryStyles.areas).toContain('insights');
  expect(mobileMetricsBox!.y).toBeLessThan(mobileTrendBox!.y);
  expect(mobileTrendBox!.y + mobileTrendBox!.height).toBeLessThanOrEqual(mobileInsightsBox!.y + 1);
  await expectNoHorizontalOverflow(page);

  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    await openApp(page, 'profile');
    await expect(page.locator('.profile-settings-nav')).toHaveCount(0);
    const profileSections = page.locator('.profile-settings > details.card-disclosure');
    await expect(profileSections).toHaveCount(6);
    const summaryHeights = await profileSections
      .locator(':scope > summary')
      .evaluateAll((items) => items.map((item) => item.getBoundingClientRect().height));
    expect(summaryHeights.every((height) => height >= 44)).toBe(true);
    await expectNoHorizontalOverflow(page);
  }
});

test('Task 294 keeps Today secondary cards readable across desktop and mobile widths', async ({
  page,
}) => {
  await installPlatformApi(page, {
    browserSession: true,
    fixedDate: FIXED_DATE,
    programHistory: 'many',
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });

  for (const width of [1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await openApp(page, 'today');

    const training = page.locator('.today-dashboard__training');
    const calendar = page.locator('.today-dashboard .week-strip');
    const nutrition = page.locator('.today-nutrition');
    const progress = page.locator('.today-progress-grid');
    const nutritionBox = await nutrition.boundingBox();
    const progressBox = await progress.boundingBox();
    const trainingBox = await training.boundingBox();
    const calendarBox = await calendar.boundingBox();
    expect(nutritionBox).not.toBeNull();
    expect(progressBox).not.toBeNull();
    expect(trainingBox).not.toBeNull();
    expect(calendarBox).not.toBeNull();
    expect(nutritionBox!.width).toBeGreaterThanOrEqual(300);
    expect(progressBox!.width).toBeGreaterThanOrEqual(300);
    expect(Math.abs(nutritionBox!.x - progressBox!.x)).toBeLessThanOrEqual(1);
    expect(progressBox!.y).toBeGreaterThanOrEqual(nutritionBox!.y + nutritionBox!.height - 1);
    expect(Math.abs(calendarBox!.x - trainingBox!.x)).toBeLessThanOrEqual(1);
    expect(calendarBox!.width).toBeGreaterThanOrEqual(trainingBox!.width);
    expect(calendarBox!.y + calendarBox!.height).toBeLessThanOrEqual(trainingBox!.y + 1);

    const foodValuesBox = await nutrition.locator('.today-nutrition__values').boundingBox();
    const foodActionBox = await nutrition.getByRole('link', { name: '+ Еда' }).boundingBox();
    const waterTextBox = await nutrition.locator('.today-nutrition__water > span').boundingBox();
    const waterActionBox = await nutrition.getByRole('link', { name: '+ Вода' }).boundingBox();
    expect(foodValuesBox).not.toBeNull();
    expect(foodActionBox).not.toBeNull();
    expect(waterTextBox).not.toBeNull();
    expect(waterActionBox).not.toBeNull();
    expect(foodValuesBox!.x + foodValuesBox!.width).toBeLessThanOrEqual(foodActionBox!.x);
    expect(Math.abs(foodActionBox!.x - waterActionBox!.x)).toBeLessThanOrEqual(1);
    expect(foodActionBox!.width).toEqual(waterActionBox!.width);
    expect(foodActionBox!.height).toEqual(waterActionBox!.height);
    expect(
      Math.abs(
        waterTextBox!.y +
          waterTextBox!.height / 2 -
          (waterActionBox!.y + waterActionBox!.height / 2),
      ),
    ).toBeLessThanOrEqual(1);
    expect(waterTextBox!.x + waterTextBox!.width).toBeLessThanOrEqual(waterActionBox!.x);

    const progressCard = progress.locator('.today-summary-card--progress');
    const progressCopyBox = await progressCard.locator('.semantic-card__copy').boundingBox();
    const progressActionBox = await progressCard.locator('.semantic-card__action').boundingBox();
    expect(progressCopyBox).not.toBeNull();
    expect(progressActionBox).not.toBeNull();
    expect(progressCopyBox!.x + progressCopyBox!.width).toBeLessThanOrEqual(progressActionBox!.x);
    await expectNoHorizontalOverflow(page);
  }

  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await openApp(page, 'today');
    const nutritionBox = await page.locator('.today-nutrition').boundingBox();
    const progressBox = await page.locator('.today-progress-grid').boundingBox();
    expect(nutritionBox).not.toBeNull();
    expect(progressBox).not.toBeNull();
    expect(Math.abs(nutritionBox!.x - progressBox!.x)).toBeLessThanOrEqual(1);
    expect(progressBox!.y).toBeGreaterThanOrEqual(nutritionBox!.y + nutritionBox!.height - 1);
    await expectNoHorizontalOverflow(page);
  }
});

test('Today compact cards keep text and actions separate with enlarged text', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-09-06T12:00:00+03:00'));
  await installPlatformApi(page, {
    browserSession: true,
    fixedDate: FIXED_DATE,
    cardioState: 'completed',
    progressState: 'sparse',
    programHistory: 'many',
  });
  let saved = false;
  await page.route(/\/api\/v1\/check-ins\/daily(?:\?.*)?$/, async (route) => {
    await route.fulfill({
      json: {
        local_date: FIXED_DATE,
        today: FIXED_DATE,
        timezone: 'Europe/Moscow',
        record: saved
          ? {
              id: 82,
              user_id: 7,
              local_date: FIXED_DATE,
              timezone_at_entry: 'Europe/Moscow',
              sleep_quality: 4,
              sleep_duration_minutes: 420,
              mood: 5,
              note: null,
              source: 'manual',
              created_at: `${FIXED_DATE}T08:00:00`,
              updated_at: `${FIXED_DATE}T08:00:00`,
            }
          : null,
      },
    });
  });

  for (const theme of ['light', 'dark'] as const) {
    for (saved of [false, true]) {
      await page.goto(`/app?section=today&wellbeing_date=${FIXED_DATE}`);
      await page.evaluate((value) => localStorage.setItem('app-theme', value), theme);
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme);
      const progressCard = page.locator('.today-summary-card--progress');
      const cards = [
        progressCard,
        page.locator('.today-summary-card--activity'),
        page.locator(saved ? '.daily-wellbeing-card--saved' : '.daily-wellbeing-card--empty'),
      ];
      await expect(progressCard.getByRole('link', { name: 'Открыть прогресс' })).toBeVisible();
      await expect(progressCard.getByRole('button', { name: '+ Вес', exact: true })).toBeVisible();
      for (const card of cards) {
        await expect(card).toBeVisible();
        await expect(
          card.locator('.semantic-card__action > :is(a, button):not(.today-progress-link)'),
        ).toBeVisible();
      }
      for (const width of [196, 320, 360, 390, 393, 430]) {
        await page.setViewportSize({ width, height: 844 });
        await page.evaluate(() => {
          document.documentElement.style.fontSize = '32px';
        });
        for (const card of cards) {
          const geometry = await card.evaluate((element) => {
            const copy = element.querySelector('.semantic-card__copy')!;
            const action = element.querySelector(
              '.semantic-card__action > :is(a, button):not(.today-progress-link)',
            )!;
            const actionBox = action.getBoundingClientRect();
            const cardBox = element.getBoundingClientRect();
            const actionText = document.createRange();
            actionText.selectNodeContents(action);
            const actionLines = [...actionText.getClientRects()].filter(
              (line) => line.width > 0 && line.height > 0,
            );
            const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
            const lines: DOMRect[] = [];
            while (walker.nextNode()) {
              const node = walker.currentNode;
              if (!node.textContent?.trim()) continue;
              const range = document.createRange();
              range.selectNodeContents(node);
              lines.push(...range.getClientRects());
            }
            return {
              lines: lines.length,
              overlaps: lines.some(
                (line) =>
                  line.left < actionBox.right &&
                  line.right > actionBox.left &&
                  line.top < actionBox.bottom &&
                  line.bottom > actionBox.top,
              ),
              clipped: lines.some(
                (line) => line.left < cardBox.left - 1 || line.right > cardBox.right + 1,
              ),
              actionClipped:
                actionBox.left < cardBox.left - 1 || actionBox.right > cardBox.right + 1,
              actionTextClipped: actionLines.some(
                (line) => line.left < cardBox.left - 1 || line.right > cardBox.right + 1,
              ),
              actionHeight: actionBox.height,
              actionWidth: actionBox.width,
            };
          });
          expect(geometry.lines, `${theme} ${width}px: text is present`).toBeGreaterThan(0);
          expect(geometry.overlaps, `${theme} ${width}px: text overlaps action`).toBe(false);
          expect(geometry.clipped, `${theme} ${width}px: text is clipped`).toBe(false);
          expect(geometry.actionClipped, `${theme} ${width}px: action is clipped`).toBe(false);
          expect(geometry.actionTextClipped, `${theme} ${width}px: action text is clipped`).toBe(
            false,
          );
          expect(geometry.actionHeight).toBeGreaterThanOrEqual(44);
          expect(geometry.actionWidth).toBeGreaterThanOrEqual(44);
        }
      }
    }
  }
});

test('Task 294 keeps light-theme lime actions readable with dark ink', async ({ page }) => {
  await installPlatformApi(page, {
    browserSession: true,
    fixedDate: FIXED_DATE,
    programHistory: 'many',
  });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 390, height: 844 });

  const assertLimeInk = async (locator: import('@playwright/test').Locator) => {
    await expect(locator).toBeVisible();
    await expect(locator).toHaveCSS('color', 'rgb(9, 11, 11)');
  };

  await openApp(page, 'programs');
  await assertLimeInk(page.getByRole('link', { name: 'Управление программой', exact: true }));
  await openApp(page, 'nutrition');
  await assertLimeInk(page.getByTestId('nutrition-add-product'));
  await openApp(page, 'today');
  await assertLimeInk(page.getByRole('button', { name: 'Начать тренировку', exact: true }));
});

test('Task 294 keeps period tabs balanced and custom period truthful when opened', async ({
  page,
}) => {
  await installPlatformApi(page, { browserSession: true, fixedDate: FIXED_DATE });
  await enableAiCoach(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await openApp(page, 'progress');

  const tabContainer = page.locator('.progress-period-controls__tabs');
  const tabs = tabContainer.getByRole('tab');
  await expect(tabs).toHaveCount(4);
  const containerBox = await tabContainer.boundingBox();
  const tabBoxes = await Promise.all((await tabs.all()).map((tab) => tab.boundingBox()));
  expect(containerBox).not.toBeNull();
  expect(tabBoxes[0]).not.toBeNull();
  expect(tabBoxes.at(-1)).not.toBeNull();
  expect(tabBoxes[0]!.x).toBeGreaterThanOrEqual(containerBox!.x);
  expect(tabBoxes.at(-1)!.x + tabBoxes.at(-1)!.width).toBeLessThanOrEqual(
    containerBox!.x + containerBox!.width,
  );
  expect(tabBoxes.at(-1)!.x + tabBoxes.at(-1)!.width - tabBoxes[0]!.x).toBeGreaterThan(0);

  await tabContainer.getByRole('tab', { name: 'Свой период', exact: true }).click();
  await expect(tabContainer.getByRole('tab', { name: 'Свой период', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('.progress-period-controls__custom')).toBeVisible();
  await expect(tabContainer.locator('[role="tab"][aria-selected="true"]')).toHaveCount(1);
  await expectNoHorizontalOverflow(page);
});

test('Task 294 keeps Profile disclosures and approved Progress navigation accessible on mobile', async ({
  page,
}) => {
  await installPlatformApi(page, { browserSession: true, fixedDate: FIXED_DATE });
  await page.setViewportSize({ width: 390, height: 844 });

  await openApp(page, 'profile');
  await expect(page.locator('.profile-settings-nav')).toHaveCount(0);
  const profileSections = page.locator('.profile-settings > details.card-disclosure');
  await expect(profileSections).toHaveCount(6);
  const profileSummary = profileSections.first().locator(':scope > summary');
  await profileSummary.focus();
  await expect(profileSummary).toBeFocused();
  await profileSummary.press('Enter');
  await expect(profileSections.first()).toHaveAttribute('open', '');

  await openApp(page, 'progress');
  const progressNavigation = page.locator('.progress-category-nav.section-navigation');
  await expect(progressNavigation).toBeVisible();
  const progressTabs = progressNavigation.getByRole('tablist');
  const progressNavigationMetrics = await progressTabs.evaluate((tabs) => ({
    display: getComputedStyle(tabs).display,
    overflow: getComputedStyle(tabs).overflowX,
    itemHeights: Array.from(tabs.querySelectorAll('[role="tab"]')).map((item) =>
      Math.round(item.getBoundingClientRect().height),
    ),
  }));
  expect(progressNavigationMetrics.display).toBe('flex');
  expect(progressNavigationMetrics.overflow).toBe('auto');
  expect(Math.min(...progressNavigationMetrics.itemHeights)).toBeGreaterThanOrEqual(44);
  expect(Math.max(...progressNavigationMetrics.itemHeights)).toBeLessThanOrEqual(60);
  await expect(progressTabs.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true');
  await expectNoHorizontalOverflow(page);
});

test('Task 294 captures owner visual evidence', async ({ browser }) => {
  test.skip(!CAPTURE_EVIDENCE, 'Set YFC_CAPTURE_TASK_294_EVIDENCE=1 to capture owner evidence.');

  const surfaces = [
    { name: 'today', section: 'today', mobile: true, viewport: 'mobile-390' },
    { name: 'plan', section: 'programs', mobile: true, viewport: 'mobile-390' },
    { name: 'nutrition', section: 'nutrition', mobile: true, viewport: 'mobile-390' },
    { name: 'progress', section: 'progress', mobile: true, viewport: 'mobile-390' },
    { name: 'profile', section: 'profile', mobile: true, viewport: 'mobile-390' },
    { name: 'today', section: 'today', mobile: false, viewport: 'desktop-1280' },
    { name: 'today', section: 'today', mobile: false, viewport: 'desktop-1440' },
    { name: 'plan', section: 'programs', mobile: false, viewport: 'desktop-1280' },
    { name: 'nutrition', section: 'nutrition', mobile: false, viewport: 'desktop-1280' },
    { name: 'progress', section: 'progress', mobile: false, viewport: 'desktop-1024' },
    { name: 'progress', section: 'progress', mobile: false, viewport: 'desktop-1280' },
    { name: 'progress', section: 'progress', mobile: false, viewport: 'desktop-1440' },
    { name: 'profile', section: 'profile', mobile: false, viewport: 'desktop-1280' },
  ] as const;

  for (const theme of ['light', 'dark'] as const) {
    for (const surface of surfaces) {
      const context = await browser.newContext({
        colorScheme: theme,
        viewport:
          surface.viewport === 'desktop-1024'
            ? { width: 1024, height: 900 }
            : surface.viewport === 'desktop-1440'
              ? { width: 1440, height: 900 }
              : surface.mobile
                ? { width: 390, height: 844 }
                : { width: 1280, height: 900 },
        hasTouch: surface.mobile,
      });
      const page = await context.newPage();
      await installPlatformApi(page, {
        browserSession: true,
        fixedDate: FIXED_DATE,
        programHistory: 'many',
        measurementHistory: 'many',
      });
      await enableAiCoach(page);
      await openApp(page, surface.section);
      await expect(page.locator('h1').first()).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.screenshot({
        path: resolve(EVIDENCE_DIR, `task-294-${surface.name}-${surface.viewport}-${theme}.png`),
        fullPage: true,
      });
      await context.close();
    }
  }
});
