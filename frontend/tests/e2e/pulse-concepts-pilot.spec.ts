import { expect, test, type Locator, type Page } from '@playwright/test';
import { installTelegramHarness } from './fixtures/mobile-tma';
import { installPlatformApi } from './fixtures/platform-api';

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env;
const captureVisualImpactFix = env?.YFC_CAPTURE_PULSE_VISUAL_IMPACT === '1';
const capture = env?.YFC_CAPTURE_TASK_75C === '1' || captureVisualImpactFix;
const screenshotRoot = captureVisualImpactFix
  ? '../.artifacts/runtime/tests/screenshots/bug-20260828-01-pulse-visual-impact/review'
  : '../.artifacts/runtime/tests/screenshots/task-75c/final';

interface PulseLabState {
  cls: number;
  frameGaps: number[];
  longTasks: number[];
  recording: boolean;
  frames: Array<[number, number]>;
  events: Array<[string, number, string]>;
}

type PulseLabWindow = typeof window & {
  __pulseLab?: PulseLabState;
  __yfcTmaHarness?: {
    contentSafeArea(value: { top: number; right: number; bottom: number; left: number }): void;
    safeArea(value: { top: number; right: number; bottom: number; left: number }): void;
  };
};

async function expectNoHorizontalOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
    ),
  ).toBe(true);
}

async function expectNoOverlap(first: Locator, second: Locator) {
  const [firstBox, secondBox] = await Promise.all([first.boundingBox(), second.boundingBox()]);
  expect(firstBox).not.toBeNull();
  expect(secondBox).not.toBeNull();
  const overlaps = !(
    firstBox!.x + firstBox!.width <= secondBox!.x ||
    secondBox!.x + secondBox!.width <= firstBox!.x ||
    firstBox!.y + firstBox!.height <= secondBox!.y ||
    secondBox!.y + secondBox!.height <= firstBox!.y
  );
  expect(overlaps).toBe(false);
}

function waitForSetPatch(page: Page, setId: number, completed?: boolean) {
  return page.waitForResponse((response) => {
    const url = new URL(response.url());
    if (
      response.request().method() !== 'PATCH' ||
      !url.pathname.endsWith(`/workouts/sets/${setId}`) ||
      !response.ok()
    ) {
      return false;
    }
    try {
      const isCompleted = response.request().postDataJSON()?.is_completed;
      return completed === undefined || isCompleted === completed;
    } catch {
      return false;
    }
  });
}

async function completeWorkout(page: Page) {
  await page.goto('/app?section=today');
  await page.getByRole('button', { name: 'Начать тренировку' }).click();
  const valuesPatch = waitForSetPatch(page, 201, false);
  await page.getByRole('spinbutton', { name: 'Повторы, Приседания, подход 1' }).fill('8');
  await page.getByLabel('Вес, Приседания, подход 1').fill('40');
  await valuesPatch;
  await Promise.all([
    waitForSetPatch(page, 201, true),
    page.getByRole('button', { name: 'Завершить: Приседания, подход 1' }).click(),
  ]);
  await expect(page.getByText('Синхронизировано')).toBeVisible();
  await page.getByRole('button', { name: 'Завершить тренировку' }).click();
  return page.locator('.workout-completion');
}

test('current action and floating dock preserve the shared navigation contract', async ({
  page,
}) => {
  await installPlatformApi(page, {
    browserSession: true,
    workoutStatus: 'planned',
    cardioState: 'planned',
  });

  for (const viewport of [
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 430, height: 932 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto('/app?section=today');
    const action = page.getByRole('button', { name: 'Начать тренировку' });
    const dock = page.locator('#appBottomNav');
    await expect(action).toBeVisible();
    await expect(page.locator('.ui-semantic-artwork')).toHaveCount(0);
    await expect(page.locator('.today-workout-spotlight')).toHaveCSS('background-image', 'none');
    await expect(dock).toHaveCSS('position', 'fixed');
    await expect(dock.locator('.app-bottom-nav__primary')).toHaveCSS('border-radius', '9999px');
    await expectNoOverlap(action, dock);
    await expectNoHorizontalOverflow(page);

    const geometry = await dock.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const targets = Array.from(
        element.querySelectorAll<HTMLElement>(
          '.app-bottom-nav__primary > a, .app-bottom-nav__quick-add',
        ),
      ).map((target) => {
        const targetBox = target.getBoundingClientRect();
        return { height: targetBox.height, width: targetBox.width };
      });
      return {
        bottomGap: window.innerHeight - box.bottom,
        left: box.left,
        rightGap: window.innerWidth - box.right,
        targets,
      };
    });
    expect(geometry.left).toBeGreaterThanOrEqual(8);
    expect(geometry.rightGap).toBeGreaterThanOrEqual(8);
    expect(geometry.bottomGap).toBeGreaterThanOrEqual(8);
    expect(Math.min(...geometry.targets.map((target) => target.height))).toBeGreaterThanOrEqual(44);
    expect(Math.min(...geometry.targets.map((target) => target.width))).toBeGreaterThanOrEqual(44);

    const frequentMotion = await action.evaluate((button) => {
      const root = getComputedStyle(document.documentElement);
      const response = getComputedStyle(button, '::after');
      const durationMs = (value: string) =>
        value.trim().endsWith('ms') ? Number.parseFloat(value) : Number.parseFloat(value) * 1_000;
      return {
        press: durationMs(root.getPropertyValue('--motion-press')),
        state: durationMs(root.getPropertyValue('--motion-state')),
        transitions: response.transitionDuration,
      };
    });
    expect(frequentMotion).toEqual({
      press: 120,
      state: 180,
      transitions: '0.18s, 0.18s',
    });

    if (capture && viewport.width === 390) {
      await page.screenshot({ path: `${screenshotRoot}/today-mobile-web-390-light.png` });
    }
  }

  await page.evaluate(() => {
    document.documentElement.dataset.yfcKeyboard = 'visible';
  });
  await expect(page.locator('#appBottomNav')).toHaveCSS('visibility', 'hidden');
  await page.evaluate(() => {
    delete document.documentElement.dataset.yfcKeyboard;
  });
  await expect(page.locator('#appBottomNav')).toHaveCSS('visibility', 'visible');

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app?section=today');
  const desktopNavigation = page.locator('#appBottomNav');
  await expect(desktopNavigation).toHaveCSS('width', '220px');
  await expect(desktopNavigation).toHaveCSS('border-radius', '0px');
  await page.getByRole('button', { name: 'Быстро добавить' }).click();
  await page
    .getByRole('dialog', { name: 'Что добавить?' })
    .getByRole('link', { name: 'Кардио', exact: true })
    .click();
  const cardioFieldTops = await page.locator('.cardio-form__core').evaluate((form) => {
    const top = (selector: string) =>
      form.querySelector<HTMLElement>(selector)!.getBoundingClientRect().top;
    return {
      activity: top('#cardio-activity-new'),
      duration: top('#cardio-duration-new'),
      scheduledAt: top('#cardio-scheduled-new'),
    };
  });
  expect(Math.abs(cardioFieldTops.activity - cardioFieldTops.duration)).toBeLessThanOrEqual(1);
  expect(cardioFieldTops.scheduledAt).toBeGreaterThanOrEqual(cardioFieldTops.activity);
  if (capture) {
    await page.locator('.cardio-log').screenshot({
      path: `${screenshotRoot}/today-desktop-cardio-1440-light.png`,
    });
    await page.screenshot({
      path: `${screenshotRoot}/today-desktop-1440-light.png`,
      fullPage: true,
    });
  }
});

test('rest-day action stays clear without decorative artwork', async ({ page }) => {
  await page.setViewportSize({ width: 430, height: 932 });
  await installPlatformApi(page, { browserSession: true, workoutStatus: 'none' });
  await page.goto('/app?section=today');

  await expect(page.getByRole('heading', { name: 'Сегодня без тренировки' })).toBeVisible();
  const surface = page.locator('.today-workout-spotlight');
  await expect(surface).toHaveClass(/today-workout-spotlight--rest-day/);
  await expect(surface.locator('.ui-semantic-artwork')).toHaveCount(0);
  await expect(surface).toHaveCSS('background-image', 'none');
  await expectNoHorizontalOverflow(page);

  if (capture) {
    await page.screenshot({
      path: `${screenshotRoot}/today-rest-day-mobile-web-430-light.png`,
    });
  }
});

test('frequent current action feedback is interruptible, repeatable and reduced-motion safe', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installPlatformApi(page, { browserSession: true, workoutStatus: 'planned' });
  await page.goto('/app?section=today');
  const action = page.getByRole('button', { name: 'Начать тренировку' });
  await action.evaluate((button) => {
    button.addEventListener('click', (event) => event.stopImmediatePropagation(), true);
  });
  const actionBox = await action.boundingBox();
  expect(actionBox).not.toBeNull();
  await page.mouse.move(actionBox!.x + actionBox!.width / 2, actionBox!.y + actionBox!.height / 2);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    await page.mouse.down();
    await expect
      .poll(() =>
        action.evaluate((button) => Number.parseFloat(getComputedStyle(button, '::after').opacity)),
      )
      .toBeGreaterThan(0);
    expect(
      await action.evaluate((button) => getComputedStyle(button, '::after').transform),
    ).not.toBe('none');
    if (capture && attempt === 0) {
      await page.screenshot({
        path: `${screenshotRoot}/today-frequent-full-390-light-pressed.png`,
      });
    }
    await page.mouse.up();
    await action.evaluate(async (button) => {
      await Promise.all(
        button.getAnimations({ subtree: true }).map((animation) => animation.finished),
      );
    });
    expect(await action.evaluate((button) => button.getAnimations({ subtree: true }).length)).toBe(
      0,
    );
  }
  await expect(page.getByRole('heading', { name: 'Тренировка завершена' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Силовая база' })).toBeVisible();

  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/app?section=today');
  const reducedAction = page.getByRole('button', { name: 'Начать тренировку' });
  await reducedAction.evaluate((button) => {
    button.addEventListener('click', (event) => event.stopImmediatePropagation(), true);
  });
  const reducedBox = await reducedAction.boundingBox();
  expect(reducedBox).not.toBeNull();
  await page.mouse.move(
    reducedBox!.x + reducedBox!.width / 2,
    reducedBox!.y + reducedBox!.height / 2,
  );
  await page.mouse.down();
  await expect
    .poll(() =>
      reducedAction.evaluate((button) =>
        Number.parseFloat(getComputedStyle(button, '::after').opacity),
      ),
    )
    .toBeGreaterThan(0);
  const reducedTransform = await reducedAction.evaluate((button) => {
    const value = getComputedStyle(button, '::after').transform;
    const matrix = value === 'none' ? new DOMMatrix() : new DOMMatrix(value);
    return { scaleX: matrix.a, scaleY: matrix.d, translateX: matrix.e, translateY: matrix.f };
  });
  expect(reducedTransform).toEqual({ scaleX: 1, scaleY: 1, translateX: 0, translateY: 0 });
  if (capture) {
    await page.screenshot({
      path: `${screenshotRoot}/today-frequent-reduced-390-dark-pressed.png`,
    });
  }
  await page.mouse.up();
  await reducedAction.evaluate(async (button) => {
    await Promise.all(
      button.getAnimations({ subtree: true }).map((animation) => animation.finished),
    );
  });
  expect(
    await reducedAction.evaluate((button) => button.getAnimations({ subtree: true }).length),
  ).toBe(0);
});

test('body trend keeps smooth truthful geometry, area fill and measurement alternative', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installPlatformApi(page, {
    browserSession: true,
    measurementHistory: 'many',
    workoutStatus: 'completed',
  });
  await page.goto('/app?section=progress&progress_view=body');
  const body = page.getByRole('region', { name: 'Тело', exact: true });
  const insight = body.locator('.progress-trend-panel').first();
  await insight.scrollIntoViewIfNeeded();
  const chart = insight.locator('.data-viz-chart');
  await expect(chart).toBeVisible();
  await expect(chart.locator('.data-viz-chart__area')).toHaveCount(1);
  await expect(chart.getByRole('table', { name: /Вес/ })).toBeAttached();
  const lineContract = await chart.locator('.data-viz-chart__actual').evaluate((line) => ({
    caps: getComputedStyle(line).strokeLinecap,
    joins: getComputedStyle(line).strokeLinejoin,
    path: line.getAttribute('d'),
    width: Number.parseFloat(getComputedStyle(line).strokeWidth),
  }));
  expect(lineContract.caps).toBe('round');
  expect(lineContract.joins).toBe('round');
  expect(lineContract.path).toContain(' C ');
  expect(lineContract.width).toBeGreaterThanOrEqual(2.5);
  const areaOpacity = await chart
    .locator('.data-viz-chart__area-start')
    .evaluate((stop) => Number.parseFloat(getComputedStyle(stop).stopOpacity));
  expect(areaOpacity).toBeGreaterThanOrEqual(0.28);
  await expect(chart).toHaveAttribute('data-motion-phase', 'idle');
  await expectNoHorizontalOverflow(page);
  await expectNoOverlap(chart, page.locator('#appBottomNav'));
  if (capture) {
    await page.screenshot({ path: `${screenshotRoot}/progress-mobile-web-390-light-chart.png` });
  }

  const measurementHistory = page.locator('.measurement-history');
  await page.locator('.progress-measurement-editor > summary').click();
  await measurementHistory.scrollIntoViewIfNeeded();
  await expect(measurementHistory).toBeVisible();
  await expectNoOverlap(
    measurementHistory.locator('.measurement-history__row').last(),
    page.locator('#appBottomNav'),
  );
  if (capture) {
    await page.screenshot({
      path: `${screenshotRoot}/progress-mobile-web-390-light-measurements.png`,
    });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/app?section=progress&progress_view=body');
  const desktopBody = page.getByRole('region', { name: 'Тело', exact: true });
  const desktopInsight = desktopBody.locator('.progress-trend-panel').first();
  await desktopInsight.scrollIntoViewIfNeeded();
  await expect(desktopInsight.locator('.data-viz-chart__area')).toHaveCount(1);
  if (capture) {
    await page.screenshot({
      path: `${screenshotRoot}/progress-desktop-1440-light.png`,
      fullPage: true,
    });
  }
});

test('mocked TMA dark uses the same chart and safe-area floating dock', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installTelegramHarness(page, {
    colorScheme: 'dark',
    contentSafeAreaInset: { top: 32, right: 0, bottom: 18, left: 0 },
    safeAreaInset: { top: 22, right: 2, bottom: 24, left: 2 },
  });
  await installPlatformApi(page, { measurementHistory: 'many', workoutStatus: 'completed' });
  await page.goto('/app?section=progress&progress_view=body');
  const dock = page.locator('#appBottomNav');
  const body = page.getByRole('region', { name: 'Тело', exact: true });
  const insight = body.locator('.progress-trend-panel').first();
  await insight.scrollIntoViewIfNeeded();
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'dark');
  await expect(insight.locator('.data-viz-chart__area')).toHaveCount(1);
  await expect(insight.getByRole('table', { name: /Вес/ })).toBeAttached();
  await expectNoOverlap(insight.locator('.data-viz-chart'), dock);
  const dockBottomGap = await dock.evaluate(
    (element) => window.innerHeight - element.getBoundingClientRect().bottom,
  );
  expect(dockBottomGap).toBeGreaterThanOrEqual(24);

  await page.evaluate(() => {
    const harness = (window as PulseLabWindow).__yfcTmaHarness;
    harness?.safeArea({ top: 26, right: 4, bottom: 28, left: 4 });
    harness?.contentSafeArea({ top: 36, right: 0, bottom: 20, left: 0 });
  });
  await expect
    .poll(() => dock.evaluate((element) => getComputedStyle(element).bottom))
    .toBe('40px');
  await expect(insight.locator('.data-viz-chart')).toHaveAttribute('data-motion-phase', 'idle');
  await expectNoHorizontalOverflow(page);
  if (capture) {
    await page.screenshot({ path: `${screenshotRoot}/progress-mocked-tma-390-dark.png` });
  }
});

test('full Pulse completion motion exposes facts immediately and settles within its budget', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    const lab: PulseLabState = {
      cls: 0,
      frameGaps: [],
      longTasks: [],
      recording: false,
      frames: [],
      events: [],
    };
    for (const kind of ['pointerdown', 'pointerup', 'click', 'focusin', 'scroll']) {
      document.addEventListener(
        kind,
        (event) => {
          if (lab.recording)
            lab.events.push([
              kind,
              performance.now(),
              (event.target as HTMLElement | null)?.tagName ?? 'document',
            ]);
        },
        true,
      );
    }
    (window as PulseLabWindow).__pulseLab = lab;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!(entry as PerformanceEntry & { hadRecentInput?: boolean }).hadRecentInput) {
          lab.cls += (entry as PerformanceEntry & { value?: number }).value ?? 0;
        }
      }
    }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((list) => {
      lab.longTasks.push(...list.getEntries().map((entry) => entry.duration));
    }).observe({ type: 'longtask', buffered: true });
    let previous: number | null = null;
    const frame = (timestamp: number) => {
      if (!lab.recording) {
        previous = null;
        requestAnimationFrame(frame);
        return;
      }
      if (previous != null) {
        lab.frameGaps.push(timestamp - previous);
        lab.frames.push([timestamp, timestamp - previous]);
      }
      previous = timestamp;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  await installPlatformApi(page, { browserSession: true, workoutStatus: 'planned' });
  await page.goto('/app?section=today');
  await page.getByRole('button', { name: 'Начать тренировку' }).click();
  const valuesPatch = waitForSetPatch(page, 201, false);
  await page.getByRole('spinbutton', { name: 'Повторы, Приседания, подход 1' }).fill('8');
  await page.getByLabel('Вес, Приседания, подход 1').fill('40');
  await valuesPatch;
  await Promise.all([
    waitForSetPatch(page, 201, true),
    page.getByRole('button', { name: 'Завершить: Приседания, подход 1' }).click(),
  ]);
  await expect(page.getByText('Синхронизировано')).toBeVisible();
  const idleLab = await page.evaluate(async () => {
    const lab = (window as PulseLabWindow).__pulseLab!;
    lab.frameGaps = [];
    lab.frames = [];
    lab.events = [];
    lab.recording = true;
    await new Promise<void>((resolve) => window.setTimeout(resolve, 700));
    lab.recording = false;
    return { gaps: lab.frameGaps };
  });
  const idleSorted = [...idleLab.gaps].sort((left, right) => left - right);
  console.log(
    'PULSE_IDLE_DIAGNOSTIC',
    JSON.stringify({
      count: idleSorted.length,
      p95: idleSorted[Math.floor(idleSorted.length * 0.95)] ?? null,
    }),
  );
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  if (process.env.PULSE_DIAGNOSTIC_VARIANT === 'composited') {
    await page.addStyleTag({
      content:
        '.workout-completion > :not(.workout-completion__immediate-actions), .workout-completion__facts > div { will-change: transform, opacity; backface-visibility: hidden; }',
    });
  } else if (process.env.PULSE_DIAGNOSTIC_VARIANT === 'composited-auto') {
    await page.addStyleTag({
      content:
        '.workout-completion > :not(.workout-completion__immediate-actions), .workout-completion__facts > div { will-change: transform, opacity; backface-visibility: hidden; } .workout-completion > :not(.workout-completion__hero):not(.workout-completion__facts):not(.workout-completion__immediate-actions) { content-visibility: auto; contain-intrinsic-size: auto 200px; }',
    });
  } else if (process.env.PULSE_DIAGNOSTIC_VARIANT === 'content-auto') {
    await page.addStyleTag({
      content:
        '.workout-completion > :not(.workout-completion__hero):not(.workout-completion__facts):not(.workout-completion__immediate-actions) { content-visibility: auto; contain-intrinsic-size: auto 200px; }',
    });
  } else if (process.env.PULSE_DIAGNOSTIC_VARIANT === 'minimal') {
    await page.addStyleTag({
      content:
        '.workout-completion > :not(.workout-completion__hero):not(.workout-completion__facts):not(.workout-completion__immediate-actions) { display: none !important; }',
    });
  } else if (process.env.PULSE_DIAGNOSTIC_VARIANT === 'paused') {
    await page.addStyleTag({
      content:
        ".workout-completion[data-motion-phase='enter'], .workout-completion[data-motion-phase='enter'] * { animation-play-state: paused !important; }",
    });
  } else if (process.env.PULSE_DIAGNOSTIC_VARIANT === 'surface') {
    await page.addStyleTag({
      content:
        ".workout-completion[data-motion-phase='enter'] > :not(.workout-completion__immediate-actions) { animation: none !important; }",
    });
  } else if (process.env.PULSE_DIAGNOSTIC_VARIANT === 'facts') {
    await page.addStyleTag({
      content:
        ".workout-completion[data-motion-phase='enter'] .workout-completion__facts > div { animation: none !important; }",
    });
  }
  await page.evaluate(() => {
    const lab = (window as PulseLabWindow).__pulseLab!;
    lab.cls = 0;
    lab.frameGaps = [];
    lab.longTasks = [];
    lab.frames = [];
    lab.events = [];
    lab.recording = true;
  });
  await page.getByRole('button', { name: 'Завершить тренировку' }).click();

  const completion = page.locator('.workout-completion');
  await expect(completion).toHaveAttribute('data-motion-phase', 'enter');
  if (process.env.PULSE_DIAGNOSTIC_VARIANT === 'quiet') {
    await expect(completion).toHaveAttribute('data-motion-phase', 'idle', { timeout: 2_000 });
    await page.evaluate(() => {
      (window as PulseLabWindow).__pulseLab!.recording = false;
    });
    const lab = await page.evaluate(() => (window as PulseLabWindow).__pulseLab!);
    const sorted = [...lab.frameGaps].sort((left, right) => left - right);
    const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    console.log(
      'PULSE_EVENT_DIAGNOSTIC',
      JSON.stringify({
        variant: 'quiet',
        p95,
        frames: lab.frames,
        events: lab.events,
        longTasks: lab.longTasks,
      }),
    );
    expect(p95).toBeLessThanOrEqual(34);
    return;
  }
  const durationProbe = () =>
    completion.evaluate((element) =>
      element
        .getAnimations({ subtree: true })
        .map((animation) => Number(animation.effect?.getTiming().duration ?? 0)),
    );
  let durations: number[];
  if (process.env.PULSE_DIAGNOSTIC_VARIANT === 'parallel') {
    const results = await Promise.all([
      expect(page.getByRole('heading', { name: 'Тренировка завершена' })).toBeVisible(),
      expect(page.getByText('1 ч')).toBeVisible(),
      expect(page.getByText('1', { exact: true }).first()).toBeVisible(),
      durationProbe(),
    ]);
    durations = results[3];
  } else {
    await expect(page.getByRole('heading', { name: 'Тренировка завершена' })).toBeVisible();
    await expect(page.getByText('1 ч')).toBeVisible();
    await expect(page.getByText('1', { exact: true }).first()).toBeVisible();
    durations = await durationProbe();
  }
  expect(durations.length).toBeGreaterThanOrEqual(3);
  expect(Math.max(...durations)).toBeLessThanOrEqual(760);

  if (capture) {
    await completion.locator('.workout-completion__hero').scrollIntoViewIfNeeded();
    await completion.evaluate((element) => {
      element.getAnimations({ subtree: true }).forEach((animation) => {
        animation.pause();
        animation.currentTime = 180;
      });
    });
    await page.screenshot({ path: `${screenshotRoot}/completion-full-390-light-180ms.png` });
    await completion.evaluate((element) => {
      element.getAnimations({ subtree: true }).forEach((animation) => animation.play());
    });
  }

  await expect(completion).toHaveAttribute('data-motion-phase', 'idle', { timeout: 2_000 });
  await page.evaluate(() => {
    (window as PulseLabWindow).__pulseLab!.recording = false;
  });
  const lab = await page.evaluate(() => (window as PulseLabWindow).__pulseLab!);
  const sortedFrameGaps = [...lab.frameGaps].sort((left, right) => left - right);
  const p95FrameGap = sortedFrameGaps[Math.floor(sortedFrameGaps.length * 0.95)] ?? 0;
  expect(lab.longTasks).toEqual([]);
  expect(lab.cls).toBeLessThanOrEqual(0.01);
  console.log(
    'PULSE_EVENT_DIAGNOSTIC',
    JSON.stringify({
      variant: process.env.PULSE_DIAGNOSTIC_VARIANT ?? 'baseline',
      p95: p95FrameGap,
      frames: lab.frames,
      events: lab.events,
      longTasks: lab.longTasks,
    }),
  );
  expect(p95FrameGap).toBeLessThanOrEqual(34);
  await expect(completion.locator('.ui-semantic-artwork')).toHaveCount(0);
  await expect(completion.locator('.workout-completion__hero')).toHaveCSS(
    'background-image',
    'none',
  );
  await expect(completion.locator('.workout-completion__check')).toBeVisible();
  if (capture) {
    await page.screenshot({ path: `${screenshotRoot}/completion-full-390-light-final.png` });
  }
});

test('reduced motion keeps completion confirmation and final values without travel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await installPlatformApi(page, { browserSession: true, workoutStatus: 'planned' });
  const completion = await completeWorkout(page);
  await expect(completion).toHaveAttribute('data-motion-phase', 'idle');
  await expect(page.getByRole('heading', { name: 'Тренировка завершена' })).toBeVisible();
  await expect(page.getByText(/максимальный вес 40 кг/)).toBeVisible();
  const finalState = await completion.evaluate((element) => ({
    animations: element.getAnimations({ subtree: true }).length,
    artworkCount: element.querySelectorAll('.ui-semantic-artwork').length,
    boundary: getComputedStyle(element.querySelector<HTMLElement>('.workout-completion__hero')!)
      .borderLeftColor,
  }));
  expect(finalState.animations).toBe(0);
  expect(finalState.artworkCount).toBe(0);
  expect(finalState.boundary).not.toBe('rgba(0, 0, 0, 0)');
  await expectNoHorizontalOverflow(page);
  if (capture) {
    await completion.locator('.workout-completion__hero').scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${screenshotRoot}/completion-reduced-390-dark.png` });
  }
});

test('#985 finish can be skipped with the keyboard and is not replayed on reload', async ({
  page,
}) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const server = await installPlatformApi(page, { browserSession: true, workoutStatus: 'planned' });
  const completion = await completeWorkout(page);
  await expect(completion).toHaveAttribute('data-motion-phase', 'enter');
  await expect(completion.getByRole('heading', { name: 'Тренировка завершена' })).toBeInViewport();
  await expect(completion.getByText('1 ч')).toBeInViewport();
  await expect(completion.getByText('1 ч')).toBeVisible();
  await expect(completion.getByText(/максимальный вес 40 кг/)).toBeVisible();
  const skip = completion.getByRole('button', { name: 'Показать сразу' });
  await skip.focus();
  await skip.press('Enter');
  await expect(completion).toHaveAttribute('data-motion-phase', 'idle');
  await expect(completion.getByRole('heading', { name: 'Тренировка завершена' })).toBeFocused();
  expect(server.finishCalls()).toBe(1);

  await page.reload();
  await expect(completion).toBeVisible();
  await expect(completion).toHaveAttribute('data-motion-phase', 'idle');
  await expect(completion.locator('.workout-completion__skip')).toBeHidden();
  expect(server.finishCalls()).toBe(1);
});

test('#985 finish stops when backgrounded and does not replay on resume', async ({ page }) => {
  await installPlatformApi(page, { browserSession: true, workoutStatus: 'planned' });
  const completion = await completeWorkout(page);
  await expect(completion).toHaveAttribute('data-motion-phase', 'enter');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(completion).toHaveAttribute('data-motion-phase', 'idle');
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(completion).toHaveAttribute('data-motion-phase', 'idle');
  await expect(completion.getByText('1 ч')).toBeVisible();
});
