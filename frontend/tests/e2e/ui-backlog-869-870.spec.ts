import { expect, test, type Page } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';

const widths = [320, 360, 393, 430] as const;
const themes = ['dark', 'light'] as const;
const phase = process.env.YFC_REVIEW_PHASE === 'before' ? 'before' : 'after';

async function expectUniformNutritionExtras(page: Page) {
  const cards = page.locator('.nutrition-extras__body > :is(button, details)');
  await expect(cards).toHaveCount(4);
  await page.evaluate(() => document.fonts.ready);
  const rows = await cards.evaluateAll((elements) => {
    const typography = (element: Element) => {
      const { fontFamily, fontSize, fontWeight, lineHeight, color } = getComputedStyle(element);
      return { fontFamily, fontSize, fontWeight, lineHeight, color };
    };
    return elements.map((card) => {
      const rect = card.getBoundingClientRect();
      const frame = getComputedStyle(card);
      const control = card.querySelector(':scope > summary') ?? card;
      const title = control.querySelector('strong')!;
      const note = control.querySelector('small')!;
      const arrow = control.querySelector('svg')!.getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        appearance: {
          width: rect.width,
          borderWidths: [
            frame.borderTopWidth,
            frame.borderRightWidth,
            frame.borderBottomWidth,
            frame.borderLeftWidth,
          ],
          borderColors: [
            frame.borderTopColor,
            frame.borderRightColor,
            frame.borderBottomColor,
            frame.borderLeftColor,
          ],
          radius: frame.borderRadius,
          background: frame.backgroundColor,
          title: typography(title),
          note: typography(note),
          padding: getComputedStyle(control).padding,
          textInset: title.getBoundingClientRect().left - rect.left,
          arrowSize: [arrow.width, arrow.height],
          arrowInset: rect.right - arrow.right,
        },
      };
    });
  });
  const reference = rows[0]!.appearance;
  expect(reference.background).not.toBe('rgba(0, 0, 0, 0)');
  expect(reference.borderWidths).toEqual(['1px', '1px', '1px', '1px']);
  expect(reference.radius).not.toBe('0px');
  for (const [index, row] of rows.entries()) {
    expect(row.appearance).toEqual(reference);
    expect(row.bottom - row.top).toBeGreaterThanOrEqual(44);
    if (index > 0) expect(row.top - rows[index - 1]!.bottom).toBeCloseTo(12, 0);
  }
}

for (const theme of themes) {
  for (const width of widths) {
    test(`#869 nutrition keeps hydration and secondary planner accessible - ${theme} ${width}`, async ({
      page,
    }, testInfo) => {
      await page.clock.setFixedTime(new Date('2026-10-10T12:00:00+03:00'));
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
      await installPlatformApi(page, { browserSession: true, fixedDate: '2026-10-10' });
      await page.goto('/app?section=nutrition&date=2026-10-10');

      const hydration = page.getByRole('region', { name: 'Гидратация' });
      const presets = hydration.locator('.hydration-presets button');
      await expect(presets).toHaveCount(3);
      await expect(presets.nth(1)).toContainText('350 мл');
      await expect(page.getByText('План питания', { exact: true })).toBeVisible();
      await expect(page.getByText('Список покупок', { exact: true })).toBeVisible();
      const planningDetails = page.locator(
        '.nutrition-extras__body > .meal-planner, .nutrition-extras__body > .grocery-list',
      );
      await expect(planningDetails).toHaveCount(2);
      if (phase === 'after') await expectUniformNutritionExtras(page);
      for (const detail of await planningDetails.all()) {
        const summary = detail.locator(':scope > summary');
        const disclosure = summary.locator('svg[data-icon="disclosure-closed"]');
        await expect(disclosure).toHaveCount(1);
        await expect(disclosure).toBeVisible();
        const closedTransform =
          phase === 'after'
            ? await disclosure.evaluate((element) => getComputedStyle(element).transform)
            : null;
        if (phase === 'after') await expect(summary).toHaveAttribute('aria-expanded', 'false');
        await summary.press('Enter');
        await expect(detail).toHaveAttribute('open', '');
        if (phase === 'after') await expect(summary).toHaveAttribute('aria-expanded', 'true');
        if (phase === 'after') {
          await expect(summary).toBeFocused();
          await expect(summary).toHaveCSS('outline-offset', '-3px');
          await expect
            .poll(() => disclosure.evaluate((element) => getComputedStyle(element).transform))
            .not.toBe(closedTransform);
        }
        await summary.press('Space');
        await expect(detail).not.toHaveAttribute('open', '');
        if (phase === 'after') await expect(summary).toHaveAttribute('aria-expanded', 'false');
      }
      const settingsButton = page.getByRole('button', { name: 'Настройки КБЖУ' });
      await expect(settingsButton).toBeVisible();
      expect((await settingsButton.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await settingsButton.click();
      await expect(page.getByRole('heading', { name: 'Цели по дням' })).toBeVisible();
      await page.getByRole('button', { name: 'К дневнику' }).click();
      await hydration.scrollIntoViewIfNeeded();
      await hydration.screenshot({
        path: testInfo.outputPath(`${phase}-869-hydration-${theme}-${width}.png`),
      });
      const planning = page.locator(
        '.nutrition-extras__body > .meal-planner, .nutrition-extras__body > .grocery-list',
      );
      await expect(planning).toHaveCount(2);
      await planning.first().scrollIntoViewIfNeeded();
      await page.screenshot({
        path: testInfo.outputPath(`${phase}-869-planning-${theme}-${width}.png`),
      });

      const dimensions = await presets.evaluateAll((buttons) =>
        buttons.map((button) => {
          const text = button.querySelector('span');
          const volume = button.querySelector('strong');
          const parent = button.getBoundingClientRect();
          return {
            height: parent.height,
            labelFits: text ? text.scrollWidth <= text.clientWidth + 1 : false,
            volumeFits: volume ? volume.scrollWidth <= volume.clientWidth + 1 : false,
          };
        }),
      );
      expect(dimensions.every((it) => it.height >= 44 && it.volumeFits)).toBe(true);
      if (phase === 'after') {
        expect(
          await presets
            .first()
            .locator('strong')
            .evaluate((node) => getComputedStyle(node).whiteSpace),
        ).toBe('nowrap');
        await page.route('**/api/v1/nutrition/hydration/entries/v2', async (route) => {
          if (route.request().method() !== 'POST') return route.fallback();
          await route.fulfill({
            status: 201,
            json: {
              id: 901,
              volume_ml: 350,
              beverage_type: 'water',
              occurred_at: '2026-10-10T09:00:00Z',
              diary_date: '2026-10-10',
              timezone: 'Europe/Moscow',
              source: 'quick_preset',
              created_at: '2026-10-10T09:00:00Z',
              updated_at: '2026-10-10T09:00:00Z',
            },
          });
        });
        let writes = 0;
        page.on('request', (request) => {
          if (request.method() === 'POST' && request.url().includes('/nutrition/hydration/entries'))
            writes += 1;
        });
        await presets.nth(1).evaluate((button) => {
          (button as HTMLButtonElement).click();
          (button as HTMLButtonElement).click();
        });
        await expect(hydration.getByText('Добавлено 350 мл')).toBeVisible();
        expect(writes).toBe(1);
      }
    });

    test(`#870 profile keeps goals, anchor navigation and preferences usable - ${theme} ${width}`, async ({
      page,
    }, testInfo) => {
      await page.clock.setFixedTime(new Date('2026-10-10T12:00:00+03:00'));
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
      await installPlatformApi(page, { browserSession: true, fixedDate: '2026-10-10' });
      await page.route('**/api/v1/programs/exercises', (route) =>
        route.fulfill({
          json: Array.from({ length: 40 }, (_, index) => ({
            id: 1000 + index,
            title: `Упражнение для проверки длинного списка ${index + 1}`,
            created_by_user_id: null,
            is_custom: false,
            equipment: 'Тренажёр',
          })),
        }),
      );
      await page.goto('/app?section=profile');
      const nav = page.getByRole('navigation', { name: 'Разделы профиля' });
      if (phase === 'before') {
        await expect(nav).toBeVisible();
        await nav.screenshot({
          path: testInfo.outputPath(`${phase}-870-nav-${theme}-${width}.png`),
        });
        const links = nav.locator('a[href^="#"]');
        expect(await links.count()).toBeGreaterThanOrEqual(5);
        for (const href of await links.evaluateAll((elements) =>
          elements.map((element) => element.getAttribute('href')),
        )) {
          expect(href).toBeTruthy();
          expect(await page.locator(href!).count()).toBe(1);
        }
      } else {
        await expect(nav).toHaveCount(0);
        for (const target of [
          '#profile-personal',
          '#profile-fitness',
          '#profile-trainer',
          '#profile-notifications',
          '#profile-security',
        ]) {
          await expect(page.locator(target)).toHaveCount(1);
        }
      }
      await page.locator('.profile-primary-card > summary').click();
      const goal = page.locator('#profile-goal');
      await expect(goal).toBeVisible();
      await goal.selectOption('recomposition');
      const hint = page.locator('#profile-goal-value');
      await expect(hint).toHaveText('Улучшить форму без фокуса на вес');
      if (phase === 'after') {
        const geometry = await hint.evaluate((node) => ({
          overflowY: getComputedStyle(node).overflowY,
          whiteSpace: getComputedStyle(node).whiteSpace,
          clipped: node.scrollHeight > node.clientHeight + 1,
        }));
        expect(geometry.clipped).toBe(false);
        expect(geometry.whiteSpace).toBe('normal');
      }
      await goal.scrollIntoViewIfNeeded();
      await page.locator('#profile-fitness').screenshot({
        path: testInfo.outputPath(`${phase}-870-goal-${theme}-${width}.png`),
      });
      await page.locator('.training-preferences-card > summary').click();
      const preferences = page.locator('.training-preferences-exercise-list');
      await page.getByText('Предпочитаемые упражнения', { exact: true }).click();
      await expect(preferences.first()).toBeVisible();
      await expect(preferences.first().locator('.training-preferences-choice')).toHaveCount(24);
      await preferences.first().screenshot({
        path: testInfo.outputPath(`${phase}-870-preferences-${theme}-${width}.png`),
      });
      const scrollRule = await preferences
        .first()
        .evaluate((element) => getComputedStyle(element).overflowY);
      if (width <= 430 && phase === 'after') expect(scrollRule).not.toBe('auto');
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      ).toBe(true);
    });
  }
}

for (const theme of themes) {
  test(`#1047 desktop keeps nutrition section cards intact - ${theme}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-10-10T12:00:00+03:00'));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
    await installPlatformApi(page, { browserSession: true, fixedDate: '2026-10-10' });
    await page.goto('/app?section=nutrition&date=2026-10-10');

    await expectUniformNutritionExtras(page);
    const header = page.locator('.app-desktop-header');
    const add = header.getByTestId('quick-add-trigger');
    await expect(add).toBeVisible();
    await page.evaluate(() =>
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }),
    );
    const layout = await header.evaluate((element) => {
      const bar = element.getBoundingClientRect();
      const bounds = document.querySelector('#appContent')!.getBoundingClientRect();
      const label = element
        .querySelector('.app-desktop-header__workspace')!
        .getBoundingClientRect();
      const action = element.querySelector('button')!.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        top: bar.top,
        left: bar.left - bounds.left,
        right: bounds.right - bar.right,
        insetStart: label.left - bar.left,
        insetEnd: bar.right - action.right,
        sides: [style.borderLeftWidth, style.borderRightWidth],
      };
    });
    expect(layout.top).toBe(0);
    expect(layout.left).toBeCloseTo(0, 0);
    expect(layout.right).toBeCloseTo(0, 0);
    expect(layout.insetStart).toBeGreaterThan(0);
    expect(layout.insetEnd).toBeCloseTo(layout.insetStart, 0);
    expect(layout.sides).toEqual(['1px', '1px']);
    await add.click();
    await expect(page.getByTestId('quick-add-sheet')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(add).toBeFocused();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
  });
}
