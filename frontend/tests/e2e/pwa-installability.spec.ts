import { expect, test, type Page } from '@playwright/test';

test.use({ serviceWorkers: 'allow' });

async function waitForPwaController(page: Page, timeout = 10_000) {
  const deadline = Date.now() + timeout;
  const remaining = () => Math.max(1, deadline - Date.now());
  await page.waitForFunction(
    async () => {
      const registration = await navigator.serviceWorker.ready;
      return (
        registration.active?.state === 'activated' &&
        registration.active.scriptURL === new URL('/sw.js', location.origin).href
      );
    },
    undefined,
    { timeout: remaining() },
  );
  if (!(await page.evaluate(() => Boolean(navigator.serviceWorker.controller)))) {
    await page.reload({ timeout: remaining() });
  }
  await page.waitForFunction(
    () => navigator.serviceWorker.controller?.scriptURL === new URL('/sw.js', location.origin).href,
    undefined,
    { timeout: remaining() },
  );
}

test('serves the install manifest, canonical icons and service worker contract', async ({
  page,
  request,
}) => {
  const manifestResponse = await request.get('/manifest.webmanifest');
  expect(manifestResponse.ok()).toBe(true);
  expect(manifestResponse.headers()['content-type']).toContain('application/manifest+json');
  expect(manifestResponse.headers()['cache-control']).toMatch(/no-store|no-cache/);

  const manifest = await manifestResponse.json();
  expect(manifest).toMatchObject({
    id: '/app',
    start_url: '/app?source=pwa',
    scope: '/',
    display: 'standalone',
    lang: 'ru',
  });
  expect(manifest.shortcuts).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: 'Сегодня',
        url: '/app?section=today&source=pwa-shortcut',
      }),
      expect.objectContaining({
        name: 'Тренировка',
        url: '/app?section=today&source=pwa-shortcut',
      }),
      expect.objectContaining({
        name: 'Добавить еду',
        url: '/app?section=nutrition&quick_add=food&source=pwa-shortcut',
      }),
    ]),
  );
  expect(manifest.icons).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ src: '/assets/brand/pwa-icon.svg', purpose: 'any' }),
      expect.objectContaining({ src: '/assets/brand/pwa-icon-maskable.svg', purpose: 'maskable' }),
    ]),
  );

  for (const iconPath of [
    '/assets/brand/pwa-icon.svg',
    '/assets/brand/pwa-icon-maskable.svg',
    '/assets/brand/apple-touch-icon.png',
  ]) {
    const iconResponse = await request.get(iconPath);
    expect(iconResponse.ok()).toBe(true);
  }

  const serviceWorkerResponse = await request.get('/sw.js');
  expect(serviceWorkerResponse.ok()).toBe(true);
  expect(serviceWorkerResponse.headers()['content-type']).toContain('javascript');
  expect(serviceWorkerResponse.headers()['cache-control']).toMatch(/no-store|no-cache/);
  const serviceWorkerSource = await serviceWorkerResponse.text();
  expect(serviceWorkerSource).toContain("url.pathname.startsWith('/api/')");
  expect(serviceWorkerSource).toContain("url.pathname.startsWith('/static/')");
  expect(serviceWorkerSource).toContain("assetPath.startsWith('brand/')");
  expect(serviceWorkerSource).toContain("assetPath.startsWith('providers/')");
  expect(serviceWorkerSource).toContain("assetPath.startsWith('marketing/')");
  expect(serviceWorkerSource).toContain("assetPath.startsWith('product/')");
  expect(serviceWorkerSource).toContain('if (event.origin !== self.location.origin) return;');
  expect(serviceWorkerSource).toContain("self.addEventListener('push'");
  expect(serviceWorkerSource).toContain("self.addEventListener('notificationclick'");
  expect(serviceWorkerSource).toContain(
    "PUSH_NOTIFICATION_PATH = '/app?section=profile#profile-notifications'",
  );
  expect(serviceWorkerSource).toContain('PUSH_NOTIFICATION_BODY');
  expect(serviceWorkerSource).toContain('private notification details are loaded only');

  await page.goto('/');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  );
  await waitForPwaController(page);
  await page.reload();
  await waitForPwaController(page);
  const reopened = await page.context().newPage();
  await reopened.goto('/');
  await waitForPwaController(reopened);
  await reopened.close();

  const cacheKeys = await page.evaluate(async () => {
    const names = await caches.keys();
    const keys: string[] = [];
    for (const name of names.filter((item) => item.startsWith('yfc-pwa-'))) {
      const cache = await caches.open(name);
      keys.push(...(await cache.keys()).map((request) => request.url));
    }
    return keys;
  });
  expect(cacheKeys.every((key) => !new URL(key).pathname.startsWith('/api/'))).toBe(true);
});

test('rejects a page without an active service worker', async ({ page }) => {
  await page.goto('/manifest.webmanifest');
  expect(await page.evaluate(() => navigator.serviceWorker.getRegistrations())).toHaveLength(0);
  await expect(waitForPwaController(page, 1_000)).rejects.toThrow(/Timeout/);
});

test('rejects a different active service worker', async ({ page }) => {
  await page.goto('/manifest.webmanifest');
  const activeScript = await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js?unexpected', { scope: '/' });
    return (await navigator.serviceWorker.ready).active?.scriptURL;
  });
  expect(new URL(activeScript!).search).toBe('?unexpected');
  await expect(waitForPwaController(page, 1_000)).rejects.toThrow(/Timeout/);
});
