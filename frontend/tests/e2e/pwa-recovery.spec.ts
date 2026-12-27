import { createServer, connect, type Socket } from 'node:net';
import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'allow', viewport: { width: 390, height: 844 } });

// WebKit's emulated offline state can outlive the page in a service worker.
// Cut the origin connection itself, including existing keep-alive sockets.
for (const standalone of [false, true]) {
  test(
    'cold shell recovers after transport loss ' + (standalone ? 'standalone' : 'web'),
    async ({ context, page, baseURL }) => {
      const upstream = new URL(baseURL!);
      expect(['127.0.0.1', 'localhost']).toContain(upstream.hostname);
      expect(upstream.protocol).toBe('http:');
      const sockets = new Set<Socket>();
      let down = false;
      let rejected = 0;
      const proxy = createServer((socket) => {
        if (down) {
          rejected++;
          socket.destroy();
          return;
        }
        const remote = connect(Number(upstream.port), '127.0.0.1');
        sockets.add(socket);
        socket.on('error', () => socket.destroy());
        remote.on('error', () => remote.destroy());
        socket.on('close', () => {
          sockets.delete(socket);
          remote.destroy();
        });
        remote.on('close', () => socket.destroy());
        socket.pipe(remote).pipe(socket);
      });
      await new Promise<void>((resolve, reject) => {
        proxy.once('error', reject);
        proxy.listen(0, '127.0.0.1', resolve);
      });
      try {
        const address = proxy.address();
        if (!address || typeof address === 'string') throw new Error('No loopback listener');
        const origin = 'http://127.0.0.1:' + address.port;
        if (standalone)
          await context.addInitScript(() => {
            const match = window.matchMedia.bind(window);
            window.matchMedia = (q) =>
              q === '(display-mode: standalone)' ? match('all') : match(q);
          });
        // Register without warming the browser's entry JS or CSS cache.
        await page.goto(origin + '/sw.js');
        await page.evaluate(async () => {
          await navigator.serviceWorker.register('/sw.js', { scope: '/' });
          await navigator.serviceWorker.ready;
        });
        await page.waitForFunction(() => navigator.serviceWorker.controller?.state === 'activated');
        await page.evaluate(() => localStorage.setItem('test-recovery-marker', 'retained'));
        down = true;
        for (const socket of sockets) socket.destroy();
        await page.close();
        const reopened = await context.newPage();
        await reopened.goto(origin + '/app', { waitUntil: 'domcontentloaded' });
        expect(await reopened.evaluate(() => navigator.serviceWorker.controller?.state)).toBe(
          'activated',
        );
        expect(
          await reopened.evaluate(() => matchMedia('(display-mode: standalone)').matches),
        ).toBe(standalone);
        const retry = reopened.getByRole('link', { name: 'Повторить загрузку' });
        await expect(retry).toBeVisible({ timeout: 10000 });
        expect(rejected).toBeGreaterThan(0);

        await retry.click();
        await expect(retry).toBeVisible();
        await reopened.route('**/api/v1/public/config', (route) => route.fulfill({ json: {} }));
        down = false;
        await retry.click();
        await expect(reopened.getByRole('heading', { name: 'Войти и продолжить' })).toBeVisible({
          timeout: 10000,
        });
        await expect(retry).toHaveCount(0);
        expect(await reopened.evaluate(() => localStorage.getItem('test-recovery-marker'))).toBe(
          'retained',
        );
        expect(await reopened.evaluate(() => navigator.serviceWorker.controller?.state)).toBe(
          'activated',
        );
      } finally {
        for (const socket of sockets) socket.destroy();
        proxy.close();
      }
    },
  );
}
