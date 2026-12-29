// Disposable PostgreSQL stack seeded with backend/tests/seed_coach_queue.py.
import { expect, test } from '@playwright/test';
import { addCalendarDays } from '../../src/shared/dateTime';
import type { CoachSession } from '../../src/shared/api/types';

test.use({
  baseURL: 'http://127.0.0.1:18551',
  serviceWorkers: 'block',
  viewport: { width: 393, height: 852 },
});

test('lost response, retry and direct navigation preserve a single appointment next week', async ({
  page,
  browserName,
}) => {
  const login = await page.request.post('/api/v1/auth/dev-login', {
    data: { telegram_user_id: browserName === 'webkit' ? 18557024 : 18557001, is_coach: true },
  });
  expect(login.status()).toBe(200);
  const token = (await login.json()).access_token as string;
  await page.addInitScript((token) => sessionStorage.setItem('fit_access_token', token), token);
  await page.goto('/coach?tab=tools&tool=schedule');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const days = page.locator('button.week-strip__day');
  const date = page.locator('#crm-session-date');
  const agenda = async (day: string) => {
    const response = await page.request.get(
      '/api/v1/coach/agenda?date_from=' + day + '&date_to=' + day,
      { headers: { authorization: 'Bearer ' + token } },
    );
    expect(response.status()).toBe(200);
    return (await response.json()).items as CoachSession[];
  };
  let offset = 1;
  await days.last().click();
  await button('Новая встреча').click();
  let monday = addCalendarDays(await date.inputValue(), 1);
  // Reserve an unused Monday on a reused synthetic stack.
  while ((await agenda(monday)).length > 0) {
    expect(offset).toBeLessThan(5);
    await button('Закрыть').first().click();
    await button('Следующая неделя').click();
    await days.last().click();
    await button('Новая встреча').click();
    monday = addCalendarDays(await date.inputValue(), 1);
    offset++;
  }
  await date.fill(monday);
  await page.locator('#crm-session-time').fill('16:30');
  await page.locator('#crm-session-duration').fill('60');
  const keys: string[] = [];
  const records: CoachSession[] = [];
  await page.route('**/coach/sessions', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.continue();
    keys.push(req.headers()['idempotency-key']!);
    const res = await route.fetch();
    expect(res.ok()).toBeTruthy();
    records.push(...((await res.json()) as CoachSession[]));
    if (keys.length === 1) return route.fulfill({ status: 503, json: { detail: 'Ответ потерян' } });
    await route.fulfill({ response: res });
  });
  await button('Записать').click();
  await expect(page.getByRole('alert')).toContainText('Сервис временно недоступен');
  await expect(button('Открыть встречу')).toHaveCount(0);
  await button('Записать').click();
  await expect(page.locator('.meeting-saved')).toContainText('16:30');
  await expect(page.locator('.meeting-saved time')).toHaveAttribute(
    'datetime',
    records[0]!.starts_at_utc,
  );
  await expect(days.last()).toHaveAttribute('aria-pressed', 'true');
  expect(keys[0]).toBeTruthy();
  expect(keys).toEqual([keys[0], keys[0]]);
  expect(records.map((r) => r.id)).toEqual([records[0]!.id, records[0]!.id]);
  await button('Открыть встречу').click();
  await expect(days.first()).toHaveAttribute('aria-pressed', 'true');
  const row = page.getByTestId('coach-session-' + records[0]!.id);
  await expect(row).toBeFocused();
  await expect(row).toContainText('16:30');
  await expect(row.getByText('Выбранная встреча')).toBeVisible();
  await row.locator('summary').press('Enter');
  await expect(row.getByRole('button', { name: 'Изменить' })).toBeVisible();
  await page.reload();
  for (let i = 0; i < offset; i++) await button('Следующая неделя').click();
  await days.first().click();
  await expect(row).toBeVisible();
  const items = await agenda(monday);
  expect(items.filter((s) => s.starts_at_utc === records[0]!.starts_at_utc)).toHaveLength(1);
  expect(items.find((s) => s.id === records[0]!.id)?.duration_minutes).toBe(60);
  await button('Сегодня').click();
  await expect(days.and(page.locator('[aria-current="date"]'))).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
