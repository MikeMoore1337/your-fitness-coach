// Run against the disposable stack seeded by backend/tests/seed_coach_destinations.py:
// playwright test -c tests/integration coach-destinations.spec.ts --browser chromium (repeat with --browser webkit)
import { expect, test, type Locator } from '@playwright/test';
import type { CoachInbox, CoachInboxItem } from '../../src/shared/api/types';

const baseURL = 'http://127.0.0.1:18551';
test.use({ baseURL, serviceWorkers: 'block' });

for (const width of [393, 1440]) {
  const touch = width === 393;
  for (const theme of ['light', 'dark'] as const) {
    test.describe(`${width} ${theme}`, () => {
      test.use({
        viewport: { width, height: touch ? 852 : 900 },
        hasTouch: touch,
        colorScheme: theme,
      });
      test('coach opens the requested client, week and workout with a real API', async ({
        page,
      }, info) => {
        test.setTimeout(100_000);
        const login = await page.request.post('/api/v1/auth/dev-login', {
          data: { telegram_user_id: 18550001, is_coach: true },
        });
        expect(login.status()).toBe(200);
        const token = (await login.json()).access_token as string;
        const response = await page.request.get('/api/v1/coach/inbox?limit=50', {
          headers: { authorization: `Bearer ${token}` },
        });
        expect(response.status()).toBe(200);
        const { items = [] } = (await response.json()) as CoachInbox;
        const reports = items.filter((i) => i.action === 'review_check_in');
        const feedback = items.filter((i) => i.action === 'review_workout');
        expect(reports).toHaveLength(4);
        expect(new Set(reports.map((i) => i.destination)).size).toBe(4);
        expect(feedback).toHaveLength(2);
        const attention = await page.request.get('/api/v1/coach/attention', {
          headers: { authorization: `Bearer ${token}` },
        });
        expect(attention.status()).toBe(200);
        const alerts = (await attention.json()).items as CoachInboxItem[];
        const recent = alerts.filter((item) => item.source_kind === 'weekly_check_in');
        expect(recent).toHaveLength(2);
        for (const item of recent) {
          expect(reports.find((report) => report.source_id === item.source_id)?.destination).toBe(
            item.destination,
          );
        }
        await page.addInitScript(
          ({ token, theme }) => {
            sessionStorage.setItem('fit_access_token', token);
            localStorage.setItem('app-theme', theme);
          },
          { token, theme },
        );
        const title = page.locator('#coach-client-detail-title');
        const checkIn = page.getByTestId('coach-review-workspace');
        const link = (item: CoachInboxItem) =>
          page.getByTestId('coach-inbox').locator(`a[href="${item.destination}"]`);
        const activate = async (control: Locator) => {
          if (touch) await control.tap();
          else {
            await control.focus();
            await page.keyboard.press('Enter');
          }
        };
        const today = async () => {
          await activate(
            touch
              ? page
                  .getByRole('navigation', { name: 'Основная навигация' })
                  .getByRole('link', { name: 'Сегодня', exact: true })
              : page.getByRole('tab', { name: 'Сегодня', exact: true }),
          );
          await expect(page.getByTestId('coach-inbox')).toBeVisible();
        };
        const verifyReport = async (item: CoachInboxItem) => {
          const week = item.evidence?.find((e) => e.label === 'Неделя')?.value;
          expect(week).toBeTruthy();
          await expect(page).toHaveURL(item.destination);
          expect(new URL(page.url()).searchParams.get('check_in_id')).toBe(String(item.source_id));
          await expect(title).toHaveText(item.client.name);
          await expect(checkIn.locator('.coach-weekly-check-in__note')).toHaveText(
            `Анкета ${item.client.name} ${week}`,
          );
          await expect(checkIn).toContainText('Выбранная неделя');
        };
        const first = feedback.find((i) => i.client.name === 'Альфа')!;
        const beta = reports.filter((i) => i.client.name === 'Бета');
        expect(beta).toHaveLength(2);
        const otherReport = beta[0]!;
        await page.goto('/coach?tab=clients');
        const search = page.getByRole('searchbox', { name: 'Найти клиента' });
        await search.fill('Альфа');
        await activate(page.locator('.coach-client-row__main').filter({ hasText: 'Альфа' }));
        await expect(title).toHaveText('Альфа');
        await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme);
        for (const report of [...beta, ...reports.filter((i) => i.client.name === 'Альфа')]) {
          await today();
          await page.locator('#coach-events').selectOption('reviews');
          await activate(link(report));
          await verifyReport(report);
          if (report === otherReport) {
            await title.scrollIntoViewIfNeeded();
            await page.screenshot({ path: info.outputPath('client.png') });
            await checkIn.locator('.coach-weekly-check-in__note').scrollIntoViewIfNeeded();
            await page.screenshot({ path: info.outputPath('week.png') });
            await page.reload();
            await verifyReport(report);
            await page.goBack();
            await expect(page.getByTestId('coach-inbox')).toBeVisible();
            await page.goForward();
            await verifyReport(report);
          }
        }
        for (const item of feedback) {
          await today();
          await page.locator('#coach-events').selectOption('feedback');
          await activate(link(item));
          const workout = page.locator(`#coach-workout-${item.source_id}`);
          await expect(page).toHaveURL(item.destination);
          await expect(title).toHaveText(item.client.name);
          await expect(title).toBeInViewport();
          await expect(workout.locator('.workout-feedback-disclosure')).toHaveJSProperty(
            'open',
            true,
          );
          await expect(workout.locator('.workout-completion-context')).toContainText(
            'Отклик ' + item.client.name,
          );
          await page.screenshot({ path: info.outputPath(`workout-${item.client.id}.png`) });
          if (!touch && item === feedback[0]) {
            await page.setViewportSize({ width: 1024, height: 768 });
            const field = workout.locator('.workout-feedback-disclosure textarea').first();
            await expect(field).toBeVisible();
            await expect
              .poll(() =>
                field.evaluate((el) => {
                  const rect = el.getBoundingClientRect();
                  const panel = el.closest('.coach-client-detail')!.getBoundingClientRect();
                  return (
                    rect.right <= panel.right &&
                    rect.left >= panel.left &&
                    panel.right <= window.innerWidth
                  );
                }),
              )
              .toBe(true);
            await page.setViewportSize({ width, height: 900 });
          }
          await page.reload();
          await expect(workout).toHaveJSProperty('open', true);
        }
        await page.goto(otherReport.destination);
        await verifyReport(otherReport);
        await page.goto(`/coach?client_id=${first.client.id}&focus=program`);
        await expect(page.locator('#coach-client-program')).toHaveJSProperty('open', true);
        await page.goto(`/coach?client_id=${first.client.id}&focus=weekly_check_in`);
        await expect(title).toHaveText(first.client.name);
        await expect(page.getByTestId('coach-client-timeline')).toBeVisible();
        await expect(checkIn).toHaveCount(0);
        await activate(page.getByRole('button', { name: 'Открыть итог' }).first());
        const latest = reports.find(
          (r) => r.client.id === first.client.id && r.kind === 'attention',
        )!;
        await verifyReport(latest);
        await page.goBack();
        await expect(page.getByTestId('coach-client-timeline')).toBeVisible();
        await activate(page.getByRole('button', { name: 'Открыть итог' }).last());
        await verifyReport(
          reports.find((r) => r.client.id === first.client.id && r.kind === 'check_in')!,
        );
        await page.goto(
          otherReport.destination.replace(
            'client_id=' + otherReport.client.id,
            'client_id=' + first.client.id,
          ),
        );
        await expect(page.getByText('Анкета недоступна.', { exact: false })).toBeVisible();
        await expect(checkIn).toHaveCount(0);
        await page.goto(`/coach?client_id=${otherReport.client.id}&workout_id=${first.source_id}`);
        await expect(page.getByText('Тренировка недоступна')).toBeVisible();
        await expect(page.locator('[id^=coach-workout-]')).toHaveCount(0);
        await page.goto('/coach?client_id=99999999');
        await expect(page.getByText('Ссылка недоступна')).toBeVisible();
        await expect(title).toHaveCount(0);
      });
    });
  }
}
