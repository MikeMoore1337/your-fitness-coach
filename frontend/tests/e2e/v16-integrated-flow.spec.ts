import { expect, test } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';

test('V16 preserves completed block facts while exchanging upcoming workouts and deferring nutrition', async ({
  page,
}) => {
  const fixture = await installPlatformApi(page, {
    browserSession: true,
    programHistory: 'many',
    weeklyReviewAvailable: true,
    weeklyCalibration: 'pending',
  });
  const block = (id: number, month: number) => ({
    id,
    user_program_id: 77,
    title: `Рабочий блок ${id}`,
    start_date: `2026-${month}-01`,
    end_date: `2026-${month}-14`,
    duration_days: 14,
    purpose: 'Силовая база',
    priority_muscle_ids: [],
    is_deload: false,
    status: 'completed',
    created_at: `2026-${month}-01T00:00:00`,
  });
  const blocks = [block(299, 10), block(301, 11)];
  const summary = (item: ReturnType<typeof block>, sets: number, volume: number) => ({
    block_id: item.id,
    title: item.title,
    start_date: item.start_date,
    end_date: item.end_date,
    completed_workout_count: 6,
    working_session_count: 6,
    unverified_workout_count: 0,
    working_set_count: sets,
    volume_recorded_set_count: sets,
    external_load_volume_kg: volume,
  });
  const comparison = {
    baseline: summary(blocks[0]!, 36, 3200),
    comparison: summary(blocks[1]!, 40, 3560),
    comparable: true,
    volume_comparable: true,
    reason_keys: [],
    working_set_count_change: 4,
    external_load_volume_kg_change: 360,
  };
  const monday = new Date();
  monday.setUTCDate(monday.getUTCDate() + ((8 - monday.getUTCDay()) % 7 || 7));
  const wednesday = new Date(monday);
  wednesday.setUTCDate(wednesday.getUTCDate() + 2);
  const workouts = [
    {
      id: 43,
      scheduled_date: monday.toISOString().slice(0, 10),
      scheduled_time: '18:30:00',
      title: 'Тренировка A',
      status: 'planned',
      day_number: 1,
      week_number: 1,
    },
    {
      id: 44,
      scheduled_date: wednesday.toISOString().slice(0, 10),
      scheduled_time: '10:00:00',
      title: 'Тренировка B',
      status: 'planned',
      day_number: 2,
      week_number: 1,
    },
  ];
  const after = [
    {
      ...workouts[0]!,
      scheduled_date: workouts[1]!.scheduled_date,
      scheduled_time: workouts[1]!.scheduled_time,
    },
    {
      ...workouts[1]!,
      scheduled_date: workouts[0]!.scheduled_date,
      scheduled_time: workouts[0]!.scheduled_time,
    },
  ];
  let schedule = workouts;
  let comparisons = 0;
  let scheduleWrites = 0;
  let progressionWrites = 0;
  await page.route('**/programs/assigned/77/blocks', (route) => route.fulfill({ json: blocks }));
  await page.route('**/programs/assigned/77/blocks/comparison?*', (route) => {
    comparisons++;
    return route.fulfill({ json: comparison });
  });
  await page.route('**/programs/assigned/77/progression-proposals', (route) =>
    route.fulfill({
      json: {
        target_program_id: 77,
        target_revision_number: 4 + scheduleWrites,
        target_workout_id: scheduleWrites ? 44 : 43,
        scheduled_date: monday.toISOString().slice(0, 10),
        exercises: [
          {
            exercise_id: 11,
            exercise_title: 'Жим лёжа',
            guidance: {
              ruleset_version: 'progression-guidance-v3',
              outcome: 'hold',
              message: 'Нагрузка остаётся стабильной',
              detail: 'Три сопоставимые тренировки за 14 дней.',
              suggested_weight: null,
              load_unit: 'kg',
              evidence: {
                week_type: 'heavy',
                target_reps_min: 8,
                target_reps_max: 10,
                prescribed_sets: 3,
                comparable_session_count: 3,
                required_session_count: 3,
                working_set_count: 9,
                rir_recorded_set_count: 9,
                reason_keys: ['stable_submaximal_plateau_v1'],
                sessions: [],
              },
              proposal: {
                proposal_id: 'a'.repeat(64),
                rule_id: 'b'.repeat(64),
                rule_kind: 'double_progression',
                rule_snapshot: {},
                target_program_id: 77,
                target_revision_number: 4 + scheduleWrites,
                target_exercise_id: 11,
                target_workout_id: scheduleWrites ? 44 : 43,
                current_weight: 60,
                proposed_weight: null,
                proposed_action: 'hold',
                target_set_updates: [],
                source_evidence_ids: [],
                comparable_session_count: 3,
                reason_codes: ['stable_submaximal_plateau_v1'],
                eligibility_status: 'review',
                requires_confirmation: true,
              },
            },
          },
        ],
      },
    }),
  );
  await page.route('**/progression-proposals/**/review', (route) => {
    progressionWrites++;
    return route.fulfill({ status: 500, json: { detail: 'Неожиданная запись' } });
  });
  await page.route('**/workouts/schedule', (route) => route.fulfill({ json: schedule }));
  await page.route('**/workouts/schedule?*', (route) => route.fulfill({ json: schedule }));
  await page.route('**/workouts/43/schedule/swap/candidates', (route) =>
    route.fulfill({ json: [workouts[1]] }),
  );
  await page.route('**/workouts/43/schedule/swap/preview', (route) =>
    route.fulfill({
      json: {
        ruleset_version: 'schedule-swap-v1',
        before: workouts,
        after,
        warnings: [],
        preview_token: 'a'.repeat(64),
      },
    }),
  );
  await page.route('**/workouts/43/schedule/swap/apply', async (route) => {
    expect(route.request().postDataJSON()).toEqual({
      other_workout_id: 44,
      preview_token: 'a'.repeat(64),
    });
    scheduleWrites++;
    schedule = after;
    await route.fulfill({ json: { workouts: after, revision_number: 5 } });
  });

  const assertHistoricalFacts = async () => {
    await page.goto('/app?section=programs&view=manage&panel=operations');
    const progression = page.locator('.progression-proposals');
    await expect(progression.getByText('Нагрузка остаётся стабильной')).toBeVisible();
    await expect(progression.getByRole('button', { name: /Применить/ })).toHaveCount(0);
    await page.locator('.program-history').getByText('Все этапы и изменения').click();
    await expect(
      page.getByRole('region', { name: 'Сравнить блоки' }).getByText('+360 кг'),
    ).toBeVisible();
  };
  await assertHistoricalFacts();
  await page.goto('/app?section=programs&workout_id=43');
  await page.locator('#workout-schedule-43').getByRole('button', { name: 'Изменить план' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Что сделать с этой тренировкой').selectOption('swap');
  await dialog.getByLabel('С какой тренировкой обменять').selectOption('44');
  await dialog.getByRole('button', { name: 'Предпросмотр обмена' }).click();
  await expect(dialog.getByRole('heading', { name: 'До и после' })).toBeVisible();
  expect(scheduleWrites).toBe(0);
  await dialog.getByRole('button', { name: 'Подтвердить обмен' }).click();
  await expect(page.getByText('Обмен выполнен. Расписание обновлено')).toBeVisible();
  await expect(page.locator('#workout-schedule-43')).toContainText('10:00');
  await page.goto('/app?section=progress&weekly_review=1');
  await page.getByRole('button', { name: 'Всё верно, продолжить' }).click();
  await page.getByRole('button', { name: 'Пропустить вопросы' }).click();
  await expect(page.getByText('+200 ккал в день')).toBeVisible();
  await page.getByRole('button', { name: 'Отложить решение' }).click();
  await expect.poll(() => fixture.weeklyReviewSubmits()).toBe(1);
  expect(fixture.weeklyDecisionCalls()).toEqual([]);
  await assertHistoricalFacts();
  expect(comparisons).toBeGreaterThanOrEqual(2);
  expect(scheduleWrites).toBe(1);
  expect(progressionWrites).toBe(0);
});
