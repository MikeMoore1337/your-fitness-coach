// Fresh, offline delivery stack seeded by seed_coach_destinations.py --recipient-matrix.
// Run with playwright test -c tests/integration coach-recipient.spec.ts --browser chromium,
// then --browser webkit. Each case owns a separate synthetic coach and two clients.
import { expect, test, type Locator } from '@playwright/test';
import type { CoachCheckInReviewItem, CoachInboxItem } from '../../src/shared/api/types';

const baseURL = 'http://127.0.0.1:18551';
test.use({ baseURL, serviceWorkers: 'block' });

for (const width of [393, 1440])
  for (const theme of ['light', 'dark'] as const) {
    const touch = width === 393;
    test.describe(`${width} ${theme}`, () => {
      test.use({
        viewport: { width, height: touch ? 852 : 900 },
        hasTouch: touch,
        colorScheme: theme,
      });
      test('a previously loaded workout is not usable while reopening it or after an error', async ({
        page,
        browserName,
      }) => {
        const slot =
          (browserName === 'webkit' ? 4 : 0) + (touch ? 0 : 2) + (theme === 'light' ? 1 : 0);
        const login = await page.request.post('/api/v1/auth/dev-login', {
          data: { telegram_user_id: 18560000 + slot * 10, is_coach: true },
        });
        expect(login.status()).toBe(200);
        const token = (await login.json()).access_token as string;
        const inbox = await page.request.get('/api/v1/coach/inbox?limit=50', {
          headers: { authorization: 'Bearer ' + token },
        });
        const items = (await inbox.json()).items as CoachInboxItem[];
        const workout = items.find(
          (i) => i.action === 'review_workout' && i.client.name === 'Альфа',
        )!;
        await page.addInitScript(
          ({ token, theme }) => {
            sessionStorage.setItem('fit_access_token', token);
            localStorage.setItem('app-theme', theme);
          },
          { token, theme },
        );
        await page.goto(workout.destination);
        const details = page.locator(`#coach-workout-${workout.source_id}`);
        await expect(details).toContainText('Отклик Альфа');
        const today = touch
          ? page
              .getByRole('navigation', { name: 'Основная навигация' })
              .getByRole('link', { name: 'Сегодня', exact: true })
          : page.getByRole('tab', { name: 'Сегодня', exact: true });
        if (touch) await today.tap();
        else await today.press('Enter');
        await expect(page.getByTestId('coach-inbox')).toBeVisible();
        const path = `**/coach/clients/${workout.client.id}/workouts?limit=30&workout_id=${workout.source_id}`;
        let release!: () => void;
        const delay = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route(
          path,
          async (route) => {
            await delay;
            await route.fulfill({ status: 503, json: { detail: 'Тренировка недоступна' } });
          },
          { times: 1 },
        );
        const request = page.waitForRequest(path);
        await page.goBack();
        await request;
        try {
          await expect(details).toHaveCount(0);
          await expect(page.locator('.workout-completion-context')).toHaveCount(0);
        } finally {
          release();
        }
        await expect(page.getByText('Тренировка недоступна', { exact: true })).toBeVisible();
        await expect(details).toHaveCount(0);
        await expect(page.getByRole('link', { name: 'К событиям', exact: true })).toBeVisible();
      });
      test('late checks cannot save after navigation, only the chosen client receives feedback', async ({
        page,
        browserName,
      }, info) => {
        test.setTimeout(120_000);
        const slot =
          (browserName === 'webkit' ? 4 : 0) + (touch ? 0 : 2) + (theme === 'light' ? 1 : 0);
        const id = 18560000 + slot * 10;
        const login = async (offset: number) => {
          const result = await page.request.post('/api/v1/auth/dev-login', {
            data: { telegram_user_id: id + offset, is_coach: !offset },
          });
          expect(result.status()).toBe(200);
          return (await result.json()).access_token as string;
        };
        const token = await login(0);
        const headers = { authorization: 'Bearer ' + token };
        const reviews = async (status: string) => {
          const result = await page.request.get('/api/v1/coach/check-ins/review?status=' + status, {
            headers,
          });
          expect(result.status()).toBe(200);
          return (await result.json()).items as CoachCheckInReviewItem[];
        };
        const pending = await reviews('pending');
        expect(pending).toHaveLength(4);
        const a = pending.find((i) => i.client_name === 'Альфа')!;
        const b = pending
          .filter((i) => i.client_name === 'Бета')
          .sort((x, y) => x.week_start.localeCompare(y.week_start))[0]!;
        const inbox = await page.request.get('/api/v1/coach/inbox?limit=50', { headers });
        const items = (await inbox.json()).items as CoachInboxItem[];
        const link = (entry: CoachCheckInReviewItem) =>
          items.find((i) => i.action === 'review_check_in' && i.source_id === entry.check_in_id)!
            .destination;
        const activate = async (control: Locator) => {
          if (touch) await control.tap();
          else {
            await control.focus();
            await page.keyboard.press('Enter');
          }
        };
        const path = (entry: CoachCheckInReviewItem) =>
          `/api/v1/coach/check-ins/${entry.check_in_id}/review`;
        const wrong = await page.request.post(path(b), {
          headers,
          data: {
            client_id: a.client_id,
            publish_to_relationship_id: a.relationship_id,
            response: 'Не сохранять',
          },
        });
        expect(wrong.status()).toBe(404);
        expect(await reviews('reviewed')).toEqual([]);
        const posts: string[] = [];
        page.on('request', (req) => {
          if (req.method() === 'POST' && req.url().endsWith('/review'))
            posts.push(new URL(req.url()).pathname);
        });
        await page.addInitScript(
          ({ token, theme }) => {
            sessionStorage.setItem('fit_access_token', token);
            localStorage.setItem('app-theme', theme);
          },
          { token, theme },
        );
        await page.goto(link(a));
        const workspace = page.getByTestId('coach-review-workspace');
        const draft = workspace.getByPlaceholder('Зафиксируйте следующий шаг…');
        await expect(workspace).toContainText(a.note!);
        const openDraft = async () => {
          await activate(workspace.getByRole('button', { name: 'Заметка только мне' }));
          await expect(draft).toBeVisible();
        };
        await openDraft();
        await draft.fill('Только для Альфы');
        let release!: () => void;
        const wait = new Promise<void>((resolve) => {
          release = resolve;
        });
        const check = `**/coach/clients/${a.client_id}/review-workspace?check_in_id=${a.check_in_id}`;
        let arrived!: () => void;
        const held = new Promise<void>((resolve) => {
          arrived = resolve;
        });
        await page.route(
          check,
          async (route) => {
            const reply = await route.fetch();
            arrived();
            await wait;
            await route.fulfill({ response: reply });
          },
          { times: 1 },
        );
        await activate(workspace.getByRole('button', { name: 'Отметить итог проверенным' }));
        await held;
        try {
          await activate(
            touch
              ? page
                  .getByRole('navigation', { name: 'Основная навигация' })
                  .getByRole('link', { name: 'Сегодня', exact: true })
              : page.getByRole('tab', { name: 'Сегодня', exact: true }),
          );
          await activate(page.getByTestId('coach-inbox').locator(`a[href="${link(b)}"]`));
          await expect(workspace).toContainText(b.note!);
          await openDraft();
          await expect(draft).toHaveValue('');
        } finally {
          release();
        }
        await expect(workspace).toContainText(b.note!);
        expect(posts).toEqual([]);
        await page.goto('/coach?tab=tools&tool=reviews');
        const card = page
          .getByTestId('coach-check-in-reviews')
          .locator('article')
          .filter({ hasText: b.note! });
        await expect(card).toHaveCount(1);
        const publish = card.getByRole('button', { name: 'Ответить клиенту' });
        if (touch) await publish.tap();
        else await publish.press('Space');
        const response = 'Ответ для Беты за ' + b.week_start;
        await card.getByLabel('Клиент получит этот ответ').fill(response);
        await activate(card.getByRole('button', { name: 'Проверить ответ' }));
        await expect(card).toContainText(response);
        const saved = page.waitForResponse(
          (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === path(b),
        );
        await activate(card.getByRole('button', { name: 'Отправить клиенту' }));
        const result = await saved;
        expect(result.status()).toBe(200);
        expect(result.request().postDataJSON()).toEqual({
          client_id: b.client_id,
          publish_to_relationship_id: b.relationship_id,
          expected_relationship_id: b.relationship_id,
          expected_reviewed_at: null,
          response,
        });
        await page.reload();
        await expect(page.getByTestId('coach-check-in-reviews')).toBeVisible();
        expect(posts).toEqual([path(b)]);
        const after = await reviews('reviewed');
        expect(after).toHaveLength(1);
        expect(after[0]).toMatchObject({
          client_id: b.client_id,
          check_in_id: b.check_in_id,
          review_response: null,
          shared_feedback: { response },
        });
        expect(await reviews('pending')).toEqual(
          pending.filter((i) => i.check_in_id !== b.check_in_id),
        );
        const feedback = async (clientToken: string) => {
          const r = await page.request.get('/api/v1/check-ins/trainer-feedback', {
            headers: { authorization: 'Bearer ' + clientToken },
          });
          expect(r.status()).toBe(200);
          return r.json();
        };
        expect(await feedback(await login(1))).toEqual([]);
        const beta = await login(2);
        expect(await feedback(beta)).toEqual([after[0]!.shared_feedback]);
        await page.goto(link(b));
        await expect(workspace).toContainText(b.note!);
        const revoke = await page.request.put('/api/v1/me/trainer/nutrition-access', {
          headers: { authorization: 'Bearer ' + beta },
          data: { relationship_id: b.relationship_id, nutrition_access: false },
        });
        expect(revoke.status()).toBe(200);
        await openDraft();
        await draft.fill('После отзыва не сохранять');
        await activate(workspace.getByRole('button', { name: 'Отметить итог проверенным' }));
        await expect(page.getByText('Анкета недоступна.', { exact: false })).toBeVisible();
        await expect(workspace).toHaveCount(0);
        expect(posts).toEqual([path(b)]);
        expect(
          (
            await page.request.post(path(b), {
              headers,
              data: { client_id: b.client_id, response: 'После отзыва' },
            })
          ).status(),
        ).toBe(404);
        expect(await feedback(beta)).toEqual([]);
        await page.getByRole('link', { name: 'К событиям', exact: true }).scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath('revoked.png') });
        await activate(page.getByRole('link', { name: 'К событиям', exact: true }));
        await expect(page.getByTestId('coach-inbox')).toBeVisible();
      });
    });
  }
