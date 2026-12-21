import { writeFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';
for (const [surface, url, selector] of [
  ['today', '/app?section=today', '.today-pulse-action'],
  ['progress', '/app?section=progress&progress_view=training', '.progress-fact-strip'],
  ['coach', '/coach?tab=tools&tool=invitations', '.coach-invite-panel'],
] as const) {
  test('component boundary ' + surface, async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
    await installPlatformApi(page, { browserSession: true, trainerActive: surface === 'coach' });
    const paths: string[] = [];
    page.on('request', (req) => {
      const path = new URL(req.url()).pathname;
      if (path.startsWith('/api/')) paths.push(req.method() + ' ' + path);
    });
    await page.goto(url);
    await expect(page.locator(selector).first()).toBeVisible();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await expect(page).toHaveURL(new RegExp(new URL(url, page.url()).pathname));
    const endpoint = {
      coach: '/coach/clients',
      today: '/workouts/today',
      progress: '/workouts/progress/training-analytics',
    }[surface];
    await expect
      .poll(() => paths.filter((path) => path === 'GET /api/v1' + endpoint).length)
      .toBe(1);
    expect(paths.filter((path) => path.startsWith('GET /api/v1/coach/')).length > 0).toBe(
      surface === 'coach',
    );
    await page.screenshot({ path: info.outputPath('view.png'), fullPage: true });
    writeFileSync(info.outputPath('requests.json'), JSON.stringify(paths.sort()));
  });
}
