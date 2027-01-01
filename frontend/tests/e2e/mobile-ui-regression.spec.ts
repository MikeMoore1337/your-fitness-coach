import { expect, test, type Page } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  expectDockWithinViewport,
  expectElementsWithinHorizontalViewport,
  expectNoHorizontalOverflow,
  expectNoOverlap,
  expectTouchTargets,
  installTelegramHarness,
  TelegramHarness,
} from './fixtures/mobile-tma';
import {
  installPlatformApi,
  type PlatformApiController,
  type PlatformApiOptions,
} from './fixtures/platform-api';
import { expectUiAuditClean } from './fixtures/ui-audit';
import { installIssue834ImportApi } from './fixtures/issue-834-import';

const FIXED_DATE = '2026-09-06';
const MOBILE_VIEWPORTS = [
  { width: 360, height: 800 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
] as const;

const screenshotOptions = {
  animations: 'disabled' as const,
  caret: 'hide' as const,
  scale: 'css' as const,
};

const longSurfaceScreenshotOptions = {
  ...screenshotOptions,
  // The dock is covered by dedicated visibility/geometry assertions below. Hiding fixed
  // chrome keeps its position from changing long profile and nutrition screenshots.
  stylePath: 'tests/e2e/fixtures/active-workout-screenshot.css',
};

type Surface = 'today' | 'nutrition' | 'progress' | 'profile';

async function preparePage(
  page: Page,
  theme: 'light' | 'dark',
  platform: 'browser' | 'telegram' = 'browser',
  options: PlatformApiOptions = {},
): Promise<{ api: PlatformApiController; tma: TelegramHarness | null }> {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date(`${FIXED_DATE}T12:00:00+03:00`));
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
  await page.addInitScript((selectedTheme) => {
    localStorage.setItem('app-theme', selectedTheme);
  }, theme);

  let tma: TelegramHarness | null = null;
  if (platform === 'telegram') {
    await installTelegramHarness(page, {
      colorScheme: theme,
      viewportHeight: 760,
      viewportStableHeight: 844,
      safeAreaInset: { top: 28, right: 2, bottom: 20, left: 2 },
      contentSafeAreaInset: { top: 44, right: 0, bottom: 16, left: 0 },
    });
    tma = new TelegramHarness(page);
  }

  const api = await installPlatformApi(page, {
    browserSession: platform === 'browser',
    fixedDate: FIXED_DATE,
    measurementHistory: 'many',
    ...options,
  });
  return { api, tma };
}

async function waitForSurface(page: Page, surface: Surface): Promise<void> {
  const headings: Record<Surface, string | RegExp> = {
    today: /^Сегодня ·/,
    nutrition: 'Питание',
    progress: 'Прогресс',
    profile: 'Профиль и настройки',
  };
  await expect(page.locator('.app-shell')).toBeVisible();
  await expect(
    page.getByRole('heading', {
      name: headings[surface],
      exact: typeof headings[surface] === 'string',
    }),
  ).toBeVisible();
  await expect(page.locator('[role="status"][aria-busy="true"]')).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images).map(async (image) => {
        if (!image.complete) {
          await new Promise<void>((resolve) => {
            image.addEventListener('load', () => resolve(), { once: true });
            image.addEventListener('error', () => resolve(), { once: true });
          });
        }
        if (image.complete && image.naturalWidth > 0) await image.decode();
      }),
    );
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    });
  });
  await expect
    .poll(() =>
      page.evaluate(() =>
        Array.from(document.images)
          .filter((image) => image.naturalWidth === 0 || image.naturalHeight === 0)
          .map((image) => image.currentSrc || image.src),
      ),
    )
    .toEqual([]);
}

async function assertMobileShellGeometry(page: Page): Promise<void> {
  await expectNoHorizontalOverflow(page);
  await expectDockWithinViewport(page);
  await expectElementsWithinHorizontalViewport(
    page,
    '#appBottomNav .app-bottom-nav__primary > a, #appBottomNav .app-bottom-nav__quick-add',
  );
  await expectTouchTargets(
    page.locator(
      '#appBottomNav .app-bottom-nav__primary > a, #appBottomNav .app-bottom-nav__quick-add',
    ),
  );
  await expectUiAuditClean(page, 'mobile shared shell', { checkTouchTargets: true });
}

test('@critical cardio datetime fits iPhone WebKit and Chromium', async ({ browser }, testInfo) => {
  test.setTimeout(120_000);
  const filledDate = '2026-10-26T14:00';

  for (const theme of ['light', 'dark'] as const) {
    for (const platform of ['browser', 'telegram'] as const) {
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        locale: 'ru-RU',
        timezoneId: 'Europe/Moscow',
      });
      try {
        const { tma } = await preparePage(page, theme, platform, { cardioState: 'empty' });
        await page.goto('/app?section=today&cardio=1');
        await waitForSurface(page, 'today');

        const card = page.locator('.cardio-log--quick');
        const date = card.getByLabel('Дата и время');
        await expect(date).toHaveAttribute('type', 'datetime-local');
        await date.fill(filledDate);

        for (const width of [320, 360, 390, 430]) {
          await page.setViewportSize({ width, height: 844 });
          if (tma) await tma.setViewport(844, 844);

          const geometry = await date.evaluate((input) => {
            const field = input.closest('.ui-field');
            const card = input.closest('.cardio-log');
            if (!field || !card) throw new Error('Cardio date card geometry is missing');
            const inputRect = input.getBoundingClientRect();
            const fieldRect = field.getBoundingClientRect();
            const cardRect = card.getBoundingClientRect();
            return {
              inputLeft: inputRect.left,
              inputRight: inputRect.right,
              fieldLeft: fieldRect.left,
              fieldRight: fieldRect.right,
              cardRight: cardRect.right,
              cardOverflow: card.scrollWidth - card.clientWidth,
              pageOverflow:
                document.documentElement.scrollWidth - document.documentElement.clientWidth,
            };
          });
          expect(geometry.inputLeft).toBeGreaterThanOrEqual(geometry.fieldLeft - 1);
          expect(geometry.inputRight).toBeLessThanOrEqual(geometry.fieldRight + 1);
          expect(geometry.inputRight).toBeLessThanOrEqual(geometry.cardRight + 1);
          expect(geometry.inputRight).toBeLessThanOrEqual(width + 1);
          expect(geometry.cardOverflow).toBeLessThanOrEqual(1);
          expect(geometry.pageOverflow).toBeLessThanOrEqual(1);
          await expect(date).toHaveValue(filledDate);

          if (width === 390) {
            await card.screenshot({
              path: testInfo.outputPath(`cardio-${platform}-${theme}-390.png`),
              ...screenshotOptions,
            });
          }
        }
      } finally {
        await page.close();
      }
    }
  }
});

for (const theme of ['light', 'dark'] as const) {
  test(`@critical #1350 cardio actions in ${theme}`, async ({ page }, info) => {
    await preparePage(page, theme, 'browser', { cardioState: 'many' });
    await page.goto('/app?section=today&cardio=1');
    await waitForSurface(page, 'today');

    const row = page
      .locator('.cardio-log--quick .cardio-session-row')
      .filter({ hasText: 'Эллиптический тренажёр' });
    await expect(row).toBeVisible();
    await row.getByText('Действия с записью', { exact: true }).click();
    const edit = row.getByRole('button', { name: 'Изменить' });
    const remove = row.getByRole('button', { name: 'Удалить' });

    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(edit).toBeVisible();
      await expect(remove).toBeVisible();
      const editBounds = await edit.boundingBox();
      const removeBounds = await remove.boundingBox();
      expect(editBounds).not.toBeNull();
      expect(removeBounds).not.toBeNull();
      expect(removeBounds!.y - (editBounds!.y + editBounds!.height)).toBeGreaterThanOrEqual(11);
      expect(editBounds!.height).toBeGreaterThanOrEqual(44);
      expect(removeBounds!.height).toBeGreaterThanOrEqual(44);
      await expectNoHorizontalOverflow(page);

      if (width === 390) {
        await row.screenshot({
          path: info.outputPath(`cardio-actions-${theme}-390.png`),
          ...screenshotOptions,
        });
      }
    }
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`@critical mobile core surfaces keep the ${theme} visual contract`, async ({ page }) => {
    // Four navigations and pixel comparisons can contend for WebKit screenshot rendering in CI.
    test.setTimeout(60_000);
    await preparePage(page, theme);
    await page.goto('/app?section=today');
    await waitForSurface(page, 'today');
    await assertMobileShellGeometry(page);

    const startWorkout = page.getByRole('button', { name: 'Начать тренировку' });
    await expect(startWorkout).toBeVisible();
    await expect(startWorkout).toBeInViewport();
    await expectNoOverlap(startWorkout, page.locator('#appBottomNav'));
    await expect(page).toHaveScreenshot(`today-390x844-${theme}.png`, {
      ...screenshotOptions,
      fullPage: true,
    });

    const surfaces: Array<{ name: Surface; locator: string }> = [
      { name: 'nutrition', locator: '.nutrition-diary' },
      { name: 'progress', locator: '.progress-experience' },
      { name: 'profile', locator: '.profile-settings' },
    ];
    for (const surface of surfaces) {
      await page.goto(`/app?section=${surface.name}`);
      await waitForSurface(page, surface.name);
      await assertMobileShellGeometry(page);
      if (surface.name === 'progress') {
        // Progress is intentionally long. Capture the canonical mobile viewport while the
        // geometry assertions above cover the full scrollable surface.
        await expect(page).toHaveScreenshot(`progress-390x844-${theme}.png`, screenshotOptions);
      } else {
        await expect(page.locator(surface.locator)).toHaveScreenshot(
          `${surface.name}-390x844-${theme}.png`,
          surface.name === 'profile' || surface.name === 'nutrition'
            ? { ...longSurfaceScreenshotOptions, timeout: 15_000 }
            : screenshotOptions,
        );
      }
    }
  });
}

test('@critical active workout keeps controls, keyboard and dock usable on mobile', async ({
  page,
}) => {
  await preparePage(page, 'dark', 'browser', { workoutStatus: 'in_progress' });
  await page.goto('/app?section=today');
  await waitForSurface(page, 'today');
  const continueWorkout = page.getByRole('button', { name: 'Продолжить тренировку' });
  await expect(continueWorkout).toBeVisible();
  await continueWorkout.click();
  await page.locator('.workout-mark').click();
  const summary = page.getByRole('region', { name: 'Что делать сейчас?' });
  const toggle = summary.getByRole('button', { name: 'Что делать сейчас?' });
  const assertSharedSummaryFrame = async () => {
    const styles = await summary.evaluate((element) => {
      const summaryStyle = getComputedStyle(element);
      return {
        width: summaryStyle.borderTopWidth,
        style: summaryStyle.borderTopStyle,
        radius: summaryStyle.borderTopLeftRadius,
      };
    });
    expect(styles.width).toBe('1px');
    expect(styles.style).toBe('solid');
    expect(styles.radius).not.toBe('0px');
  };
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await assertSharedSummaryFrame();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await assertSharedSummaryFrame();
  await expect(summary.locator('.active-session-summary__details')).toHaveCSS(
    'border-top-width',
    '0px',
  );

  await expect(page.locator('.active-workout')).toBeVisible();
  await expect(
    page.locator('.exercise-execution-note > summary').getByText('Подходящих заметок пока нет'),
  ).toBeVisible();
  await expect(page.locator('.workout-mark')).toHaveAttribute('aria-expanded', 'true');
  await assertMobileShellGeometry(page);
  const finish = page.getByRole('button', { name: 'Завершить тренировку' });
  await expect(finish).toBeVisible();
  await expectNoOverlap(finish, page.locator('#appBottomNav'));
  await expectTouchTargets(page.locator('.active-workout-set__done'));
  await page.getByRole('button', { name: 'Меню упражнения', exact: true }).click();
  const editPlan = page
    .getByRole('dialog')
    .filter({ has: page.locator('.exercise-menu') })
    .getByRole('button', { name: 'Изменить план', exact: true });
  await expect(editPlan).toBeVisible();
  await expectTouchTargets(editPlan);
  await page.keyboard.press('Escape');
  await expect(editPlan).not.toBeVisible();

  const reps = page.getByRole('spinbutton', { name: /Повторы, .*подход 1/ });
  await reps.focus();
  await expect(page.locator('html')).toHaveAttribute('data-yfc-keyboard', 'visible');
  await expect(page.locator('#appBottomNav')).toBeHidden();
  await finish.focus();
  await expect(page.locator('html')).toHaveAttribute('data-yfc-keyboard', 'hidden');
  await expect(page.locator('#appBottomNav')).toBeVisible();
  await expectNoOverlap(finish, page.locator('#appBottomNav'));
  await reps.evaluate((element) => (element as HTMLElement).blur());
  await expectDockWithinViewport(page);
  // Focus-driven scrolling can leave the pointer hovering over a different button.
  await page.mouse.move(0, 0);

  const activeWorkout = page.locator('.active-workout');
  const activeWorkoutClip = await activeWorkout.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    return {
      x: rect.left,
      y: rect.top + window.scrollY,
      width: rect.width,
      height: rect.height,
    };
  });
  await expect(page).toHaveScreenshot('active-workout-390x844-dark.png', {
    ...longSurfaceScreenshotOptions,
    fullPage: true,
    clip: activeWorkoutClip,
  });
});

for (const theme of ['light', 'dark'] as const) {
  test(`@critical #1272 keeps RIR separated and stable on mobile in ${theme}`, async ({
    page,
  }, info) => {
    await preparePage(page, theme, 'browser', { workoutStatus: 'in_progress' });
    await page.goto('/app?section=today');
    await waitForSurface(page, 'today');
    await page.getByRole('button', { name: 'Продолжить тренировку' }).click();

    const set = page.locator('.active-workout-set.is-current');
    const controls = set.locator('.active-workout-set__controls');
    const rir = controls.locator('.active-workout-set__rir-row');
    const choices = rir.locator('.active-workout-rir__options').getByRole('button');
    const exercise = page.locator('.active-workout-exercise').filter({ has: set }).first();
    await expect(choices).toHaveCount(5);

    const gaps: Array<{ width: number; above: number; below: number }> = [];
    for (const width of [320, 360, 393, 430]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(controls).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await controls.scrollIntoViewIfNeeded();
      const geometry = () =>
        controls.evaluate((element) => {
          const weight = element
            .querySelector('[data-workout-field="weight"]')!
            .getBoundingClientRect();
          const reps = element
            .querySelector('[data-workout-field="reps"]')!
            .getBoundingClientRect();
          const rir = element
            .querySelector('.active-workout-set__rir-row')!
            .getBoundingClientRect();
          const done = element
            .querySelector('[data-workout-field="done"]')!
            .getBoundingClientRect();
          const card = element.closest('.active-workout-set')!.getBoundingClientRect();
          return {
            above: rir.top - Math.max(weight.bottom, reps.bottom),
            below: done.top - rir.bottom,
            height: element.getBoundingClientRect().height,
            cardHeight: card.height,
            controlsOffset: element.getBoundingClientRect().top - card.top,
            rirHeight: rir.height,
            doneOffset: done.top - element.getBoundingClientRect().top,
          };
        });
      if (process.env.YFC_1272_CAPTURE_DIR) {
        await mkdir(process.env.YFC_1272_CAPTURE_DIR, { recursive: true });
        await controls.screenshot({
          path: resolve(
            process.env.YFC_1272_CAPTURE_DIR,
            `${info.project.name}-${width}-${theme}-first.png`,
          ),
          animations: 'disabled',
          scale: 'css',
        });
      }
      const before = await geometry();
      const exerciseBefore = await exercise.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const controls = element
          .querySelector('.active-workout-set__controls')
          ?.getBoundingClientRect();
        return {
          height: rect.height,
          controlsOffset: controls ? controls.top - rect.top : null,
        };
      });
      gaps.push({ width, above: before.above, below: before.below });
      for (const choice of await choices.all()) {
        await choice.click();
        await expect(choice).toHaveAttribute('aria-pressed', 'true');
        expect(await geometry()).toEqual(before);
        expect(
          await exercise.evaluate((element) => {
            const rect = element.getBoundingClientRect();
            const controls = element
              .querySelector('.active-workout-set__controls')
              ?.getBoundingClientRect();
            return {
              height: rect.height,
              controlsOffset: controls ? controls.top - rect.top : null,
            };
          }),
        ).toEqual(exerciseBefore);
        await choice.click();
        await expect(choice).toHaveAttribute('aria-pressed', 'false');
      }
      if (width === 320) {
        const legend = rir.locator('legend');
        const original = await legend.textContent();
        await legend.evaluate((element) => {
          element.textContent = 'Повторы в запасе после выполнения этого рабочего подхода (RIR)';
        });
        const longLabel = await geometry();
        expect(longLabel.rirHeight).toBeGreaterThan(before.rirHeight);
        expect(longLabel.above).toBeGreaterThanOrEqual(12);
        expect(longLabel.below).toBeGreaterThanOrEqual(12);
        await expectNoHorizontalOverflow(page);
        await choices.last().click();
        expect(await geometry()).toEqual(longLabel);
        await choices.last().click();
        await legend.evaluate((element, text) => {
          element.textContent = text;
        }, original);
      }
    }
    for (const gap of gaps) {
      expect(gap.above, `${gap.width}px: input to RIR`).toBeGreaterThanOrEqual(12);
      expect(gap.above, `${gap.width}px: input to RIR`).toBeLessThanOrEqual(16);
      expect(gap.below, `${gap.width}px: RIR to CTA`).toBeGreaterThanOrEqual(12);
      expect(gap.below, `${gap.width}px: RIR to CTA`).toBeLessThanOrEqual(16);
    }
  });
}

test('@critical active workout keeps the current set primary across mobile widths', async ({
  page,
}) => {
  // This single scenario reopens the workout and captures two screenshots at three viewports.
  // Its observed 30s limit expires during WebKit's last paint-only capture at four workers.
  test.setTimeout(60_000);
  await preparePage(page, 'dark', 'browser', { workoutStatus: 'in_progress' });

  for (const viewport of MOBILE_VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto('/app?section=today');
    await waitForSurface(page, 'today');
    await page.getByRole('button', { name: 'Продолжить тренировку' }).click();

    const currentSet = page.locator('.active-workout-set.is-current');
    const currentSetDone = currentSet.locator('.active-workout-set__done');
    await expect(currentSet).toBeVisible();
    await expect(currentSet.locator('.set-summary')).toHaveAccessibleName(/^Подход 1,/);
    await expect(page.locator('.compact-exercise .active-workout-exercise__copy')).toContainText(
      /Выполнено 0 из \d+/,
    );
    await expect(currentSet).toContainText(/(?:повторений|Повторы по плану)/);
    await expect(page.locator('.compact-exercise .active-workout-exercise__copy')).toContainText(
      /Отдых \d+ с/,
    );
    await expect(currentSetDone).toBeVisible();
    await expect(page.locator('.app-bottom-nav__quick-add')).toBeVisible();

    // A previous viewport/click can leave a long active-session page at an
    // intermediate scroll position, where a fixed dock temporarily covers
    // ordinary content. Audit the canonical top viewport first; below we
    // still scroll the *actual current set action* into view and explicitly
    // assert it is not covered by the dock.
    await page.evaluate(async () => {
      window.scrollTo(0, 0);
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
    });
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
    const navigation = page.locator('.workout-mark');
    if ((await navigation.getAttribute('aria-expanded')) === 'false') {
      await expect(currentSetDone).not.toBeDisabled();
      await navigation.click();
    }
    await assertMobileShellGeometry(page);

    expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeGreaterThan(
      viewport.height,
    );
    await expectNoOverlap(currentSetDone, page.locator('#appBottomNav'));
    await currentSetDone.evaluate((element) => {
      element.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
    });
    await expect(currentSetDone).toBeInViewport();
    await expectNoOverlap(currentSetDone, page.locator('#appBottomNav'));
    await expect(currentSetDone).toHaveJSProperty('disabled', false);
    await expect(
      currentSetDone.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        return hit === element || hit?.closest('[data-workout-field="done"]') === element;
      }),
    ).resolves.toBe(true);
    // The finish button can pass behind the dock while another action is centered.
    const finish = page.getByRole('button', { name: 'Завершить тренировку' });
    await finish.evaluate((element) => {
      element.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
    });
    await expect(finish).toBeInViewport();
    await expectNoOverlap(finish, page.locator('#appBottomNav'));
    await expect(
      finish.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          rect.top + rect.height / 2,
        );
        return hit === element || element.contains(hit);
      }),
    ).resolves.toBe(true);
    await currentSetDone.evaluate((element) => {
      element.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'nearest' });
    });
    await expectUiAuditClean(page, 'active workout current set', { checkTouchTargets: true });

    const weightInput = currentSet.getByRole('textbox', { name: /Вес, .*подход 1/ });
    const repsInput = currentSet.getByRole('spinbutton', { name: /Повторы, .*подход 1/ });
    await expect(currentSet.locator('input:visible')).toHaveCount(2);
    await expect(weightInput).toHaveAttribute('inputmode', 'decimal');
    await expect(repsInput).toHaveAttribute('inputmode', 'numeric');

    for (const input of [weightInput, repsInput]) {
      await input.focus();
      await expect(input).toBeInViewport();
      await expect(page.locator('html')).toHaveAttribute('data-yfc-keyboard', 'visible');
      await expect(page.locator('#appBottomNav')).toBeHidden();
      await expect(page.locator('.app-bottom-nav__quick-add')).toBeHidden();
      await input.evaluate((element) => (element as HTMLElement).blur());
      await expect(page.locator('html')).toHaveAttribute('data-yfc-keyboard', 'hidden');
      await expect(page.locator('#appBottomNav')).toBeVisible();
    }
    const bottomNav = page.locator('#appBottomNav');
    await expect(bottomNav.locator('.app-bottom-nav__primary > a')).toHaveCount(4);
    await expect(bottomNav.locator('.app-bottom-nav__quick-add')).toHaveCount(1);
    for (const label of ['Сегодня', 'План', 'Питание', 'Прогресс']) {
      const link = bottomNav.getByRole('link', { name: label, exact: true });
      await expect(link).toBeVisible();
      await expect(link.locator('svg[data-icon]')).toBeVisible();
    }
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    // WebKit can defer fixed-nav inline SVG painting after the keyboard-hide repaint.
    // A paint-only capture makes the following evidence screenshot deterministic.
    await page.screenshot({ animations: 'disabled' });
    await page.screenshot({
      path: test.info().outputPath(`active-workout-${viewport.width}x${viewport.height}-dark.png`),
      fullPage: false,
      animations: 'disabled',
    });
  }
});

test('@critical mocked TMA preserves safe areas, lifecycle and Today geometry', async ({
  page,
}) => {
  const prepared = await preparePage(page, 'dark', 'telegram');
  if (!prepared.tma) throw new Error('TMA harness was not installed');
  await page.goto('/app?tgWebAppPlatform=android');
  await waitForSurface(page, 'today');

  await expect(page.locator('html')).toHaveAttribute('data-yfc-layout-surface', 'telegram');
  await expect(page.locator('html')).toHaveCSS('--yfc-tg-safe-bottom', '20px');
  await expect(page.locator('html')).toHaveCSS('--yfc-tg-content-safe-top', '44px');
  expect((await prepared.tma.state()).viewportHeight).toBe(760);
  const viewportMetrics = await page.evaluate(() => {
    const expected = Math.min(760, window.visualViewport?.height ?? window.innerHeight);
    const actual = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--yfc-viewport-height'),
    );
    return { actual, expected };
  });
  expect(viewportMetrics.actual).toBeGreaterThan(0);
  expect(viewportMetrics.actual).toBeCloseTo(viewportMetrics.expected, 0);
  await assertMobileShellGeometry(page);
  const startWorkout = page.getByRole('button', { name: 'Начать тренировку' });
  await expectNoOverlap(startWorkout, page.locator('#appBottomNav'));

  await expect(page).toHaveScreenshot('tma-today-390x844-dark.png', {
    ...screenshotOptions,
    fullPage: true,
  });

  const callsBeforeDeactivate = prepared.api.meCalls();
  await prepared.tma.setActive(false);
  await expect(page.locator('html')).toHaveAttribute('data-yfc-viewport-active', 'false');
  await prepared.tma.setActive(true);
  await expect(page.locator('html')).toHaveAttribute('data-yfc-viewport-active', 'true');
  await expect.poll(() => prepared.api.meCalls()).toBeGreaterThan(callsBeforeDeactivate);
  const state = await prepared.tma.state();
  expect(state.ready).toBeGreaterThan(0);
  expect(state.expand).toBeGreaterThan(0);
  expect(state.backButton.visible).toBe(false);
});

test('@critical mocked TMA keeps the dock inside the effective viewport and hit-testable', async ({
  page,
}) => {
  const prepared = await preparePage(page, 'dark', 'telegram');
  if (!prepared.tma) throw new Error('TMA harness was not installed');
  await page.goto('/app?tgWebAppPlatform=android');
  await waitForSurface(page, 'today');
  // The dock-clearance assertion is for the keyboard-closed layout.
  // Wait for the layout adapter to finish any focus/viewport update.
  await expect(page.locator('html')).toHaveAttribute('data-yfc-keyboard', 'hidden');

  const geometry = await page.evaluate(() => {
    const rootStyle = getComputedStyle(document.documentElement);
    const dock = document.getElementById('appBottomNav');
    if (!dock) throw new Error('Mobile dock is missing');
    const dockRect = dock.getBoundingClientRect();
    const dockHeight = Number.parseFloat(rootStyle.getPropertyValue('--app-bottom-nav-height'));
    const viewportBottom = Number.parseFloat(rootStyle.getPropertyValue('--yfc-viewport-bottom'));
    const layoutSafeBottom = Math.max(
      Number.parseFloat(rootStyle.getPropertyValue('--yfc-tg-safe-bottom')) || 0,
      Number.parseFloat(rootStyle.getPropertyValue('--yfc-content-safe-bottom')) || 0,
    );
    const effectiveViewportBottom = window.innerHeight - viewportBottom;
    const dockHit = document.elementFromPoint(
      dockRect.left + dockRect.width / 2,
      dockRect.top + dockRect.height / 2,
    );

    return {
      bodyPaddingBottom: Number.parseFloat(getComputedStyle(document.body).paddingBottom),
      dockHeight,
      dockBottom: dockRect.bottom,
      dockHit: dockHit?.closest('#appBottomNav') === dock,
      effectiveViewportBottom,
      layoutSafeBottom,
      viewportBottom,
    };
  });
  expect(geometry.viewportBottom).toBeGreaterThan(0);
  expect(geometry.dockBottom).toBeLessThanOrEqual(geometry.effectiveViewportBottom + 1);
  expect(geometry.dockHit).toBe(true);
  expect(geometry.bodyPaddingBottom).toBeGreaterThanOrEqual(
    geometry.dockHeight + 24 + Math.max(8, geometry.layoutSafeBottom) + geometry.viewportBottom - 1,
  );
});

test('@critical reduced motion keeps TMA dock clearance current', async ({ page }) => {
  await preparePage(page, 'dark', 'telegram');
  await page.goto('/app?tgWebAppPlatform=android');
  await waitForSurface(page, 'today');

  await expect(page.locator('body')).toHaveCSS('transition-duration', '0s');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const rootStyle = getComputedStyle(document.documentElement);
        const dockHeight = Number.parseFloat(rootStyle.getPropertyValue('--app-bottom-nav-height'));
        const viewportBottom = Number.parseFloat(
          rootStyle.getPropertyValue('--yfc-viewport-bottom'),
        );
        const safeBottom = Math.max(
          Number.parseFloat(rootStyle.getPropertyValue('--yfc-tg-safe-bottom')) || 0,
          Number.parseFloat(rootStyle.getPropertyValue('--yfc-content-safe-bottom')) || 0,
        );
        return (
          Number.parseFloat(getComputedStyle(document.body).paddingBottom) -
          (dockHeight + 24 + Math.max(8, safeBottom) + viewportBottom - 1)
        );
      }),
    )
    .toBeGreaterThanOrEqual(0);
});

for (const theme of ['dark', 'light'] as const) {
  for (const width of [320, 360, 390, 393, 430]) {
    test(`@critical mocked TMA keeps Active Workout RIR and finish controls clear at ${width}px ${theme}`, async ({
      page,
    }, info) => {
      const prepared = await preparePage(page, theme, 'telegram', { workoutStatus: 'in_progress' });
      if (!prepared.tma) throw new Error('TMA harness was not installed');
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/app?tgWebAppPlatform=ios');
      await waitForSurface(page, 'today');
      await page.getByRole('button', { name: 'Продолжить тренировку' }).click();

      const currentSet = page.locator('.active-workout-set.is-current');
      await expect(currentSet).toBeVisible();
      const rir = currentSet
        .locator('.active-workout-rir--quick .active-workout-rir__options button')
        .first();
      await rir.scrollIntoViewIfNeeded();

      const measure = async (selector: string) =>
        page.evaluate((targetSelector) => {
          const rootStyle = getComputedStyle(document.documentElement);
          const target = document.querySelector<HTMLElement>(targetSelector);
          const dock = document.querySelector<HTMLElement>('#appBottomNav');
          if (!target || !dock) throw new Error(`Missing geometry target: ${targetSelector}`);
          const targetRect = target.getBoundingClientRect();
          const dockRect = dock.getBoundingClientRect();
          const viewportBottom = Number.parseFloat(
            rootStyle.getPropertyValue('--yfc-viewport-bottom'),
          );
          const effectiveBottom = window.innerHeight - viewportBottom;
          const point = document.elementFromPoint(
            targetRect.left + targetRect.width / 2,
            targetRect.top + targetRect.height / 2,
          );
          return {
            target: targetRect.toJSON(),
            dock: dockRect.toJSON(),
            viewport: { width: window.innerWidth, height: window.innerHeight, effectiveBottom },
            documentWidth: {
              client: document.documentElement.clientWidth,
              scroll: document.documentElement.scrollWidth,
            },
            hit: point === target || Boolean(point?.closest(selector)),
            overlap: targetRect.bottom > dockRect.top && targetRect.top < dockRect.bottom,
          };
        }, selector);

      const rirGeometry = await measure(
        '.active-workout-set.is-current .active-workout-rir--quick .active-workout-rir__options button',
      );
      expect(rirGeometry.target.left).toBeGreaterThanOrEqual(-0.5);
      expect(rirGeometry.target.right).toBeLessThanOrEqual(width + 0.5);
      expect(rirGeometry.target.top).toBeGreaterThanOrEqual(-0.5);
      expect(rirGeometry.target.bottom).toBeLessThanOrEqual(
        rirGeometry.viewport.effectiveBottom + 0.5,
      );
      expect(rirGeometry.overlap).toBe(false);
      expect(rirGeometry.hit).toBe(true);
      expect(rirGeometry.documentWidth.scroll).toBeLessThanOrEqual(
        rirGeometry.documentWidth.client + 1,
      );
      const capture = process.env.CAPTURE_867_AFTER === '1' && width === 390;
      const afterDir = resolve(
        process.cwd(),
        '../docs/ux/final-issues-acceptance/evidence/867-tma-clearance-20261013/after',
      );
      if (capture) {
        await mkdir(afterDir, { recursive: true });
        await page.screenshot({ path: resolve(afterDir, `${info.project.name}-${theme}-rir.png`) });
      }

      const finish = page.getByRole('button', { name: 'Завершить тренировку', exact: true });
      await finish.scrollIntoViewIfNeeded();
      const finishGeometry = await measure('.active-workout-finish button');
      expect(finishGeometry.target.left).toBeGreaterThanOrEqual(-0.5);
      expect(finishGeometry.target.right).toBeLessThanOrEqual(width + 0.5);
      expect(finishGeometry.target.top).toBeGreaterThanOrEqual(-0.5);
      expect(finishGeometry.target.bottom).toBeLessThanOrEqual(
        finishGeometry.viewport.effectiveBottom + 0.5,
      );
      expect(finishGeometry.overlap).toBe(false);
      expect(finishGeometry.hit).toBe(true);
      expect(finishGeometry.documentWidth.scroll).toBeLessThanOrEqual(
        finishGeometry.documentWidth.client + 1,
      );
      if (capture) {
        await page.screenshot({
          path: resolve(afterDir, `${info.project.name}-${theme}-footer.png`),
        });
        await writeFile(
          resolve(afterDir, `${info.project.name}-${theme}-geometry.json`),
          JSON.stringify(
            {
              synthetic: true,
              theme,
              browser: info.project.name,
              width,
              rir: rirGeometry,
              finish: finishGeometry,
            },
            null,
            2,
          ),
        );
      }
    });
  }
}

test('@extended WeekStrip reveals a changed selected date inside the visible rail', async ({
  page,
}) => {
  await preparePage(page, 'light', 'browser');
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/app?section=nutrition');
  await waitForSurface(page, 'nutrition');

  const week = page.getByRole('navigation', { name: 'Неделя дневника' });
  const rail = week.locator('.week-strip__days');
  const initialSelected = rail.locator('button[aria-pressed="true"]');
  const target = rail.locator('button[aria-pressed="false"]:not(:disabled)').first();
  await expect(initialSelected).toHaveCount(1);
  await expect(target).toHaveCount(1);
  const initialLabel = await initialSelected.getAttribute('aria-label');

  await target.click();

  const selected = rail.locator('button[aria-pressed="true"]');
  await expect(selected).toHaveCount(1);
  await expect.poll(() => selected.getAttribute('aria-label')).not.toBe(initialLabel);
  await expect
    .poll(() =>
      rail.evaluate((element) => {
        const railRect = element.getBoundingClientRect();
        const selected = element.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
        if (!selected) return { selected: false, intersects: false, contained: false };
        const selectedRect = selected.getBoundingClientRect();
        return {
          selected: true,
          intersects: selectedRect.right > railRect.left && selectedRect.left < railRect.right,
          contained:
            selectedRect.left >= railRect.left - 0.5 && selectedRect.right <= railRect.right + 0.5,
          rail: { left: railRect.left, right: railRect.right },
          selectedRect: { left: selectedRect.left, right: selectedRect.right },
        };
      }),
    )
    .toMatchObject({ selected: true, intersects: true, contained: true });
});

test('@extended mobile layout stress keeps long content inside viewport', async ({ page }) => {
  await preparePage(page, 'light', 'browser', { longExerciseName: true });
  await page.goto('/app?section=today');
  await waitForSurface(page, 'today');

  for (const viewport of [
    ...MOBILE_VIEWPORTS,
    { width: 320, height: 800 },
    { width: 844, height: 390 },
  ]) {
    await page.setViewportSize(viewport);
    await waitForSurface(page, 'today');
    await assertMobileShellGeometry(page);
    await expectElementsWithinHorizontalViewport(
      page,
      '.today-dashboard button:not(.week-strip__day), .today-dashboard a, .today-dashboard h1, .today-dashboard h2',
    );
    await expect(page.getByRole('button', { name: 'Начать тренировку' })).toBeVisible();
  }

  await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.dataset.yfcTestOverflowProbe = 'true';
    probe.style.cssText =
      'position:absolute;left:0;top:0;width:calc(100vw + 32px);height:1px;pointer-events:none;';
    document.body.append(probe);
  });
  try {
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
        ),
      )
      .toBe(true);
    await expect(expectNoHorizontalOverflow(page)).rejects.toThrow();
  } finally {
    await page.evaluate(() => {
      document.querySelector('[data-yfc-test-overflow-probe]')?.remove();
    });
  }
  await expectNoHorizontalOverflow(page);
});

for (const theme of ['light', 'dark'] as const) {
  for (const platform of ['browser', 'telegram'] as const) {
    test(`@critical progress card keeps its action visible after resize at 320px ${theme} ${platform}`, async ({
      page,
    }) => {
      await preparePage(page, theme, platform, { longExerciseName: true });
      await page.setViewportSize({ width: 430, height: 932 });
      await page.goto('/app?section=today');
      await waitForSurface(page, 'today');
      await page.setViewportSize({ width: 320, height: 800 });
      await waitForSurface(page, 'today');

      const card = page.getByRole('region', { name: 'Главное о прогрессе' }).locator('article');
      const action = card.getByRole('link', { name: 'Открыть прогресс' });
      await expect(action).toBeVisible();
      const cardBox = await card.boundingBox();
      const actionBox = await action.boundingBox();
      expect(cardBox).not.toBeNull();
      expect(actionBox).not.toBeNull();
      expect(actionBox!.y + actionBox!.height).toBeLessThanOrEqual(cardBox!.y + cardBox!.height);
      await expectNoHorizontalOverflow(page);
      await action.scrollIntoViewIfNeeded();
      await action.click();
      await expect(page).toHaveURL(/section=progress/);
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  for (const width of [320, 360, 390, 393, 430] as const) {
    test(`@critical #867 keeps the browser dock clear at ${width}px ${theme}`, async ({
      page,
    }, info) => {
      await preparePage(page, theme, 'browser');
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/app?section=today');
      await waitForSurface(page, 'today');

      await page.evaluate(() => {
        const root = document.documentElement;
        root.style.setProperty('--yfc-layout-safe-bottom', '34px');
        const viewport = window.visualViewport;
        if (!viewport) throw new Error('visualViewport is required for #867 geometry coverage');
        Object.defineProperty(viewport, 'height', {
          configurable: true,
          value: window.innerHeight - 34,
        });
        Object.defineProperty(viewport, 'offsetTop', { configurable: true, value: 0 });
        viewport.dispatchEvent(new Event('resize'));
        window.dispatchEvent(new Event('resize'));
      });

      await expect
        .poll(() =>
          page.evaluate(() => {
            const dock = document.querySelector<HTMLElement>('#appBottomNav');
            return dock ? window.innerHeight - dock.getBoundingClientRect().bottom : 0;
          }),
        )
        .toBeGreaterThanOrEqual(19);

      const measureGeometry = () =>
        page.evaluate(() => {
          const rootStyle = getComputedStyle(document.documentElement);
          const dock = document.querySelector<HTMLElement>('#appBottomNav');
          const quickAdd = document.querySelector<HTMLElement>('.app-bottom-nav__quick-add');
          const startWorkout = Array.from(document.querySelectorAll<HTMLElement>('button')).find(
            (button) => button.textContent?.includes('Начать тренировку'),
          );
          if (!dock || !quickAdd || !startWorkout) throw new Error('Missing #867 geometry target');
          const dockRect = dock.getBoundingClientRect();
          const quickAddRect = quickAdd.getBoundingClientRect();
          const startWorkoutRect = startWorkout.getBoundingClientRect();
          const quickAddHit =
            document
              .elementFromPoint(
                quickAddRect.left + quickAddRect.width / 2,
                quickAddRect.top + quickAddRect.height / 2,
              )
              ?.closest('.app-bottom-nav__quick-add') === quickAdd;
          return {
            surface: document.documentElement.dataset.yfcLayoutSurface,
            viewportBottom: Number.parseFloat(rootStyle.getPropertyValue('--yfc-viewport-bottom')),
            safeBottom: Number.parseFloat(rootStyle.getPropertyValue('--yfc-layout-safe-bottom')),
            effectiveViewportBottom: rootStyle
              .getPropertyValue('--yfc-viewport-bottom-effective')
              .trim(),
            dockBottomGap: window.innerHeight - dockRect.bottom,
            quickAddVisible: quickAdd.getClientRects().length > 0,
            quickAddHit,
            startWorkoutInViewport:
              startWorkoutRect.top >= -0.5 && startWorkoutRect.bottom <= window.innerHeight + 0.5,
            startWorkoutOverlapsDock:
              startWorkoutRect.bottom > dockRect.top && startWorkoutRect.top < dockRect.bottom,
            documentWidth: {
              client: document.documentElement.clientWidth,
              scroll: document.documentElement.scrollWidth,
            },
          };
        });

      const geometry = await measureGeometry();
      await assertMobileShellGeometry(page);
      expect(geometry.surface).toBe('browser');
      expect(geometry.viewportBottom).toBe(34);
      expect(geometry.safeBottom).toBe(34);
      // An iPhone-like 34px safe area should yield the ~20px outer gap
      // seen in native floating tab bars, not the old 46px gap.
      expect(geometry.dockBottomGap).toBeGreaterThanOrEqual(19);
      expect(geometry.dockBottomGap).toBeLessThanOrEqual(21);
      expect(geometry.quickAddVisible).toBe(true);
      expect(geometry.quickAddHit).toBe(true);
      expect(geometry.startWorkoutInViewport).toBe(true);
      expect(geometry.startWorkoutOverlapsDock).toBe(false);
      expect(geometry.documentWidth.scroll).toBeLessThanOrEqual(geometry.documentWidth.client + 1);

      if (process.env.CAPTURE_867_AFTER === '1' && width === 393) {
        const evidenceRoot = resolve(
          process.cwd(),
          `../docs/ux/final-issues-acceptance/evidence/867-mobile-geometry-20261016`,
        );
        await mkdir(resolve(evidenceRoot, 'before'), { recursive: true });
        await mkdir(resolve(evidenceRoot, 'after'), { recursive: true });
        const evidenceName = `${info.project.name}-${theme}-393x844`;

        await page.evaluate(() => {
          document.documentElement.style.setProperty('--yfc-viewport-bottom-effective', '34px');
        });
        const beforeGeometry = await measureGeometry();
        await page.screenshot({
          path: resolve(evidenceRoot, 'before', `${evidenceName}.png`),
          ...screenshotOptions,
          fullPage: true,
        });

        await page.evaluate(() => {
          document.documentElement.style.removeProperty('--yfc-viewport-bottom-effective');
        });
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            ),
        );
        const afterGeometry = await measureGeometry();
        await page.screenshot({
          path: resolve(evidenceRoot, 'after', `${evidenceName}.png`),
          ...screenshotOptions,
          fullPage: true,
        });
        await writeFile(
          resolve(evidenceRoot, `${evidenceName}-geometry.json`),
          JSON.stringify(
            {
              synthetic: true,
              issue: 867,
              theme,
              browser: info.project.name,
              viewport: { width, height: 844 },
              before: beforeGeometry,
              after: afterGeometry,
            },
            null,
            2,
          ),
        );
      }

      const lastInteractive = page
        .locator('#appContent :where(button, a, input, select, textarea, summary):visible')
        .last();
      await expect(lastInteractive).toBeVisible();
      await lastInteractive.scrollIntoViewIfNeeded();
      await expect(lastInteractive).toBeInViewport();
      const lastInteractiveGeometry = await lastInteractive.evaluate((element) => {
        const targetRect = element.getBoundingClientRect();
        const dock = document.querySelector<HTMLElement>('#appBottomNav');
        if (!dock) throw new Error('Mobile dock is missing after last-item scroll');
        const dockRect = dock.getBoundingClientRect();
        const targetPoint = document.elementFromPoint(
          targetRect.left + targetRect.width / 2,
          targetRect.top + targetRect.height / 2,
        );
        return {
          overlap: targetRect.bottom > dockRect.top && targetRect.top < dockRect.bottom,
          hit: targetPoint === element || Boolean(targetPoint && element.contains(targetPoint)),
        };
      });
      expect(lastInteractiveGeometry.overlap).toBe(false);
      expect(lastInteractiveGeometry.hit).toBe(true);
    });
  }
}

for (const theme of ['dark', 'light'] as const) {
  test('@critical #834 provider import preview on mobile in ' + theme, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await preparePage(page, theme, 'browser', { progressState: 'populated' });
    const mock = await installIssue834ImportApi(page, 'fitnotes');
    await page.goto('/app?section=progress&progress_view=history');
    await page.getByRole('button', { name: 'Импортировать историю' }).click();
    await page.getByLabel('Источник').selectOption('fitnotes');
    await page.getByLabel('Выбрать CSV-файл').setInputFiles({
      name: 'synthetic-fitnotes.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Date,Exercise\n2025-10-12,Example', 'utf8'),
    });
    await expect(page.getByText(/В файле FitNotes нет отметок выполнения/)).toBeVisible();
    await expect(page.getByText(/Время и тип подхода тоже не указаны/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Исключить строку 3' })).toBeVisible();
    await expect(page.getByLabel('Тип подхода, если знаете')).toHaveValue('');
    await expectNoHorizontalOverflow(page);
    expect(mock.uploads()).toBe(1);
    await page.screenshot({
      path: info.outputPath('issue-834-' + theme + '-fitnotes-mobile-context.png'),
      fullPage: true,
      animations: 'disabled',
      caret: 'hide',
    });
    const navigation = page.locator('#appBottomNav');
    await navigation.evaluateAll((elements) =>
      elements.forEach((element) => {
        (element as HTMLElement).style.visibility = 'hidden';
      }),
    );
    try {
      await page.locator('.workout-history-card').screenshot({
        path: info.outputPath('issue-834-' + theme + '-fitnotes-mobile-panel.png'),
        animations: 'disabled',
        caret: 'hide',
      });
    } finally {
      await navigation.evaluateAll((elements) =>
        elements.forEach((element) => {
          (element as HTMLElement).style.visibility = '';
        }),
      );
    }
    expect(errors).toEqual([]);
  });
}

test('@critical #872 XLSX cycle preview keeps week types opt-in and handles 409', async ({
  browser,
}, info) => {
  test.setTimeout(180_000);
  for (const theme of ['light', 'dark'] as const) {
    const page = await browser.newPage({
      viewport: { width: 393, height: 844 },
      isMobile: true,
      hasTouch: true,
      locale: 'ru-RU',
      timezoneId: 'Europe/Moscow',
    });
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    try {
      await preparePage(page, theme, 'browser');
      await page.route('**/api/v1/programs/exercises', (route) => route.fulfill({ json: [] }));
      await page.route('**/api/v1/programs/imports/targets', (route) =>
        route.fulfill({ json: [] }),
      );
      const preview = (resolved: boolean) => ({
        id: 'issue-872-matrix',
        status: 'pending',
        source_format: 'xlsx',
        schema_version: 3,
        parser_version: 'program-import-v5',
        layout_version: 'weekly-matrix-v1',
        draft_version: resolved ? 2 : 1,
        duration_weeks: 3,
        assignment_duration_weeks: resolved ? 16 : 3,
        repeat: resolved,
        week_types: resolved ? ['light', null, null] : [null, null, null],
        week_type_candidates: [
          {
            week_number: 1,
            week_type: 'light',
            source_text: 'Лёгкая',
            source_sheet: 'План',
            source_cell: 'C2',
          },
        ],
        expires_at: '2030-01-01T00:00:00Z',
        program_title: 'Трёхнедельный цикл',
        goal: 'maintenance',
        level: 'intermediate',
        provenance: { provenance_type: 'CUSTOM' },
        rows: [
          {
            row_number: 3,
            source_sheet: 'План',
            source_range: 'A3:C3',
            source_cells: {
              week_number: 'C2',
              day_number: 'A2',
              exercise_name: 'A3',
              source_auxiliary: 'C3',
            },
            week_number: 1,
            day_number: 1,
            day_title: 'День 1',
            exercise_name: 'Приседания',
            metric_type: 'strength',
            prescribed_sets: 3,
            prescribed_reps: '8',
            rest_seconds: 90,
            source_auxiliary: '70/72.5/75',
            block_is_deload: false,
            resolved_exercise_id: 11,
            resolved_exercise_title: 'Приседания',
            match_status: 'matched',
            match_type: 'title',
            candidates: [],
            issues: [],
          },
        ],
        issues: [],
        blocks: [],
        coaching_rules: [],
        summary: {
          row_count: 1,
          cell_count: 9,
          matched_row_count: 1,
          unresolved_row_count: 0,
          blocking_issue_count: 0,
          warning_count: 0,
        },
      });
      await page.route('**/api/v1/programs/imports', (route) =>
        route.fulfill({ json: preview(false) }),
      );
      let resolveBody: Record<string, unknown> | null = null;
      await page.route('**/api/v1/programs/imports/issue-872-matrix/resolve', async (route) => {
        resolveBody = route.request().postDataJSON() as Record<string, unknown>;
        await route.fulfill({ json: preview(true) });
      });
      let confirmCount = 0;
      await page.route('**/api/v1/programs/imports/issue-872-matrix/confirm', async (route) => {
        confirmCount += 1;
        if (confirmCount === 1) {
          await route.fulfill({ status: 409, json: { detail: 'Конфликт версии' } });
        } else {
          await route.fulfill({ json: { template: { id: 872, title: 'Программа' } } });
        }
      });

      await page.goto('/app?section=programs&view=manage&start=create');
      await page.getByLabel('Загрузить документ программы').setInputFiles({
        name: 'matrix-3-weeks.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: Buffer.from('synthetic-e2e-upload'),
      });
      await expect(
        page.getByRole('heading', { name: 'Проверьте план перед сохранением' }),
      ).toBeVisible();
      const cycle = page.locator('.program-import-cycle');
      await expect(cycle).toContainText('В файле распознано 3');
      await expect(cycle).toContainText('C2');
      const matchedContrast = await page
        .locator('.program-import-ok')
        .first()
        .evaluate((element) => {
          const rgb = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
          const linear = (value: number) => {
            const normalized = value / 255;
            return normalized <= 0.04045
              ? normalized / 12.92
              : ((normalized + 0.055) / 1.055) ** 2.4;
          };
          const luminance = (values: number[]) => {
            const [red, green, blue] = values;
            if (red === undefined || green === undefined || blue === undefined) {
              throw new Error('Не удалось определить RGB для проверки контраста');
            }
            return linear(red) * 0.2126 + linear(green) * 0.7152 + linear(blue) * 0.0722;
          };
          const foreground = rgb(getComputedStyle(element).color);
          let background = [255, 255, 255];
          let ancestor: Element | null = element;
          while (ancestor) {
            const values = rgb(getComputedStyle(ancestor).backgroundColor);
            const opacity = Number(
              (getComputedStyle(ancestor).backgroundColor.match(/[\d.]+/g) ?? [])[3] ?? 1,
            );
            if (values.length === 3 && opacity === 1) {
              background = values;
              break;
            }
            ancestor = ancestor.parentElement;
          }
          const high = Math.max(luminance(foreground), luminance(background));
          const low = Math.min(luminance(foreground), luminance(background));
          return (high + 0.05) / (low + 0.05);
        });
      expect(matchedContrast).toBeGreaterThanOrEqual(4.5);
      await page.getByLabel('Всего недель программы').fill('16');
      await page
        .getByRole('checkbox', { name: 'Повторять исходные недели до конца срока' })
        .check();
      await page.getByRole('button', { name: 'Принять текстовые подсказки' }).click();
      await expect(page.locator('.program-import-week-map')).toContainText('Неделя 16');
      await expect(page.locator('.program-import-week-map')).toContainText('исходная 1');
      const confirm = page.getByRole('button', { name: 'Сохранить шаблон' });
      await expect(confirm).toBeDisabled();

      for (const width of [320, 360, 393, 430]) {
        await page.setViewportSize({ width, height: 844 });
        await expectNoHorizontalOverflow(page);
        await page.locator('.program-import-preview').screenshot({
          path: info.outputPath('issue-872-' + theme + '-' + width + '.png'),
          animations: 'disabled',
          caret: 'hide',
        });
      }
      const desktop = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        locale: 'ru-RU',
        timezoneId: 'Europe/Moscow',
      });
      const desktopErrors: string[] = [];
      desktop.on('pageerror', (reason) => desktopErrors.push(reason.message));
      try {
        await preparePage(desktop, theme, 'browser');
        await desktop.setViewportSize({ width: 1440, height: 900 });
        await desktop.route('**/api/v1/programs/exercises', (route) => route.fulfill({ json: [] }));
        await desktop.route('**/api/v1/programs/imports/targets', (route) =>
          route.fulfill({ json: [] }),
        );
        await desktop.route('**/api/v1/programs/imports', (route) =>
          route.fulfill({ json: preview(false) }),
        );
        await desktop.route('**/api/v1/programs/imports/issue-872-matrix/resolve', (route) =>
          route.fulfill({ json: preview(true) }),
        );
        await desktop.route('**/api/v1/programs/imports/issue-872-matrix/confirm', (route) =>
          route.fulfill({ status: 409, json: { detail: 'Конфликт версии' } }),
        );
        await desktop.goto('/app?section=programs&view=manage&start=create');
        await desktop.getByLabel('Загрузить документ программы').setInputFiles({
          name: 'matrix-3-weeks.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          buffer: Buffer.from('synthetic-e2e-upload'),
        });
        await expect(desktop.locator('.program-import-cycle')).toContainText('Исходных недель: 3');
        await desktop.getByLabel('Всего недель программы').fill('16');
        await desktop
          .getByRole('checkbox', { name: 'Повторять исходные недели до конца срока' })
          .check();
        await expectNoHorizontalOverflow(desktop);
        await desktop.locator('.program-import-preview').screenshot({
          path: info.outputPath('issue-872-desktop-' + theme + '-1440.png'),
          animations: 'disabled',
          caret: 'hide',
        });
        await desktop.getByRole('button', { name: 'Принять текстовые подсказки' }).click();
        await desktop.getByRole('button', { name: 'Применить исправления' }).click();
        await desktop.getByRole('button', { name: 'Сохранить шаблон' }).click();
        await expect(desktop.getByRole('alert')).toContainText('Черновик или программа изменились');
        await desktop.locator('.program-import-card').screenshot({
          path: info.outputPath('issue-872-desktop-' + theme + '-409.png'),
          animations: 'disabled',
          caret: 'hide',
        });
        expect(desktopErrors).toEqual([]);
      } finally {
        await desktop.close();
      }

      await page.getByRole('button', { name: 'Применить исправления' }).click();
      await expect.poll(() => resolveBody).not.toBeNull();
      expect(resolveBody).toMatchObject({
        expected_draft_version: 1,
        assignment_duration_weeks: 16,
        repeat: true,
        week_types: ['light', null, null],
      });
      await expect(confirm).toBeEnabled();
      await confirm.click();
      await expect(page.getByRole('alert')).toContainText('Черновик или программа изменились');
      await expect(page.locator('.program-import-preview')).toBeVisible();
      await page.setViewportSize({ width: 393, height: 844 });
      await page.locator('.program-import-card').screenshot({
        path: info.outputPath('issue-872-' + theme + '-393-409.png'),
        animations: 'disabled',
        caret: 'hide',
      });
      await confirm.click();
      await expect(page.locator('.program-import-preview')).toHaveCount(0);
      expect(confirmCount).toBe(2);
      expect(pageErrors).toEqual([]);
    } finally {
      await page.close();
    }
  }
});
