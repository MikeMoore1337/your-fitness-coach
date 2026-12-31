import { test, expect } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';

const home = {
  id: 87,
  title: 'Силовая дома',
  is_example: true,
  level: 'beginner',
  goal: 'maintenance',
  default_duration_weeks: 4,
  program_metadata: { days_per_week: 3 },
  days: [
    {
      id: 1,
      title: 'Вторник',
      exercises: [{ id: 1, exercise_id: 19, exercise_title: 'Подтягивания' }],
    },
  ],
};

test.beforeEach(async ({ page }) => {
  await installPlatformApi(page, { browserSession: true, activeProgram: false });
  await page.route('**/programs/templates/hidden', (route) => route.fulfill({ json: [] }));
});

test('explains unavailable equipment for the named program without changing frequency', async ({
  page,
}, info) => {
  await page.route('**/programs/templates/mine', (r) =>
    r.fulfill({
      json: [home],
    }),
  );
  await page.route('**/programs/exercises', (r) =>
    r.fulfill({
      json: [{ id: 19, title: 'Подтягивания', required_equipment_ids: ['pullup_bar'] }],
    }),
  );
  await page.route('**/me/equipment-profiles', (r) =>
    r.fulfill({
      json: {
        revision: 1,
        active_profile_id: 'home',
        profiles: [{ id: 'home', name: 'Дом', equipment_ids: [] }],
      },
    }),
  );
  await page.route('**/programs/templates/recommendation', (r) =>
    r.fulfill({ status: 503, json: { detail: 'Недоступно' } }),
  );
  await page.goto('/app?section=programs&start=match');
  await expect(page.getByRole('heading', { name: 'Точного совпадения нет' })).toBeVisible();

  await expect(page.getByText(/Вторник.*Подтягивания.*Турник/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Изменить частоту' })).toHaveCount(0);
  await expect(page.getByText(/Подбор сервиса временно недоступен/)).toBeVisible();
  for (const [width, height] of [
    [1920, 1080],
    [1440, 900],
    [393, 852],
    [320, 640],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width);
    await page.screenshot({ path: info.outputPath('match-' + width + '.png') });
  }
  const details = page.getByRole('button', { name: 'Посмотреть условия программы' });
  await details.focus();
  await expect(details).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Вторник.*Подтягивания.*Турник/)).toBeVisible();
  await page.getByRole('button', { name: 'К программам' }).click();
  await expect(details).toBeFocused();
  await expect(page.getByRole('button', { name: '3 в неделю', exact: true })).toBeVisible();
});

test('offers a service alternative when the top choice needs unavailable equipment', async ({
  page,
}) => {
  const other = {
    ...home,
    id: 88,
    title: 'Без турника',
    program_metadata: { days_per_week: 4 },
    days: [
      {
        id: 2,
        title: 'День 1',
        exercises: [{ id: 2, exercise_id: 20, exercise_title: 'Приседания' }],
      },
    ],
  };
  await page.route('**/programs/templates/mine', (r) => r.fulfill({ json: [home, other] }));
  await page.route('**/programs/exercises', (r) =>
    r.fulfill({
      json: [
        { id: 19, required_equipment_ids: ['pullup_bar'] },
        { id: 20, required_equipment_ids: [] },
      ],
    }),
  );
  await page.route('**/me/equipment-profiles', (r) =>
    r.fulfill({
      json: {
        revision: 1,
        active_profile_id: 'home',
        profiles: [{ id: 'home', name: 'Дом', equipment_ids: [] }],
      },
    }),
  );
  await page.route('**/programs/templates/recommendation', (r) =>
    r.fulfill({
      json: {
        status: 'recommended',
        recommendation: { template: home },
        alternatives: [{ template: other }],
      },
    }),
  );
  await page.goto('/app?section=programs&start=match');
  await page.getByRole('button', { name: /Подбор сервиса · Без турника/ }).click();
  await expect(page.getByText('Тренировок в неделю — 4, в профиле — 3.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Настроить копию' })).toBeVisible();
});
test('distinguishes an empty library from a mismatch', async ({ page }) => {
  await page.route('**/programs/templates/mine', (r) => r.fulfill({ json: [] }));
  await page.route('**/programs/exercises', (r) => r.fulfill({ json: [] }));
  await page.route('**/programs/templates/recommendation', (r) =>
    r.fulfill({ json: { status: 'no_match', alternatives: [] } }),
  );
  await page.goto('/app?section=programs&start=match');
  await expect(page.getByRole('heading', { name: 'Нет шаблонов для подбора' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Создать вручную' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Показать все программы' })).toHaveCount(0);
});
