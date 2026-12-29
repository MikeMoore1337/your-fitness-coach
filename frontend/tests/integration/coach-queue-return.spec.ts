// Disposable stack only. Run seed_coach_destinations.py then seed_coach_queue.py.
// playwright test -c tests/integration coach-queue-return.spec.ts --browser chromium (repeat with webkit)
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import type { CoachInbox, CoachInboxItem } from '../../src/shared/api/types';

const inboxPath = '/api/v1/coach/inbox?limit=50';
test.use({ baseURL: 'http://127.0.0.1:18551', serviceWorkers: 'block' });

// Each synthetic trainer uses a separate session. Keep refresh cookies out of
// the browser contexts and reuse the authenticated fixture across viewports.
const tokens = new Map<number, string>();

test.beforeAll(async ({ request }) => {
  for (const trainer of [18557000, 18557001, 18557024, 18550001]) {
    const login = await request.post('/api/v1/auth/dev-login', {
      data: { telegram_user_id: trainer, is_coach: true },
    });
    expect(login.status()).toBe(200);
    tokens.set(trainer, (await login.json()).access_token as string);
  }
});

async function enter(page: Page, request: APIRequestContext, theme: string, trainer: number) {
  const token = tokens.get(trainer)!;
  const response = await request.get(inboxPath, {
    headers: { authorization: `Bearer ${token}` },
  });
  expect(response.status()).toBe(200);
  await page.addInitScript(
    ({ token, theme }) => {
      sessionStorage.setItem('fit_access_token', token);
      localStorage.setItem('app-theme', theme);
    },
    { token, theme },
  );
  await page.goto('/coach?tab=today');
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme);
  await expect(page.getByTestId('coach-inbox')).toBeVisible();
  const { items = [] } = (await response.json()) as CoachInbox;
  return items;
}

// Hit testing catches sticky navigation over an otherwise visible element.
async function exposed(target: Locator) {
  await expect(target).toBeInViewport({ ratio: 0.99 });
  await expect
    .poll(() =>
      target.evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return [rect.top + 2, rect.bottom - 2].every((y) =>
          el.contains(document.elementFromPoint(rect.left + rect.width / 2, y)),
        );
      }),
    )
    .toBe(true);
}

const row = (page: Page, item: CoachInboxItem) =>
  page.getByTestId('coach-inbox').locator(`a[href="${item.destination}"]`);
const top = (control: Locator) => control.evaluate((el) => el.getBoundingClientRect().top);

async function revealed(section: Locator, content: Locator) {
  await expect(section).toHaveJSProperty('open', true);
  const heading = section.locator(':scope > summary');
  await expect(heading).toBeFocused();
  await exposed(heading);
  await exposed(content);
}

for (const width of [393, 1440]) {
  const touch = width === 393;
  for (const theme of ['light', 'dark'] as const) {
    test.describe(`${width} ${theme}`, () => {
      test.use({
        viewport: { width, height: touch ? 852 : 900 },
        hasTouch: touch,
        colorScheme: theme,
      });
      const activate = async (control: Locator) => {
        if (touch) await control.tap();
        else {
          await control.focus();
          await control.press('Enter');
        }
      };
      for (const count of [0, 1, 24]) {
        test(`returns to the filtered queue of ${count} events`, async ({
          page,
          request,
        }, info) => {
          test.setTimeout(90_000);
          const items = await enter(page, request, theme, 18557000 + count);
          expect(items).toHaveLength(count);
          const box = page.getByTestId('coach-inbox');
          const filter = page.locator('#coach-events');
          const rows = box.locator('.coach-inbox__item');
          if (!count) await expect(box.getByText('Новых действий нет')).toBeVisible();
          await filter.selectOption('reviews');
          await expect(rows).toHaveCount(Math.min(count, 6));
          if (!count) {
            await expect(box.getByText('В этом фильтре пусто')).toBeVisible();
            return;
          }
          const index = Math.floor(count / 2);
          if (count === 24) {
            for (const step of [0, 1, 2, 3, 2]) {
              await box.getByLabel('Страница очереди').selectOption(String(step));
              await expect(rows.locator('a')).toHaveCount(6);
              for (const event of items.slice(step * 6, step * 6 + 6))
                await expect(row(page, event)).toBeVisible();
            }
          }
          const item = items[index]!;
          const link = row(page, item);
          const report = page.locator('#coach-client-review-workspace');
          const note = report.locator('.coach-weekly-check-in__note');
          const week = item.evidence?.find((e) => e.label === 'Неделя')?.value;
          await link.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
          const original = await top(link);
          const checkReport = async () => {
            await expect(page).toHaveURL(item.destination);
            await expect(note).toHaveText(`Анкета ${item.client.name} ${week}`);
            await revealed(report, note);
            await expect(page.locator('#coach-client-profile')).toHaveJSProperty('open', false);
          };
          const checkReturn = async () => {
            await expect(filter).toHaveValue('reviews');
            await expect(rows).toHaveCount(Math.min(count, 6));
            if (count === 24) await expect(box.getByLabel('Страница очереди')).toHaveValue('2');
            await expect(link).toBeFocused();
            await exposed(link);
            await expect.poll(async () => Math.abs((await top(link)) - original)).toBeLessThan(3);
          };
          await activate(link);
          await checkReport();
          if (count === 24) await page.screenshot({ path: info.outputPath('week.png') });
          await page.goBack();
          await checkReturn();
          await page.goForward();
          await checkReport();
          await activate(
            touch
              ? page.getByRole('button', { name: 'К событиям', exact: true })
              : page.getByRole('tab', { name: 'Сегодня', exact: true }),
          );
          await checkReturn();
          if (count === 24) {
            await page.screenshot({ path: info.outputPath('return.png') });
            // Revalidate after the 15 s stale time while the user is elsewhere in the list.
            const other = row(page, items[15]!);
            await other.evaluate((el) => {
              el.focus({ preventScroll: true });
              el.scrollIntoView({ block: 'center', behavior: 'instant' });
            });
            const before = await top(other);
            await page.clock.setFixedTime(new Date(Date.now() + 60_000));
            const refreshed = page.waitForResponse((response) =>
              response.url().endsWith(inboxPath),
            );
            await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')));
            expect((await refreshed).status()).toBe(200);
            await page.evaluate(
              () =>
                new Promise<void>((done) =>
                  requestAnimationFrame(() => requestAnimationFrame(() => done())),
                ),
            );
            await expect(other).toBeFocused();
            expect(Math.abs((await top(other)) - before)).toBeLessThan(3);
            await link.evaluate((el) =>
              el.scrollIntoView({ block: 'center', behavior: 'instant' }),
            );
          }
          await activate(link);
          await checkReport();
          // Simulate another session handling this event without mutating shared fixtures.
          await page.route('**' + inboxPath, async (route) => {
            const response = await route.fetch();
            const payload = (await response.json()) as CoachInbox;
            const remaining = payload.items?.filter((event) => event.key !== item.key) ?? [];
            await route.fulfill({
              response,
              json: {
                ...payload,
                counts: { ...payload.counts, pending_reviews: remaining.length },
                items: remaining,
                total: remaining.length,
              },
            });
          });
          await page.goBack();
          await expect(filter).toHaveValue('reviews');
          await expect(rows).toHaveCount(Math.min(count - 1, 6));
          const fallback =
            count === 1 ? box.locator('[data-inbox-empty]') : row(page, items[index + 1]!);
          await expect(fallback).toBeFocused();
          await exposed(fallback);
          if (count === 1) await expect(fallback).toContainText('В этом фильтре пусто');
        });
      }

      test('reveals workout feedback and quick links in one action', async ({
        page,
        request,
      }, info) => {
        const items = await enter(page, request, theme, 18550001);
        const item = items.find((event) => event.action === 'review_workout')!;
        await page.locator('#coach-events').selectOption('feedback');
        await activate(row(page, item));
        const workout = page.locator(`#coach-workout-${item.source_id}`);
        const feedback = workout.locator('.workout-completion-context');
        await expect(feedback).toContainText('Отклик ' + item.client.name);
        await revealed(workout, feedback);
        await page.screenshot({ path: info.outputPath('workout.png') });
        await page.goBack();
        await expect(row(page, item)).toBeFocused();
        await expect(page.locator('#coach-events')).toHaveValue('feedback');
        await page.goto(`/coach?client_id=${item.client.id}`);
        const nav = page.getByRole('navigation', { name: 'Данные клиента' });
        const profile = page.locator('#coach-client-profile');
        const report = page.locator('#coach-client-review-workspace');
        await expect(profile).toHaveJSProperty('open', false);
        await activate(nav.getByRole('link', { name: 'Профиль', exact: true }));
        await revealed(profile, profile.getByText('Имя у тренера', { exact: true }));
        await expect(report).toHaveJSProperty('open', false);
        await page.screenshot({ path: info.outputPath('profile.png') });
        await activate(nav.getByRole('link', { name: 'Проверка', exact: true }));
        await revealed(report, report.locator('.coach-review-workspace__check-ins'));
      });
    });
  }
}
