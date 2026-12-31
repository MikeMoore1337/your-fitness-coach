import { test, expect } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';

test('explains unavailable equipment for the named program without changing frequency', async ({
  page,
}, info) => {
  await installPlatformApi(page, { browserSession: true, activeProgram: false });
  await page.route('**/programs/templates/mine', (r) =>
    r.fulfill({
      json: [
        {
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
        },
      ],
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
  await page.screenshot({ path: info.outputPath('match.png') });
  await expect(page.getByText(/Вторник.*Подтягивания.*Турник/).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Изменить частоту' })).toHaveCount(0);
  await expect(page.getByText(/Подбор сервиса временно недоступен/)).toBeVisible();
});
