import { test, expect } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';
import { installTelegramHarness } from './fixtures/mobile-tma';

for (const theme of ['dark', 'light'] as const) {
  for (const telegram of [true, false]) {
    test(
      'Интервальное кардио ' + theme + (telegram ? ' Telegram' : ' Web'),
      async ({ page }, info) => {
        await page.setViewportSize(
          telegram ? { width: 393, height: 844 } : { width: 1440, height: 900 },
        );
        await page.clock.setFixedTime(new Date('2026-09-06T12:00:00+03:00'));
        await page.addInitScript((t) => localStorage.setItem('app-theme', t), theme);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        if (telegram)
          await installTelegramHarness(page, {
            colorScheme: theme,
            viewportHeight: 844,
            viewportStableHeight: 844,
          });
        const api = await installPlatformApi(page, {
          browserSession: !telegram,
          fixedDate: '2026-09-06',
          cardioState: 'empty',
        });
        let library = { revision: 0, templates: [] };
        await page.route('**/api/v1/workouts/cardio-templates', async (route) => {
          if (route.request().method() === 'PUT') {
            const body = route.request().postDataJSON();
            expect(body.revision).toBe(library.revision);
            library = { revision: library.revision + 1, templates: body.templates };
          }
          await route.fulfill({ json: library });
        });
        await page.goto('/app?section=today&cardio=1');
        const button = (name: string) => page.getByRole('button', { name, exact: true });
        const timer = page.getByRole('region', { name: 'Интервальное кардио' });
        await button('Интервальное кардио').click();
        await expect(timer).toBeVisible();
        const capture = async (name: string) => {
          await expect
            .poll(() => timer.evaluate((el) => el.scrollWidth <= el.clientWidth))
            .toBe(true);
          await timer.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' });
        };
        await timer.getByLabel('Круги').fill('4');
        await timer.getByLabel('Работа, с').fill('60');
        await timer.getByLabel('Отдых, с').fill('30');
        await timer.getByText('Этапы и сигналы').click();
        await timer.getByLabel('Разминка, с').fill('120');
        await timer.getByLabel('Заминка, с').fill('60');
        await timer.getByLabel('Отдых после последнего круга').uncheck();
        await expect(timer.getByText('Всего 08:30')).toBeVisible();
        await capture('setup');
        const action = (name: string) => timer.getByRole('button', { name, exact: true }).click();
        await action('В шаблоны');
        await timer.getByLabel('Название').fill('Утренний бег');
        await timer.getByLabel('Избранное').check();
        await capture('create');
        await action('Сохранить');
        await expect(timer.getByText('Утренний бег')).toBeVisible();
        await capture('library');
        await action('Изменить');
        await capture('edit');
        await action('Сохранить');
        await action('Отмена');
        const favorite = page.locator('.interval-panel').filter({ hasText: 'Утренний бег' });
        await favorite.screenshot({ path: info.outputPath('favorite.png') });
        await favorite.getByRole('button', { name: 'Начать занятие' }).click();
        await expect(timer.getByText('Разминка', { exact: true })).toBeVisible();
        await capture('warmup');
        await action('Отмена');
        await button('Мои шаблоны').click();
        await action('Удалить');
        await capture('delete');
        await action('Удалить');
        await expect(timer.getByText(/Сохраните интервалы/)).toBeVisible();
        await action('Отмена');
        await button('Интервальное кардио').click();
        await timer.getByLabel('Работа, с').fill('0');
        await expect(timer.getByRole('button', { name: 'Начать' })).toBeDisabled();
        await timer.getByLabel('Работа, с').fill('30');
        await timer.getByRole('button', { name: 'Начать' }).click();
        await expect(timer.getByRole('button', { name: 'Пауза' })).toBeVisible();
        await capture('work');
        await expect(timer.getByRole('button', { name: 'Завершить' })).toBeEnabled();
        await timer.getByRole('button', { name: 'Пауза' }).click();
        await expect(timer.getByRole('button', { name: 'Продолжить' })).toBeVisible();
        await capture('paused');
        await page.reload();
        await expect(timer.getByRole('button', { name: 'Продолжить' })).toBeVisible();
        await capture('restored');
        await timer.getByRole('button', { name: 'Продолжить' }).click();
        api.failNextCardioSave();
        const submitted = () =>
          page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/workouts/cardio'));
        await timer.getByRole('button', { name: 'Завершить' }).click();
        await expect(timer.getByText('Итог занятия')).toBeVisible();
        await capture('summary');
        const first = submitted();
        await timer.getByRole('button', { name: 'Сохранить' }).click();
        const payload = (await first).postDataJSON();
        expect(payload.interval_seconds[0]).toBeGreaterThan(0);
        expect(payload.interval_seconds[0]).toBeLessThan(30);
        await expect(timer.getByRole('alert')).toBeVisible();
        await capture('retry');
        await page.route(
          '**/api/v1/workouts/cardio',
          async (route) => {
            if (route.request().method() !== 'POST') return route.fallback();
            await route.fulfill({ status: 409, json: { detail: 'Конфликт' } });
          },
          { times: 1 },
        );
        await timer.getByRole('button', { name: 'Сохранить' }).click();
        await expect(timer.getByRole('alert')).toContainText('Уже сохранены другие интервалы');
        await page.reload();
        await expect(timer.getByRole('button', { name: 'Сохранить' })).toBeVisible();
        const second = submitted();
        await timer.getByRole('button', { name: 'Сохранить' }).click();
        expect((await second).postDataJSON()).toEqual(payload);
        await expect(page.getByText(/Этапы по порядку/).first()).toBeVisible();
        await page
          .locator('.cardio-session-row')
          .first()
          .screenshot({ path: info.outputPath('logged.png') });
        await button('Интервальное кардио').click();
        await timer.getByLabel('Работа, с').fill('1');
        await timer.getByRole('button', { name: 'Начать' }).click();
        await expect(timer.getByText('Отдых · 1 из 3')).toBeVisible();
        await capture('rest');
        await timer.getByRole('button', { name: 'Отмена' }).click();
        expect(api.cardioSaveCalls()).toBe(2);
      },
    );
  }
}

test('Пауза переживает закрытие вкладки, устаревшая вкладка не отменяет продолжение', async ({
  context,
}) => {
  async function visit() {
    const page = await context.newPage();
    await installPlatformApi(page, {
      browserSession: true,
      fixedDate: '2026-09-06',
      cardioState: 'empty',
    });
    await page.goto('/app?section=today&cardio=1');
    return page;
  }
  const first = await visit();
  await first.getByRole('button', { name: 'Интервальное кардио', exact: true }).click();
  const region = (page: typeof first) => page.getByRole('region', { name: 'Интервальное кардио' });
  await region(first).getByRole('button', { name: 'Начать', exact: true }).click();
  await region(first).getByRole('button', { name: 'Пауза' }).click();
  await expect(region(first).getByRole('button', { name: 'Продолжить' })).toBeVisible();
  await first.close();
  const next = await visit();
  const stale = await visit();
  await expect(region(stale).getByRole('button', { name: 'Продолжить' })).toBeVisible();
  await region(next).getByRole('button', { name: 'Продолжить' }).click();
  await expect(region(next).getByRole('button', { name: 'Пауза' })).toBeVisible();
  await region(stale).getByRole('button', { name: 'Отмена' }).click();
  await expect(region(stale).getByRole('alert')).toContainText('другой вкладке');
  await next.reload();
  await expect(region(next).getByRole('button', { name: 'Пауза' })).toBeVisible();
});

for (const concurrent of [false, true])
  test(
    'successful interval save after quota failure, concurrent change ' + concurrent,
    async ({ page, context }) => {
      await installPlatformApi(page, { browserSession: true });
      await page.goto('/app?section=today&cardio=1');
      const timer = page.getByRole('region', { name: 'Интервальное кардио' });
      await page.getByRole('button', { name: 'Интервальное кардио', exact: true }).click();
      await timer.getByRole('button', { name: 'Начать', exact: true }).click();
      const finish = timer.getByRole('button', { name: 'Завершить' });
      await expect(finish).toBeEnabled();
      const stored = () =>
        page.evaluate(() =>
          Object.keys(localStorage).some((k) => k.startsWith('yfc:cardio:interval:v2:')),
        );
      expect(await stored()).toBe(true);
      await page.evaluate(() => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function (key, value) {
          if (key.startsWith('yfc:cardio:interval:v2:'))
            throw new DOMException('quota', 'QuotaExceededError');
          return original.call(this, key, value);
        };
      });
      const other = concurrent ? await context.newPage() : null;
      if (other) await other.goto('/favicon.ico');
      let posts = 0;
      await page.route('**/api/v1/workouts/cardio', async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        if (other)
          await other.evaluate(() => {
            const key = Object.keys(localStorage).find((k) =>
              k.startsWith('yfc:cardio:interval:v2:'),
            )!;
            const draft = JSON.parse(localStorage.getItem(key)!);
            localStorage.setItem(
              key,
              JSON.stringify({ ...draft, id: 'other-tab', since: null, accumulated: 2000 }),
            );
          });
        posts++;
        return route.fulfill({ status: 201, json: { id: 123 } });
      });
      const refreshed = page.waitForRequest(
        (r) => r.method() === 'GET' && r.url().includes('/workouts/cardio?'),
        { timeout: 8000 },
      );
      await finish.click();
      expect(posts).toBe(0);
      await timer.getByRole('button', { name: 'Сохранить' }).click();
      await refreshed;
      if (other) {
        await expect(timer.getByRole('alert').filter({ hasText: 'другой вкладке' })).toBeVisible();
        await expect(timer.getByRole('button', { name: 'Продолжить' })).toBeVisible();
      } else await expect(timer).toBeHidden();
      expect(await stored()).toBe(concurrent);
      expect(posts).toBe(1);
    },
  );
