import { expect, test, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { installTelegramHarness, TelegramHarness } from './fixtures/mobile-tma';
import { expectSelectedChoice } from './fixtures/selected-state';

test.use({ serviceWorkers: 'block' });

const captureAudit = Boolean(
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.CAPTURE_COACH_AUDIT,
);
const captureTask76 =
  (
    globalThis as typeof globalThis & {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.CAPTURE_TASK_76 === '1';
const captureLandingProductProofs =
  (
    globalThis as typeof globalThis & {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.YFC_CAPTURE_LANDING_PRODUCT_PROOFS === '1';
const captureTask291 =
  (
    globalThis as typeof globalThis & {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.CAPTURE_TASK_291 === '1';
const task291EvidenceDir = (
  globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  }
).process?.env?.TASK_291_EVIDENCE_DIR;
const task387EvidenceDir = (
  globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  }
).process?.env?.TASK_387_EVIDENCE_DIR;
const task388EvidenceDir = (
  globalThis as typeof globalThis & {
    process?: { env?: Record<string, string | undefined> };
  }
).process?.env?.TASK_388_EVIDENCE_DIR;
const task525VisualDir =
  (
    globalThis as typeof globalThis & {
      process?: { env?: Record<string, string | undefined> };
    }
  ).process?.env?.TASK_525_VISUAL_DIR ?? '../.artifacts/tasks/525/deliverables/visual';
const clients = [
  {
    id: 11,
    invite_id: null,
    telegram_user_id: 3011,
    username: 'anna_runner',
    program_status: 'coach',
    full_name: 'Анна Петрова',
    goal: 'maintenance',
    level: 'intermediate',
    height_cm: 168,
    weight_kg: 78.4,
    workouts_per_week: 3,
    cardio_trainings_per_week: 1,
    timezone: 'Europe/Moscow',
    kbju: null,
    labels: ['Онлайн'],
    status: 'active',
  },
  {
    id: 12,
    invite_id: null,
    telegram_user_id: 3012,
    username: 'boris_long',
    program_status: 'none',
    full_name: 'Борис Александрович С Очень Длинной Фамилией',
    goal: 'muscle_gain',
    level: 'beginner',
    height_cm: 190,
    weight_kg: 92,
    workouts_per_week: 2,
    cardio_trainings_per_week: 0,
    timezone: 'Europe/Moscow',
    kbju: null,
    labels: ['Утро'],
    status: 'active',
  },
  {
    id: 13,
    invite_id: null,
    telegram_user_id: 3013,
    username: 'maria',
    program_status: 'personal',
    full_name: 'Мария Орлова',
    goal: 'fat_loss',
    level: 'advanced',
    height_cm: 172,
    weight_kg: 70,
    workouts_per_week: 4,
    cardio_trainings_per_week: 2,
    timezone: 'Europe/Moscow',
    kbju: null,
    labels: [],
    status: 'active',
  },
  {
    id: null,
    invite_id: 91,
    telegram_user_id: null,
    username: null,
    full_name: 'Елена — приглашение ожидает подтверждения',
    labels: [],
    status: 'pending',
  },
];

const component = (
  status: 'available' | 'not_applicable',
  percent: number | null,
  achieved: number,
  evaluated: number,
) => ({ status, percent, achieved, evaluated, weight: status === 'available' ? 1 : 0 });

function summary(
  userId: number,
  name: string,
  lastWorkout: string | null,
  personalRecords: number,
  measuredOn: string | null,
) {
  return {
    user_id: userId,
    client_name: name,
    period_days: 30,
    period_start: '2026-07-22',
    period_end: '2026-08-20',
    training: {
      planned_workouts: 8,
      completed_workouts: 6,
      frequency_per_week: 1.5,
      volume_kg: 14200,
      new_personal_records: personalRecords,
      last_completed_workout_on: lastWorkout,
      next_workout:
        userId === 11
          ? {
              id: 501,
              scheduled_date: '2026-08-22',
              scheduled_time: '18:30:00',
              title: 'Ноги и корпус',
              status: 'planned',
            }
          : null,
    },
    nutrition: {
      visible: userId !== 13,
      logged_days: userId === 13 ? 0 : 16,
      adherence_evaluated_days: userId === 13 ? 0 : 14,
      average_calories: userId === 13 ? null : 2050,
      target_calories: userId === 13 ? null : 2150,
      average_protein_g: userId === 13 ? null : 132,
      target_protein_g: userId === 13 ? null : 140,
      target_effective_on: userId === 13 ? null : '2026-07-01',
    },
    body: {
      latest_measurement: measuredOn
        ? {
            measured_on: measuredOn,
            weight_kg: 68.5,
            custom_measurements:
              userId === 11
                ? [
                    {
                      definition_id: 91,
                      label: 'Талия',
                      unit: 'cm',
                      value: 86,
                      measured_on: measuredOn,
                      archived: false,
                    },
                  ]
                : [],
          }
        : null,
      trends: [],
      priority: null,
      guidance: {},
    },
    adherence: {
      formula_version: 'adherence-v1',
      overall_percent: 75,
      included_components: ['workouts'],
      workouts: component('available', 75, 6, 8),
      cardio: component('not_applicable', null, 0, 0),
      calories: component('not_applicable', null, 0, 0),
      protein: component('not_applicable', null, 0, 0),
    },
    data_sufficiency: {},
  };
}

function coachNutritionReport(url: URL) {
  const period = url.searchParams.get('period') ?? 'days_30';
  const dayCount = period === 'days_7' ? 7 : period === 'days_90' ? 90 : 30;
  const periodEnd = new Date('2026-08-20T12:00:00Z');
  const periodStart = new Date(periodEnd);
  periodStart.setUTCDate(periodEnd.getUTCDate() - (dayCount - 1));
  const dates = Array.from({ length: dayCount }, (_, index) => {
    const date = new Date(periodStart);
    date.setUTCDate(periodStart.getUTCDate() + index);
    return date.toISOString().slice(0, 10);
  });
  const daily = dates.map((diaryDate, index) => ({
    diary_date: diaryDate,
    status: index === 0 ? 'complete' : index === dayCount - 1 ? 'incomplete' : 'missing',
    is_current_day: false,
    calories: index === 0 ? 2050 : index === dayCount - 1 ? 720 : null,
    protein_g: index === 0 ? 142 : index === dayCount - 1 ? 48 : null,
    fat_g: index === 0 ? 68 : index === dayCount - 1 ? 25 : null,
    carbs_g: index === 0 ? 210 : index === dayCount - 1 ? 82 : null,
    target_calories: 2100,
    target_protein_g: 140,
    target_fat_g: 70,
    target_carbs_g: 220,
    calorie_deviation: index === 0 ? -50 : null,
    protein_deviation_g: index === 0 ? 2 : null,
    fat_deviation_g: index === 0 ? -2 : null,
    carbs_deviation_g: index === 0 ? -10 : null,
    within_calorie_tolerance: index === 0 ? true : null,
    meets_protein_target: index === 0 ? true : null,
    target_changed: false,
  }));
  const metric = (average: number) => ({
    average,
    minimum: average,
    maximum: average,
    sample_days: 1,
  });
  const comparison = (actual: number, target: number) => ({
    average_actual: actual,
    average_target: target,
    average_deviation: actual - target,
    evaluated_days: 1,
  });
  return {
    period,
    period_start: dates[0],
    period_end: dates.at(-1),
    timezone: 'Europe/Moscow',
    summary: {
      logged_days: 1,
      eligible_days: dayCount,
      coverage_percent: Math.round(1000 / dayCount) / 10,
      complete_days: 1,
      incomplete_days: 1,
      fasted_days: 0,
      missing_days: dayCount - 2,
      current_day_status: null,
      calories: metric(2050),
      protein_g: metric(142),
      fat_g: metric(68),
      carbs_g: metric(210),
      calorie_comparison: comparison(2050, 2100),
      protein_comparison: comparison(142, 140),
      fat_comparison: comparison(68, 70),
      carbs_comparison: comparison(210, 220),
      days_within_calorie_tolerance: 1,
      calorie_tolerance_evaluated_days: 1,
      days_meeting_protein_target: 1,
      protein_target_evaluated_days: 1,
    },
    daily,
    target_changes: [],
  };
}

async function mockCoachWorkspace(
  page: Page,
  options: {
    attention?: 'empty' | 'actionable';
    operations?: 'empty' | 'seeded';
    review?: 'empty' | 'pending';
    rollout?: boolean;
    workflow?: boolean;
  } = {},
) {
  const feedbackComments: Array<{
    id: number;
    trainer_author_id: number;
    client_user_id: number;
    workout_id: number;
    workout_exercise_id: number | null;
    body: string;
    body_format: string;
    created_at: string;
    updated_at: string | null;
    revisions: unknown[];
  }> = [
    {
      id: 801,
      trainer_author_id: 1,
      client_user_id: 11,
      workout_id: 501,
      workout_exercise_id: null,
      body: 'Хороший контроль темпа во всех подходах.',
      body_format: 'plain_text',
      created_at: '2026-08-19T19:30:00',
      updated_at: null,
      revisions: [],
    },
  ];
  const operationDate = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Moscow' });
  const seededSession = {
    id: 601,
    client_id: 11,
    client_name: 'Анна Петрова',
    starts_at: `${operationDate}T18:30:00+03:00`,
    starts_at_utc: `${operationDate}T15:30:00Z`,
    timezone: 'Europe/Moscow',
    duration_minutes: 60,
    format: 'online',
    location: 'Telegram-звонок',
    status: 'scheduled',
    private_note: null,
    package_id: 701,
    package_balance: 2,
    user_workout_id: null,
    series_id: null,
    occurrence_key: null,
    created_at: `${operationDate}T09:00:00Z`,
    updated_at: `${operationDate}T09:00:00Z`,
  };
  const seededTask = {
    id: 602,
    client_id: 12,
    client_name: 'Борис Александрович С Очень Длинной Фамилией',
    title: 'Проверить технику приседа',
    due_at: `${operationDate}T12:00:00+03:00`,
    due_at_utc: `${operationDate}T09:00:00Z`,
    timezone: 'Europe/Moscow',
    kind: 'review_technique',
    source_kind: 'manual',
    source_id: null,
    reason: 'Нужно проверить технику после последней тренировки.',
    state: 'open',
    completed_at: null,
    created_at: `${operationDate}T09:00:00Z`,
    updated_at: `${operationDate}T09:00:00Z`,
  };
  const seededPackage = {
    id: 701,
    client_id: 11,
    client_name: 'Анна Петрова',
    name: 'Сопровождение · август',
    counts_sessions: true,
    included_sessions: 10,
    charged_sessions: 8,
    reversed_sessions: 0,
    balance: 2,
    starts_on: operationDate,
    expires_on: null,
    state: 'active',
    note: null,
    created_at: `${operationDate}T09:00:00Z`,
    updated_at: `${operationDate}T09:00:00Z`,
  };
  const seededPayment = {
    id: 703,
    client_id: 11,
    client_name: 'Анна Петрова',
    package_id: 701,
    expected_amount_minor: 300000,
    paid_amount_minor: 150000,
    currency: 'RUB',
    payment_date: operationDate,
    method: 'Перевод',
    note: null,
    status: 'partial',
    created_at: `${operationDate}T09:00:00Z`,
    updated_at: `${operationDate}T09:00:00Z`,
  };
  const operations =
    options.operations === 'seeded'
      ? {
          date: operationDate,
          timezone: 'Europe/Moscow',
          sessions: [seededSession],
          overdue_tasks: [seededTask],
          due_tasks: [],
          low_packages: [seededPackage],
          payment_facts: [seededPayment],
        }
      : {
          date: operationDate,
          timezone: 'Europe/Moscow',
          sessions: [],
          overdue_tasks: [],
          due_tasks: [],
          low_packages: [],
          payment_facts: [],
        };
  let reviewPending = options.review !== 'empty';
  const reviewItem = () => ({
    id: 901,
    client_id: 11,
    client_name: 'Анна Петрова',
    check_in_id: 901,
    relationship_id: 11,
    week_start: '2026-08-10',
    week_end: '2026-08-16',
    submitted_on: '2026-08-17',
    status: 'completed',
    training_load: 3,
    recovery: 4,
    hunger: 2,
    adherence_difficulty: 2,
    note: 'Энергии на этой неделе было достаточно.',
    summary: { training: { completed_workouts: 3 } },
    review_status: reviewPending ? 'pending' : 'reviewed',
    review_response: reviewPending ? null : 'Сохраняем текущий объём и проверяем следующий шаг.',
    reviewed_at: reviewPending ? null : '2026-08-20T15:00:00',
    follow_up: null,
    created_at: '2026-08-17T10:00:00',
  });
  const reviewWorkspace = {
    client_id: 11,
    client_name: 'Анна Петрова',
    state: 'available',
    previous_check_in: {
      id: 900,
      week_start: '2026-08-03',
      week_end: '2026-08-09',
      submitted_on: '2026-08-10',
      status: 'completed',
      training: {
        planned_workouts: 3,
        completed_workouts: 2,
        adherence_percent: 66.7,
        volume_kg: 980,
        training_load: 3,
        recovery: 3,
        adherence_difficulty: 3,
      },
      progression: { training_volume_kg: 980, new_personal_records: 1 },
      nutrition: {
        logged_days: 4,
        complete_days: 3,
        average_calories: 1980,
        target_calories: 2100,
        average_protein_g: 125,
        target_protein_g: 140,
      },
      measurements: {
        weight_kg: 69,
        weight_change_kg: 0,
        waist_cm: 87,
        latest_measured_on: '2026-08-09',
      },
    },
    current_check_in: {
      id: 901,
      week_start: '2026-08-10',
      week_end: '2026-08-16',
      submitted_on: '2026-08-17',
      status: 'completed',
      training: {
        planned_workouts: 3,
        completed_workouts: 3,
        adherence_percent: 100,
        volume_kg: 1200,
        training_load: 3,
        recovery: 4,
        adherence_difficulty: 2,
      },
      progression: { training_volume_kg: 1200, new_personal_records: 2 },
      nutrition: {
        logged_days: 6,
        complete_days: 5,
        average_calories: 2050,
        target_calories: 2100,
        average_protein_g: 142,
        target_protein_g: 140,
      },
      measurements: {
        weight_kg: 68.5,
        weight_change_kg: -0.5,
        waist_cm: 86,
        latest_measured_on: '2026-08-18',
      },
    },
    training_actuals: {
      planned_workouts: 3,
      completed_workouts: 3,
      adherence_percent: 100,
      volume_kg: 1200,
      training_load: 3,
      recovery: 4,
      adherence_difficulty: 2,
    },
    progression_facts: { training_volume_kg: 1200, new_personal_records: 2 },
    nutrition: {
      logged_days: 5,
      observed_days: 5,
      missing_weekdays: [2, 3],
      complete_days: 5,
      average_calories: 2050,
      target_calories: 2100,
      average_protein_g: 142,
      target_protein_g: 140,
    },
    measurements: {
      weight_kg: 68.5,
      weight_change_kg: -0.5,
      waist_cm: 86,
      latest_measured_on: '2026-08-18',
    },
    current_program: {
      id: 701,
      title: 'Силовая база · четыре недели',
      status: 'active',
      start_date: '2026-08-03',
      duration_weeks: 4,
      current_revision_number: 2,
      workouts_total: 12,
      workouts_completed: 5,
      next_workout_date: '2026-08-22',
    },
    private_notes: [
      {
        session_id: 601,
        starts_at_utc: '2026-08-18T15:30:00Z',
        status: 'completed',
        text: 'Тренеру: обсудить технику приседа.',
      },
    ],
    meaningful_changes: [
      {
        domain: 'training',
        key: 'training.completed_workouts',
        label: 'Завершённые тренировки',
        previous: 2,
        current: 3,
        source: 'weekly_check_in',
        source_id: 901,
        reason: 'Завершённые тренировки: 2 → 3',
        occurred_at: '2026-08-17',
      },
      {
        domain: 'progression',
        key: 'progression.training_volume_kg',
        label: 'Объём тренинга',
        previous: 980,
        current: 1200,
        source: 'weekly_check_in',
        source_id: 901,
        reason: 'Объём тренинга: 980 → 1200',
        occurred_at: '2026-08-17',
      },
      {
        domain: 'nutrition',
        key: 'nutrition.logged_days',
        label: 'Дни с дневником питания',
        previous: 4,
        current: 6,
        source: 'weekly_check_in',
        source_id: 901,
        reason: 'Дни с дневником питания: 4 → 6',
        occurred_at: '2026-08-17',
      },
      {
        domain: 'measurements',
        key: 'measurements.weight_kg',
        label: 'Последний вес',
        previous: 69,
        current: 68.5,
        source: 'weekly_check_in',
        source_id: 901,
        reason: 'Последний вес: 69 → 68.5',
        occurred_at: '2026-08-17',
      },
    ],
    actions: {
      review_status: 'pending',
      review_response: null,
      reviewed_at: null,
      follow_up: null,
      program_proposals: [],
      next_reviews: [],
    },
  };
  const inboxItems = () => {
    const items: Array<Record<string, unknown>> = [];
    if (options.attention === 'actionable') {
      items.push({
        key: 'attention:without_program:12:12',
        kind: 'attention',
        client: { id: 12, name: 'Борис Александрович С Очень Длинной Фамилией' },
        title: 'Нужно назначить программу',
        reason: 'У активного клиента пока нет действующей программы.',
        source_kind: 'client',
        source_id: 12,
        action: 'assign_program',
        destination: '/coach?client_id=12',
        priority: 'normal',
        created_at: `${operationDate}T10:00:00Z`,
        due_at: null,
        evidence: [],
      });
    }
    if (reviewPending) {
      items.push({
        key: 'check-in:901',
        kind: 'check_in',
        client: { id: 11, name: 'Анна Петрова' },
        title: 'Новый недельный итог',
        reason: 'Клиент заполнил недельный итог.',
        source_kind: 'weekly_check_in',
        source_id: 901,
        action: 'review_check_in',
        destination: '/coach?client_id=11&focus=weekly_check_in',
        priority: 'urgent',
        created_at: '2026-08-17T10:00:00Z',
        due_at: null,
        evidence: [],
      });
    }
    if (options.operations === 'seeded') {
      items.push(
        {
          key: 'session:601',
          kind: 'session',
          client: { id: 11, name: 'Анна Петрова' },
          title: 'Встреча сегодня',
          reason: '18:30 · 60 мин.',
          source_kind: 'session',
          source_id: 601,
          action: 'open_schedule',
          destination: '/coach?tab=tools&tool=schedule',
          priority: 'soon',
          created_at: seededSession.created_at,
          due_at: seededSession.starts_at,
          evidence: [],
        },
        {
          key: 'task:602',
          kind: 'task',
          client: { id: 12, name: seededTask.client_name },
          title: seededTask.title,
          reason: seededTask.reason,
          source_kind: 'manual',
          source_id: 602,
          action: 'open_task',
          destination: '/coach?tab=tools&tool=tasks',
          priority: 'urgent',
          created_at: seededTask.created_at,
          due_at: seededTask.due_at,
          evidence: [],
        },
        {
          key: 'package:701',
          kind: 'package',
          client: { id: 11, name: 'Анна Петрова' },
          title: 'Пакет требует проверки',
          reason: 'Осталось встреч: 2.',
          source_kind: 'package',
          source_id: 701,
          action: 'open_finance',
          destination: '/coach?tab=tools&tool=finance',
          priority: 'soon',
          created_at: seededPackage.updated_at,
          due_at: null,
          evidence: [],
        },
        {
          key: 'payment:703',
          kind: 'payment',
          client: { id: 11, name: 'Анна Петрова' },
          title: 'Ожидается оплата',
          reason: 'Статус: partial · RUB.',
          source_kind: 'payment',
          source_id: 703,
          action: 'open_finance',
          destination: '/coach?tab=tools&tool=finance',
          priority: 'normal',
          created_at: seededPayment.updated_at,
          due_at: null,
          evidence: [],
        },
      );
    }
    return items;
  };
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path.includes('/coach-nutrition-proposals/clients/') && path.endsWith('/day'))
      return route.fulfill({
        json: {
          target_id: 44,
          day: {
            plan_date: url.searchParams.get('target_date'),
            revision: 0,
            targets: { energy_kcal: 1900, protein_g: 110, fat_g: 70, carbs_g: 210 },
            slots: [
              {
                items: [
                  {
                    id: 41,
                    name: 'Творог',
                    amount: '100',
                    amount_unit: 'g',
                    status: 'planned',
                    available: true,
                  },
                ],
              },
            ],
          },
          program: null,
          program_day: null,
          binding: null,
        },
      });
    if (path.endsWith('/target-assignments'))
      return route.fulfill({ json: { dates: [], schedule: [] } });
    if (path.includes('/coach-nutrition-proposals')) return route.fulfill({ json: [] });
    if (path.endsWith('/public/config'))
      return route.fulfill({
        json: { app_env: 'dev', enable_dev_auth: true, telegram_bot_username: 'fit_bot' },
      });
    if (path.endsWith('/auth/refresh'))
      return route.fulfill({ status: 401, json: { detail: 'No refresh cookie' } });
    if (path.endsWith('/auth/dev-login'))
      return route.fulfill({ json: { access_token: 'coach-token', token_type: 'bearer' } });
    if (path.endsWith('/auth/telegram/init'))
      return route.fulfill({ json: { access_token: 'coach-token', token_type: 'bearer' } });
    if (path.endsWith('/me'))
      return route.fulfill({
        json: {
          id: 1,
          telegram_user_id: 2001,
          username: 'coach',
          first_name: 'Ирина',
          is_coach: true,
          is_admin: false,
          has_active_program: true,
          has_workout_history: true,
          onboarding: { status: 'complete', required_fields: [], missing_fields: [] },
          profile: {
            full_name: 'Ирина Тренер',
            goal: 'maintenance',
            level: 'advanced',
            workouts_per_week: 3,
            timezone: 'Europe/Moscow',
            kbju: null,
          },
          trainer: null,
        },
      });
    if (path.endsWith('/workouts/today'))
      return route.fulfill({ status: 404, json: { detail: 'На сегодня тренировка не назначена' } });
    if (path.endsWith('/workouts/week') || path.endsWith('/workouts/cardio'))
      return route.fulfill({ json: [] });
    if (path.endsWith('/workouts/progress/summary'))
      return route.fulfill({
        json: {
          user_id: 1,
          period_days: 30,
          period_start: '2026-08-01',
          period_end: '2026-08-30',
          training: { completed_workouts: 0, last_completed_workout_on: null, next_workout: null },
          nutrition: { visible: false },
          body: { latest_measurement: null, trends: [], priority: null, guidance: {} },
          adherence: {
            formula_version: 'adherence-v1',
            overall_percent: null,
            included_components: [],
            workouts: {},
            cardio: {},
            calories: {},
            protein: {},
          },
          data_sufficiency: {},
        },
      });
    if (path.endsWith('/nutrition/diary'))
      return route.fulfill({
        json: {
          diary_date: url.searchParams.get('diary_date') ?? '2026-08-30',
          timezone: 'Europe/Moscow',
          status: 'unlogged',
          status_is_explicit: false,
          meals: [],
          totals: {
            energy_kcal: '0',
            protein_g: '0',
            fat_g: '0',
            carbs_g: '0',
            fiber_g: null,
          },
          targets: null,
          remaining: null,
        },
      });
    if (path.endsWith('/nutrition/hydration'))
      return route.fulfill({
        json: {
          diary_date: url.searchParams.get('diary_date') ?? '2026-08-30',
          timezone: 'Europe/Moscow',
          total_ml: 0,
          goal: null,
          progress_percent: null,
          entries: [],
          presets: [],
          last_logged_at: null,
          reminder_suppression_key: null,
          action_url: '/app?section=nutrition',
        },
      });
    if (path.endsWith('/check-ins/weekly/current'))
      return route.fulfill({ json: { existing: false } });
    if (path.endsWith('/coach/client-summaries'))
      return route.fulfill({
        json: {
          items: [
            summary(11, 'Анна Петрова', '2026-08-19', 2, '2026-08-18'),
            summary(12, 'Борис Александрович', '2026-08-08', 0, null),
            summary(13, 'Мария Орлова', null, 1, '2026-08-01'),
          ],
          total: 3,
          limit: 100,
          offset: 0,
        },
      });
    if (path.endsWith('/coach/capacity'))
      return route.fulfill({
        json: {
          active_client_count: 3,
          pending_invite_count: 1,
          open_task_count: 1,
          attention_item_count: options.attention === 'actionable' ? 1 : 0,
          attention_client_count: options.attention === 'actionable' ? 1 : 0,
          attention_items_returned: options.attention === 'actionable' ? 1 : 0,
          attention_items_truncated: false,
          clients_with_active_program_count: 2,
          roster_coverage_percent: 66.7,
          capacity_band: '0_9',
          next_capacity_boundary: 10,
          scale_boundaries: [10, 30, 100],
          bottlenecks:
            options.attention === 'actionable'
              ? [{ key: 'attention', count: 1, action: 'attention' }]
              : [{ key: 'open_tasks', count: 1, action: 'tasks' }],
          generated_at: '2026-08-20T10:00:00Z',
        },
      });
    if (path.endsWith('/coach/inbox'))
      return route.fulfill({
        json: {
          date: operationDate,
          timezone: 'Europe/Moscow',
          items: inboxItems(),
          total: inboxItems().length,
          counts: {
            attention: options.attention === 'actionable' ? 1 : 0,
            pending_reviews: reviewPending ? 1 : 0,
            tasks: operations.overdue_tasks.length + operations.due_tasks.length,
            sessions: operations.sessions.length,
            packages: operations.low_packages.length,
            payments: operations.payment_facts.length,
          },
          generated_at: `${operationDate}T10:00:00Z`,
        },
      });
    if (path.endsWith('/coach/workflow-automation/preview'))
      return route.fulfill({
        json: {
          ruleset_version: 'coach-workflow-v1',
          mode: 'preview',
          events_evaluated: 1,
          proposals: [
            {
              key: 'check_in_submitted:11:901:check-in-submitted-v1',
              event_kind: 'check_in_submitted',
              rule_id: 'check-in-submitted-v1',
              client_id: 11,
              client_name: 'Анна Петрова',
              source_kind: 'weekly_check_in',
              source_id: 901,
              occurred_at: '2026-08-17T10:00:00',
              title: 'Проверить недельный итог',
              reason: 'Клиент отправил недельный итог; проверьте его вручную.',
              priority: 'urgent',
              outcome: 'draft',
              task_id: null,
              task_state: null,
            },
          ],
          tasks_created: 0,
          tasks_reused: 0,
          generated_at: '2026-08-20T10:00:00',
        },
      });
    if (path.endsWith('/coach/workflow-automation/evaluate') && request.method() === 'POST')
      return route.fulfill({
        json: {
          ruleset_version: 'coach-workflow-v1',
          mode: 'evaluated',
          events_evaluated: 1,
          proposals: [
            {
              key: 'check_in_submitted:11:901:check-in-submitted-v1',
              event_kind: 'check_in_submitted',
              rule_id: 'check-in-submitted-v1',
              client_id: 11,
              client_name: 'Анна Петрова',
              source_kind: 'weekly_check_in',
              source_id: 901,
              occurred_at: '2026-08-17T10:00:00',
              title: 'Проверить недельный итог',
              reason: 'Клиент отправил недельный итог; проверьте его вручную.',
              priority: 'urgent',
              outcome: 'created',
              task_id: 902,
              task_state: 'open',
            },
          ],
          tasks_created: 1,
          tasks_reused: 0,
          generated_at: '2026-08-20T10:00:00',
        },
      });
    if (path.endsWith('/coach/attention'))
      return route.fulfill({
        json:
          options.attention === 'actionable'
            ? {
                items: [
                  {
                    key: 'without_program:12:12',
                    kind: 'without_program',
                    client: { id: 12, name: 'Борис Александрович С Очень Длинной Фамилией' },
                    title: 'Нужно назначить программу',
                    reason: 'У активного клиента пока нет действующей программы.',
                    source_kind: 'client',
                    source_id: 12,
                    source_state: 'without_program',
                    action: 'assign_program',
                    destination: '/coach?client_id=12',
                    created_at: '2026-08-20T10:00:00',
                    priority: 'normal',
                    age_days: 0,
                    evidence: [
                      { label: 'Состояние', value: 'Нет активной программы' },
                      { label: 'Действие', value: 'Назначить программу' },
                    ],
                  },
                ],
                total: 1,
                generated_at: '2026-08-20T10:00:00',
              }
            : { items: [], total: 0, generated_at: '2026-08-20T10:00:00' },
      });
    if (/\/coach\/check-ins(?:\/\d+)?\/review$/.test(path)) {
      if (request.method() === 'POST') {
        reviewPending = false;
        return route.fulfill({ json: reviewItem() });
      }
      return route.fulfill({
        json: {
          items: reviewPending ? [reviewItem()] : [],
          total: reviewPending ? 1 : 0,
          limit: 50,
          offset: 0,
        },
      });
    }
    if (path.endsWith('/coach/check-in-templates')) {
      return route.fulfill({
        json: {
          field_catalog: [
            {
              key: 'recovery',
              label: 'Восстановление',
              value_type: 'score',
              min_value: 1,
              max_value: 5,
            },
            {
              key: 'hunger',
              label: 'Голод',
              value_type: 'score',
              min_value: 1,
              max_value: 5,
            },
            {
              key: 'training_load',
              label: 'Тренировочная нагрузка',
              value_type: 'score',
              min_value: 1,
              max_value: 5,
            },
            {
              key: 'adherence_difficulty',
              label: 'Сложность следования плану',
              value_type: 'score',
              min_value: 1,
              max_value: 5,
            },
          ],
          items: [
            {
              id: 801,
              name: 'Статус недели',
              description: 'Короткая сверка самочувствия перед следующим планом.',
              cadence: 'weekly',
              is_active: true,
              current_version: {
                id: 802,
                version: 1,
                fields: [
                  {
                    key: 'recovery',
                    label: 'Восстановление',
                    value_type: 'score',
                    min_value: 1,
                    max_value: 5,
                    required: true,
                  },
                  {
                    key: 'hunger',
                    label: 'Голод',
                    value_type: 'score',
                    min_value: 1,
                    max_value: 5,
                    required: false,
                  },
                ],
                created_at: '2026-08-01T10:00:00Z',
              },
              assignments: [
                {
                  id: 803,
                  client_id: 11,
                  client_name: 'Анна Петрова',
                  version: 1,
                  status: 'active',
                  next_due_on: operationDate,
                  last_response_at: null,
                },
              ],
              created_at: '2026-08-01T10:00:00Z',
              updated_at: '2026-08-01T10:00:00Z',
            },
          ],
        },
      });
    }
    if (path.endsWith('/coach/workflow-templates/onboarding') && options.workflow)
      return route.fulfill({
        json: {
          items: [
            {
              id: 901,
              name: 'Первые шаги клиента',
              description: 'Повторяемый порядок подключения',
              is_active: true,
              current_version: {
                id: 902,
                version: 1,
                steps: ['invite', 'goals', 'equipment', 'restrictions'],
                program_template_id: null,
                check_in_template_id: null,
                created_at: '2026-08-01T10:00:00Z',
              },
              assignments: [],
              created_at: '2026-08-01T10:00:00Z',
              updated_at: '2026-08-01T10:00:00Z',
            },
          ],
        },
      });
    if (path.endsWith('/coach/workflow-templates/communication') && options.workflow)
      return route.fulfill({
        json: {
          items: [
            {
              id: 903,
              name: 'После первой встречи',
              description: 'Сообщение для ручного подтверждения',
              is_active: true,
              current_version: {
                id: 904,
                version: 1,
                subject: 'Первые шаги',
                body: 'Проверьте план и напишите тренеру.',
                created_at: '2026-08-01T10:00:00Z',
              },
              drafts: [],
              created_at: '2026-08-01T10:00:00Z',
              updated_at: '2026-08-01T10:00:00Z',
            },
          ],
        },
      });
    if (/\/coach\/check-in-templates\/\d+\/responses$/.test(path)) {
      return route.fulfill({
        json: {
          items: [
            {
              id: 804,
              assignment_id: 803,
              template_id: 801,
              template_name: 'Статус недели',
              version: 1,
              due_on: operationDate,
              values: { recovery: 4, hunger: 2 },
              submitted_at: `${operationDate}T10:00:00Z`,
              replayed: false,
              client_id: 11,
              client_name: 'Анна Петрова',
            },
          ],
          total: 1,
          limit: 50,
        },
      });
    }
    if (path.endsWith('/check-ins/templates/assigned'))
      return route.fulfill({ json: { items: [] } });
    if (path.endsWith('/coach/operations/today')) return route.fulfill({ json: operations });
    if (path.endsWith('/coach/packages')) return route.fulfill({ json: operations.low_packages });
    if (path.endsWith('/coach/payments')) return route.fulfill({ json: operations.payment_facts });
    if (path.endsWith('/coach/tasks'))
      return request.method() === 'POST'
        ? route.fulfill({ json: seededTask })
        : route.fulfill({ json: [...operations.overdue_tasks, ...operations.due_tasks] });
    if (/\/coach\/tasks\/\d+\/state$/.test(path) && request.method() === 'PATCH')
      return route.fulfill({ json: { ...seededTask, state: 'completed' } });
    if (path.endsWith('/coach/agenda'))
      return route.fulfill({
        json: {
          date_from: url.searchParams.get('date_from') ?? '2026-08-20',
          date_to: url.searchParams.get('date_to') ?? '2026-08-26',
          timezone: 'Europe/Moscow',
          items: operations.sessions,
        },
      });
    if (path.endsWith('/coach/assigned-programs'))
      return route.fulfill({
        json: [
          {
            id: 701,
            client_id: 11,
            client_telegram_user_id: 3011,
            client_username: 'anna_runner',
            client_full_name: 'Анна Петрова',
            template_id: 17,
            title: 'Силовая база · четыре недели',
            goal: 'maintenance',
            level: 'intermediate',
            assigned_at: '2026-08-01T10:00:00',
            is_active: true,
            status: 'active',
            start_date: '2026-08-03',
            duration_weeks: 4,
            schedule_weekdays: [1, 3, 5],
            completed_at: null,
            workouts_total: 12,
            workouts_completed: 5,
            next_workout_date: '2026-08-22',
            current_revision_number: 2,
          },
        ],
      });
    if (path.endsWith('/programs/templates/mine') && (options.rollout || options.workflow))
      return route.fulfill({
        json: [
          {
            id: 17,
            title: 'Силовая база · четыре недели',
            goal: 'maintenance',
            level: 'intermediate',
            default_duration_weeks: 4,
          },
        ],
      });
    if (path.endsWith('/coach/program-rollouts/preview') && options.rollout)
      return route.fulfill({
        json: {
          template_id: 17,
          template_title: 'Силовая база · четыре недели',
          template_fingerprint: 'c'.repeat(64),
          targets: [
            {
              client_id: 11,
              client_name: 'Анна Петрова',
              program_id: 701,
              current_revision_number: 2,
              classification: 'compatible',
              can_apply: true,
              reason_codes: ['prescription_changes'],
              diff: [
                {
                  week_number: 1,
                  day_number: 1,
                  exercise_title: 'Присед со штангой',
                  change: 'updated',
                  current: '3×8',
                  proposed: '4×8',
                },
              ],
            },
            {
              client_id: 12,
              client_name: 'Борис Александрович С Очень Длинной Фамилией',
              program_id: 702,
              current_revision_number: 3,
              classification: 'manual_review_required',
              can_apply: false,
              reason_codes: ['schedule_mismatch'],
              diff: [],
            },
            {
              client_id: 13,
              client_name: 'Мария Орлова',
              program_id: null,
              current_revision_number: null,
              classification: 'manual_review_required',
              can_apply: false,
              reason_codes: ['no_active_program'],
              diff: [],
            },
          ],
          generated_at: '2026-10-07T10:00:00Z',
        },
      });
    if (path.endsWith('/coach/program-rollouts/apply') && options.rollout)
      return route.fulfill({
        json: {
          rollout_id: 'd'.repeat(64),
          template_id: 17,
          results: [
            {
              client_id: 11,
              client_name: 'Анна Петрова',
              program_id: 701,
              status: 'applied',
              code: 'applied',
              detail: 'Шаблон применён к будущим тренировкам.',
              workouts_updated: 6,
              current_revision_number: 3,
            },
          ],
          applied_count: 1,
          already_applied_count: 0,
          failed_count: 0,
          completed_at: '2026-10-07T10:01:00Z',
        },
      });
    if (path.endsWith('/coach/clients/11/review-workspace'))
      return route.fulfill({ json: reviewWorkspace });
    if (path.endsWith('/coach/clients/11/labels') && request.method() === 'PATCH') {
      const payload = request.postDataJSON() as { labels: string[] };
      clients[0]!.labels = payload.labels;
      return route.fulfill({ json: { client_id: 11, labels: payload.labels } });
    }
    const access = path.match(/\/coach\/clients\/(\d+)\/access$/);
    if (access) {
      const id = Number(access[1]);
      if (!clients.some((c) => c.id === id && c.status === 'active'))
        return route.fulfill({ status: 404 });
      return request.headers()['x-coach-access-details'] === 'true'
        ? route.fulfill({ json: { relationship_id: id, nutrition: true } })
        : route.fulfill({ status: 204 });
    }
    if (path.endsWith('/weekly-work'))
      return route.fulfill({
        json: { start: '2026-08-17', end: '2026-08-19', sessions: [], planned_workouts: 0 },
      });
    if (path.endsWith('/coach/clients')) return route.fulfill({ json: clients });
    if (/\/coach\/clients\/\d+\/operations$/.test(path))
      return route.fulfill({ json: { sessions: [], packages: [], payments: [], tasks: [] } });
    if (/\/coach\/clients\/\d+\/nutrition-report\.csv$/.test(path))
      return route.fulfill({
        body: '\ufeffrow_type,period_start,period_end\nsummary,2026-07-22,2026-08-20\n',
        contentType: 'text/csv; charset=utf-8',
        headers: { 'Content-Disposition': 'attachment; filename="nutrition-report.csv"' },
      });
    if (/\/coach\/clients\/\d+\/nutrition-report$/.test(path))
      return route.fulfill({ json: coachNutritionReport(url) });
    if (path.endsWith('/coach/clients/11/analytics'))
      return route.fulfill({
        json: {
          adherence_percent: 80,
          workouts_completed: 8,
          workouts_skipped: 1,
          workouts_missed: 1,
          current_streak: 3,
          weight_change_kg: -0.8,
          personal_records: [],
        },
      });
    if (path.endsWith('/coach/clients/11/training-analytics'))
      return route.fulfill({
        json: {
          muscle_group_workload: [
            {
              muscle_id: 'chest',
              muscle_name: 'Грудные',
              current: {
                completed_set_count: 12,
                primary_completed_set_count: 12,
                secondary_completed_set_count: 0,
                completed_session_count: 3,
                frequency_per_week: 0.7,
              },
              previous: null,
              completed_set_count_change: null,
              frequency_per_week_change: null,
              trend: 'no_comparable_data',
              contributing_exercises: [],
            },
          ],
        },
      });
    if (path.endsWith('/coach/clients/11/weekly-check-ins/events'))
      return route.fulfill({
        json: {
          items: [
            {
              id: 901,
              user_id: 11,
              week_start: '2026-08-10',
              week_end: '2026-08-16',
              submitted_on: '2026-08-17',
              timezone: 'Europe/Moscow',
              status: 'completed',
              summary_version: 'weekly-review-summary-v2',
              summary: {},
              note: 'Энергии на этой неделе было достаточно.',
              created_at: '2026-08-17T10:00:00',
            },
          ],
          total: 1,
          limit: 12,
          offset: 0,
        },
      });
    if (path.endsWith('/coach/clients/11/measurements'))
      return route.fulfill({
        json: [
          {
            id: 902,
            measured_on: '2026-08-18',
            weight_kg: 68.5,
            waist_cm: 86,
            custom_values: [
              { definition_id: 91, label: 'Талия', unit: 'cm', value: 86, archived: false },
            ],
          },
        ],
      });
    if (path.endsWith('/coach/clients/11/report-handoffs'))
      return route.fulfill({
        json: [
          {
            id: 903,
            trainer: { id: 1, full_name: 'Ирина Тренер', username: 'coach' },
            period: 'days_30',
            period_start: '2026-07-22',
            period_end: '2026-08-20',
            timezone: 'Europe/Moscow',
            report_contract_version: 'progress-report-v1',
            included_section_ids: ['overview', 'training', 'nutrition'],
            created_at: '2026-08-20T12:00:00',
            delivery_status: 'delivered',
            delivery_attempt: 1,
            client_comment: 'В целом стало легче держать план, спасибо за обратную связь.',
            live: true,
          },
        ],
      });
    if (path.endsWith('/coach/clients/11/workouts/501/comments')) {
      if (request.method() === 'POST') {
        const payload = request.postDataJSON() as {
          body: string;
          workout_exercise_id: number | null;
        };
        const created = {
          ...feedbackComments[0]!,
          id: 802,
          body: payload.body,
          workout_exercise_id: payload.workout_exercise_id,
          created_at: '2026-08-20T15:00:00',
        };
        feedbackComments.push(created);
        return route.fulfill({ status: 201, json: created });
      }
      return route.fulfill({ json: feedbackComments });
    }
    if (path.endsWith('/coach/clients/11/workouts'))
      return route.fulfill({
        json: [
          {
            id: 501,
            scheduled_date: '2026-08-19',
            scheduled_time: '18:30:00',
            title: 'Ноги и корпус',
            status: 'completed',
            completed_at: '2026-08-19T19:20:00',
            completed_sets: 4,
            volume_kg: 1480,
            exercises: [
              {
                workout_exercise_id: 551,
                exercise_id: 51,
                exercise_title: 'Присед со штангой',
                notes: 'Спокойный темп',
                superset_group: null,
                superset_order: null,
                sets: [
                  {
                    set_number: 1,
                    actual_reps: 8,
                    actual_weight: 60,
                    rir: '2',
                    set_kind: 'working',
                    reached_failure: false,
                    is_completed: true,
                  },
                ],
              },
            ],
          },
        ],
      });
    if (path.endsWith('/programs/exercises')) return route.fulfill({ json: [] });
    if (/\/programs\/assigned\/\d+\/lifecycle$/.test(path)) {
      const programId = Number(path.match(/\/programs\/assigned\/(\d+)\/lifecycle$/)?.[1]);
      return route.fulfill({
        json: {
          program_id: programId,
          status: 'active',
          is_active: true,
          start_date: '2026-08-03',
          duration_weeks: 8,
          current_revision_number: 2,
          current_week_number: 3,
          current_block: null,
          next_block: null,
          next_workout: {
            id: 501,
            scheduled_date: '2026-08-22',
            week_number: 3,
            day_number: 1,
            title: 'Ноги и корпус',
            status: 'planned',
          },
          next_deload: null,
          restarted_from_program_id: null,
        },
      });
    }
    if (/\/programs\/assigned\/\d+\/progression-proposals$/.test(path))
      return route.fulfill({
        json: {
          target_program_id: 701,
          target_revision_number: 2,
          target_workout_id: 501,
          scheduled_date: '2026-08-22',
          exercises: [],
        },
      });
    if (/\/programs\/assigned\/\d+\/(revisions|blocks)$/.test(path))
      return route.fulfill({ json: [] });
    if (path.endsWith('/coach/invite-links') && request.method() === 'POST')
      return route.fulfill({
        json: {
          token: 'test',
          start_param: 'coach_test',
          code: 'YFC-TEST',
          url: 'https://example.test/join/test',
          web_url: 'https://example.test/join/test',
          telegram_url: 'https://t.me/fit_bot?startapp=coach_test',
          expires_at: '2026-08-27T12:00:00',
        },
      });
    return route.fulfill({ json: [] });
  });
}

async function openCoach(page: Page) {
  await mockCoachWorkspace(page);
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  await trainerDestination(page, 'Клиенты').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Клиенты' })).toBeVisible();
}

for (const surface of ['desktop', 'mobile', 'tma'] as const) {
  test(`Issue 954: тренер проверяет и отправляет предложение (${surface})`, async ({
    page,
  }, testInfo) => {
    const mobileWidth = Number(process.env.ISSUE_954_MOBILE_WIDTH ?? 390);
    const captureSurface =
      surface === 'mobile' && mobileWidth !== 390 ? `mobile-${mobileWidth}` : surface;
    if (surface !== 'desktop') await page.setViewportSize({ width: mobileWidth, height: 844 });

    const evidence = process.env.ISSUE_954_EVIDENCE_DIR;
    const theme = process.env.ISSUE_954_THEME === 'dark' ? 'dark' : 'light';
    if (surface === 'tma') await installTelegramHarness(page, { colorScheme: theme });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (evidence)
      await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
    await mockCoachWorkspace(page);
    let sent = false;
    let proposalStatus = 'pending';
    let requestBody: Record<string, unknown> = {};
    await page.route('**/api/v1/coach-nutrition-proposals?client_id=*', async (route) => {
      await route.fulfill({
        json: sent
          ? [
              {
                id: 1,
                version: 1,
                status: proposalStatus,
                target_date: requestBody.target_date,
                request: requestBody,
                before: {
                  target: { calories: 1900, protein_g: 110, fat_g: 70, carbs_g: 210 },
                  item: { name: 'Творог', amount: '100', amount_unit: 'g' },
                },
              },
            ]
          : [],
      });
    });
    await page.route('**/api/v1/coach-nutrition-proposals/clients/11', async (route) => {
      expect(route.request().method()).toBe('POST');
      expect(route.request().postDataJSON()).toMatchObject({ calories: 2000, protein_g: 150 });
      requestBody = route.request().postDataJSON();
      sent = true;
      await route.fulfill({
        status: 201,
        json: {
          id: 1,
          version: 1,
          status: 'pending',
          target_date: requestBody.target_date,
          request: requestBody,
          before: {
            target: { calories: 1900, protein_g: 110, fat_g: 70, carbs_g: 210 },
            item: { name: 'Творог', amount: '100', amount_unit: 'g' },
          },
        },
      });
    });
    await page.goto('/coach');
    if (surface !== 'tma') await page.getByRole('button', { name: 'Тренер' }).click();
    await trainerDestination(page, 'Клиенты').click();
    await page
      .getByRole('button', { name: /Анна Петрова/ })
      .first()
      .click();
    await page.locator('#coach-client-nutrition > summary').click();
    await page.getByRole('button', { name: 'Открыть питание клиента' }).click();
    if (evidence) await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme);
    await expect(
      page.getByRole('heading', { name: 'Питание · Анна Петрова', level: 1 }),
    ).toBeFocused();
    await expect(
      page.getByRole('button', { name: 'Подробный отчёт и история целей' }),
    ).toBeVisible();
    await expect(page.getByText('Цель на', { exact: false })).toBeVisible();
    if (evidence) {
      mkdirSync(evidence, { recursive: true });
      if (surface !== 'desktop')
        await page.screenshot({
          path: path.join(
            evidence,
            `${testInfo.project.name}-${captureSurface}-${theme}-trainer-report-viewport.png`,
          ),
        });
      await page.screenshot({
        path: path.join(
          evidence,
          `${testInfo.project.name}-${captureSurface}-${theme}-trainer-report.png`,
        ),
        fullPage: true,
        style: '#appBottomNav, #appBottomNav * { visibility: hidden !important; }',
      });
    }
    await page.getByRole('button', { name: 'Предложить изменение' }).click();
    await expect(page.getByText(/Текущая цель:/)).toBeVisible();
    if (evidence)
      await page.screenshot({
        path: path.join(
          evidence,
          `${testInfo.project.name}-${captureSurface}-${theme}-trainer-edit.png`,
        ),
        fullPage: true,
        style: '#appBottomNav, #appBottomNav * { visibility: hidden !important; }',
      });
    await page.getByLabel('Энергия, ккал', { exact: true }).fill('2000');
    await page.getByLabel('Белки, г', { exact: true }).fill('150');
    await page.getByLabel('Жиры, г', { exact: true }).fill('70');
    await page.getByLabel('Углеводы, г', { exact: true }).fill('180');
    await page.getByRole('combobox', { name: 'Приём пищи' }).selectOption('41');
    await page.getByLabel('Предлагаемое количество, г').fill('150');
    await page.getByRole('button', { name: 'Проверить изменения' }).click();
    await expect(page.getByRole('region', { name: 'Проверка предложения' })).toContainText('2000');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    if (evidence) {
      mkdirSync(evidence, { recursive: true });
      if (surface !== 'desktop')
        await page.screenshot({
          path: path.join(
            evidence,
            `${testInfo.project.name}-${captureSurface}-${theme}-trainer-review-viewport.png`,
          ),
        });
      await page.screenshot({
        path: path.join(
          evidence,
          `${testInfo.project.name}-${captureSurface}-${theme}-trainer-review.png`,
        ),
        fullPage: true,
        style: '#appBottomNav, #appBottomNav * { visibility: hidden !important; }',
      });
    }
    expect(sent).toBe(false);
    await page.getByRole('button', { name: 'Отправить предложение' }).click();
    await expect.poll(() => sent).toBe(true);
    await expect(page.getByRole('heading', { name: 'Ожидает ответа' })).toBeVisible();
    if (evidence)
      await page.screenshot({
        path: path.join(
          evidence,
          `${testInfo.project.name}-${captureSurface}-${theme}-trainer-sent.png`,
        ),
        fullPage: true,
        style: '#appBottomNav, #appBottomNav * { visibility: hidden !important; }',
      });
    for (const [status, label] of [
      ['accepted', 'Принято'],
      ['rejected', 'Отклонено'],
    ] as const) {
      proposalStatus = status;
      await page.reload();
      await page.locator('#coach-client-nutrition > summary').click();
      await page.getByRole('button', { name: 'Открыть питание клиента' }).click();
      await page.getByRole('button', { name: new RegExp(label) }).click();
      await expect(
        page.getByRole('heading', {
          name: status === 'accepted' ? 'Предложение принято' : 'Предложение отклонено',
        }),
      ).toBeVisible();
      if (evidence)
        await page.screenshot({
          path: path.join(
            evidence,
            `${testInfo.project.name}-${captureSurface}-${theme}-trainer-${status}.png`,
          ),
          fullPage: true,
          style: '#appBottomNav, #appBottomNav * { visibility: hidden !important; }',
        });
    }
    if (surface === 'tma') {
      await new TelegramHarness(page).clickBack();
      await expect(page.getByRole('heading', { name: 'Предложение отклонено' })).toBeHidden();
      await expect(
        page.getByRole('button', { name: 'Подробный отчёт и история целей' }),
      ).toBeVisible();
      await new TelegramHarness(page).clickBack();
      await expect(page.getByRole('heading', { name: 'Анна Петрова', exact: true })).toBeVisible();
    }
  });
}

function trainerPrimaryNavigation(page: Page) {
  return page
    .getByRole('navigation', { name: 'Основная навигация' })
    .locator('.app-bottom-nav__primary');
}

function trainerDestination(page: Page, name: string) {
  if ((page.viewportSize()?.width ?? 1280) >= 900) {
    return page.getByRole('tablist', { name: 'Разделы тренера' }).getByRole('tab', {
      name,
      exact: true,
    });
  }
  return trainerPrimaryNavigation(page).getByRole('link', { name, exact: true });
}

test('desktop Coach OS uses workspace tabs and preserves trainer return on personal navigation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockCoachWorkspace(page, { attention: 'actionable' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер', exact: true }).click();
  const tabs = page.getByRole('tablist', { name: 'Разделы тренера' });
  await expect(tabs.getByRole('tab', { name: 'Сегодня' })).toHaveAttribute('aria-selected', 'true');
  await tabs.getByRole('tab', { name: 'Сегодня' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL('/coach?tab=clients');
  await expect(tabs.getByRole('tab', { name: 'Клиенты' })).toBeFocused();
  await tabs.getByRole('tab', { name: 'Программы' }).click();
  await expect(page).toHaveURL('/coach?tab=programs');
  await expect(tabs.getByRole('tab', { name: 'Программы' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const nav = page.getByRole('navigation', { name: 'Основная навигация' });
  const personal = nav.getByRole('button', { name: 'Личные разделы' });
  await expect(personal).toHaveAttribute('aria-expanded', 'false');
  await personal.click();
  await expect(nav.getByRole('link', { name: 'Тренер', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await nav.getByRole('link', { name: 'Питание', exact: true }).click();
  expect(new URL(page.url()).searchParams.get('trainer_return')).toBe('/coach?tab=programs');
  await page.getByRole('link', { name: 'В кабинет тренера', exact: true }).click();
  await expect(page).toHaveURL('/coach?tab=programs');
  await tabs.getByRole('tab', { name: 'Программы' }).focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(tabs).toBeHidden();
  await expect(nav.getByRole('link', { name: 'Программы', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect(nav.getByRole('link', { name: 'Программы', exact: true })).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(tabs.getByRole('tab', { name: 'Программы' })).toBeFocused();
  const invite = page.getByRole('button', { name: 'Пригласить клиента', exact: true }).first();
  await invite.focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(invite).toBeFocused();
  await page.setViewportSize({ width: 1280, height: 900 });
  await personal.click();
  await nav.getByRole('link', { name: 'Питание', exact: true }).focus();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(nav.getByRole('link', { name: 'Программы', exact: true })).toBeFocused();
});

test('wide Telegram Coach OS retains its existing navigation', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await installTelegramHarness(page, { colorScheme: 'dark' });
  await mockCoachWorkspace(page, { attention: 'actionable' });
  await page.goto('/coach?tgWebAppPlatform=android');
  await expect(page.getByRole('navigation', { name: 'Разделы тренера' })).toHaveCount(0);
  const nav = page.getByRole('navigation', { name: 'Основная навигация' });
  await nav.getByRole('link', { name: 'Программы', exact: true }).click();
  await expect(nav.getByRole('link', { name: 'Программы', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('Issue 954: отзыв убирает ранее загруженные данные питания', async ({ page }) => {
  await mockCoachWorkspace(page);
  let revoked = false;
  await page.route('**/api/v1/coach-nutrition-proposals/clients/11/day?*', (route) => {
    if (revoked) return route.fulfill({ status: 404, json: { detail: 'План недоступен' } });
    const date = new URL(route.request().url()).searchParams.get('target_date');
    return route.fulfill({
      json: {
        target_id: 44,
        day: {
          plan_date: date,
          revision: 0,
          targets: { energy_kcal: 1900, protein_g: 110, fat_g: 70, carbs_g: 210 },
          slots: [],
        },
        program: null,
        program_day: null,
        binding: null,
      },
    });
  });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  await trainerDestination(page, 'Клиенты').click();
  await page.locator('.coach-client-row__main').filter({ hasText: 'Анна Петрова' }).click();
  await page.locator('#coach-client-nutrition > summary').click();
  await page.getByRole('button', { name: 'Открыть питание клиента' }).click();
  await expect(page.locator('.coach-nutrition-assigned')).toContainText('1900');
  revoked = true;
  await page.getByRole('button', { name: 'Предложить изменение' }).click();
  await page.getByLabel('Будущая дата').fill('2030-01-11');
  await expect(page.getByText('Доступ к питанию закрыт')).toBeVisible();
  await expect(page.locator('.coach-nutrition-assigned')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Предложить изменение' })).toHaveCount(0);
});

for (const surface of ['desktop', 'mobile', 'tma'] as const) {
  test(`Issue 954: отозванное питание скрыто (${surface})`, async ({ page }, testInfo) => {
    const mobileWidth = Number(process.env.ISSUE_954_MOBILE_WIDTH ?? 390);
    const captureSurface =
      surface === 'mobile' && mobileWidth !== 390 ? `mobile-${mobileWidth}` : surface;
    if (surface !== 'desktop') await page.setViewportSize({ width: mobileWidth, height: 844 });

    const evidence = process.env.ISSUE_954_EVIDENCE_DIR;
    const theme = process.env.ISSUE_954_THEME === 'dark' ? 'dark' : 'light';
    if (surface === 'tma') await installTelegramHarness(page, { colorScheme: theme });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (evidence)
      await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
    await mockCoachWorkspace(page);
    await page.route('**/api/v1/coach-nutrition-proposals/clients/11/day?*', (route) =>
      route.fulfill({ status: 404, json: { detail: 'План недоступен' } }),
    );
    await page.goto('/coach');
    if (surface !== 'tma') await page.getByRole('button', { name: 'Тренер' }).click();
    await trainerDestination(page, 'Клиенты').click();
    await page
      .getByRole('button', { name: /Анна Петрова/ })
      .first()
      .click();
    await page.locator('#coach-client-nutrition > summary').click();
    await page.getByRole('button', { name: 'Открыть питание клиента' }).click();
    if (evidence) await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme);
    await expect(page.getByText('Доступ к питанию закрыт')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Предложить изменение' })).toHaveCount(0);
    await expect(page.getByText('Творог', { exact: false })).toHaveCount(0);
    if (evidence) {
      mkdirSync(evidence, { recursive: true });
      await page.screenshot({
        path: path.join(
          evidence,
          `${testInfo.project.name}-${captureSurface}-${theme}-trainer-revoked.png`,
        ),
        fullPage: true,
        style: '#appBottomNav, #appBottomNav * { visibility: hidden !important; }',
      });
    }
  });
}

for (const scenario of ['empty', 'program', 'error', 'loading'] as const) {
  for (const surface of ['desktop', 'mobile', 'tma'] as const) {
    test(`Issue 954: состояние ${scenario} (${surface})`, async ({ page }, testInfo) => {
      const mobileWidth = Number(process.env.ISSUE_954_MOBILE_WIDTH ?? 390);
      const captureSurface =
        surface === 'mobile' && mobileWidth !== 390 ? `mobile-${mobileWidth}` : surface;
      if (surface !== 'desktop') await page.setViewportSize({ width: mobileWidth, height: 844 });

      const evidence = process.env.ISSUE_954_EVIDENCE_DIR;
      const theme = process.env.ISSUE_954_THEME === 'dark' ? 'dark' : 'light';
      if (surface === 'tma') await installTelegramHarness(page, { colorScheme: theme });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      if (evidence)
        await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
      await mockCoachWorkspace(page);
      if (scenario === 'empty' || scenario === 'program') {
        await page.route('**/api/v1/coach-nutrition-proposals/clients/11/day?*', (route) =>
          route.fulfill({
            json: {
              target_id: null,
              day: {
                plan_date: new URL(route.request().url()).searchParams.get('target_date'),
                revision: 0,
                targets: null,
                slots: [],
              },
              program: scenario === 'program' ? { title: 'Новая программа' } : null,
              program_day: null,
              binding: scenario === 'program' ? { program_changed: true } : null,
            },
          }),
        );
      }
      if (scenario === 'empty' || scenario === 'error' || scenario === 'loading') {
        await page.route('**/api/v1/coach/clients/11/nutrition-report?*', async (route) => {
          if (scenario === 'error')
            return route.fulfill({ status: 500, json: { detail: 'Ошибка загрузки' } });
          if (scenario === 'loading') {
            await new Promise((resolve) => setTimeout(resolve, 5000));
          }
          const report = coachNutritionReport(new URL(route.request().url()));
          if (scenario === 'empty') {
            const emptyMetric = (metric: typeof report.summary.calories) => ({
              ...metric,
              average: null,
              sample_days: 0,
            });
            return route.fulfill({
              json: {
                ...report,
                insights: [],
                daily: report.daily.map((day) => ({ ...day, status: 'missing' })),
                summary: {
                  ...report.summary,
                  logged_days: 0,
                  complete_days: 0,
                  incomplete_days: 0,
                  missing_days: report.summary.eligible_days,
                  calories: emptyMetric(report.summary.calories),
                  protein_g: emptyMetric(report.summary.protein_g),
                  fat_g: emptyMetric(report.summary.fat_g),
                  carbs_g: emptyMetric(report.summary.carbs_g),
                },
              },
            });
          }
          return route.fulfill({ json: report });
        });
      }
      await page.goto('/coach');
      if (surface !== 'tma') await page.getByRole('button', { name: 'Тренер' }).click();
      await trainerDestination(page, 'Клиенты').click();
      await page
        .getByRole('button', { name: /Анна Петрова/ })
        .first()
        .click();
      await page.locator('#coach-client-nutrition > summary').click();
      await page.getByRole('button', { name: 'Открыть питание клиента' }).click();
      if (evidence) await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme);
      if (scenario === 'program') {
        await page.getByRole('button', { name: 'Предложить изменение' }).click();
        await expect(page.getByText('Программа изменилась после назначения цели.')).toBeVisible();
      }
      if (scenario === 'empty')
        await expect(page.locator('.coach-nutrition-metrics')).toContainText('—');
      if (scenario === 'error')
        await expect(page.locator('.coach-nutrition-report').getByRole('alert')).toBeVisible({
          timeout: 15000,
        });
      if (scenario === 'loading')
        await expect(page.getByText('Собираем отчёт по питанию…')).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      if (evidence) {
        mkdirSync(evidence, { recursive: true });
        await page.screenshot({
          path: path.join(
            evidence,
            `${testInfo.project.name}-${captureSurface}-${theme}-trainer-${scenario}.png`,
          ),
          fullPage: true,
          style: '#appBottomNav, #appBottomNav * { visibility: hidden !important; }',
        });
      }
    });
  }
}

async function captureTask291Evidence(page: Page, name: string) {
  if (!captureTask291 || !task291EvidenceDir) return;
  await page.screenshot({ path: `${task291EvidenceDir}/${name}.png`, fullPage: true });
}

async function captureTask387Evidence(page: Page, name: string) {
  if (!task387EvidenceDir) return;
  await page.screenshot({ path: `${task387EvidenceDir}/${name}.png`, fullPage: true });
}

async function captureTask388Evidence(page: Page, name: string) {
  if (!task388EvidenceDir) return;
  await page.screenshot({ path: `${task388EvidenceDir}/${name}.png`, fullPage: true });
}

async function captureTask388ViewportEvidence(page: Page, name: string) {
  if (!task388EvidenceDir) return;
  await page.screenshot({ path: `${task388EvidenceDir}/${name}.png` });
}

async function assertAboveMobileDock(page: Page, locator: Locator) {
  const targetBox = await locator.boundingBox();
  const dockBox = await page.locator('#appBottomNav').boundingBox();
  expect((targetBox?.y ?? 0) + (targetBox?.height ?? 0)).toBeLessThanOrEqual(dockBox?.y ?? 0);
}

async function assertCoachNavigationFits(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 });
  if (width >= 900) {
    const tabs = page.getByRole('tablist', { name: 'Разделы тренера' });
    await expect(tabs).toBeVisible();
    await expect(tabs.getByRole('tab')).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    return;
  }
  const duplicateNavigation = page.getByRole('navigation', { name: 'Разделы тренера' });
  const primaryNavigation = trainerPrimaryNavigation(page);
  const navigation = page.getByRole('navigation', { name: 'Основная навигация' });
  await expect(duplicateNavigation).toHaveCount(0);
  await expect(primaryNavigation).toBeVisible();
  await expect(primaryNavigation.getByRole('link')).toHaveCount(4);
  await expect(primaryNavigation.getByRole('link', { name: 'Ещё', exact: true })).toBeVisible();
  await expect
    .poll(() =>
      primaryNavigation
        .getByRole('link', { name: 'Ещё', exact: true })
        .evaluate((link) => (link as HTMLElement).innerText),
    )
    .toBe('Ещё');

  const geometry = await navigation.evaluate((element) => {
    const navigationRect = element.getBoundingClientRect();
    const linkRects = Array.from(element.querySelectorAll('.app-bottom-nav__primary a')).map(
      (link) => {
        const rect = link.getBoundingClientRect();
        return { left: rect.left, right: rect.right, width: rect.width };
      },
    );
    return {
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
      left: navigationRect.left,
      right: navigationRect.right,
      linkRects,
    };
  });
  expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.clientWidth);
  expect(geometry.left).toBeGreaterThanOrEqual(0);
  expect(geometry.right).toBeLessThanOrEqual(width);
  for (const link of geometry.linkRects) {
    expect(link.left).toBeGreaterThanOrEqual(geometry.left);
    expect(link.right).toBeLessThanOrEqual(geometry.right);
    expect(link.width).toBeGreaterThan(0);
  }
}

for (const width of [320, 360, 393, 430, 1280]) {
  for (const theme of ['dark', 'light'] as const) {
    test(`unified selected controls in Coach OS ${width} ${theme}`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
      await openCoach(page);
      await expectSelectedChoice(trainerDestination(page, 'Клиенты'));
      await expectSelectedChoice(
        page
          .getByRole('navigation', { name: 'Режим работы' })
          .getByRole('link', { name: 'Клиенты', exact: true }),
      );
      await trainerDestination(page, 'Ещё').click();
      await page.getByRole('button', { name: 'Расписание и встречи' }).click();
      const modes = page.getByRole('tablist', { name: 'Режим просмотра расписания' });
      const week = modes.getByRole('tab', { name: 'Неделя', exact: true });
      await week.click();
      await expectSelectedChoice(week);
      await expect(modes.getByRole('tab', { name: 'День', exact: true })).toHaveCSS(
        'box-shadow',
        'none',
      );
      await week.focus();
      await page.keyboard.press('Home');
      const day = modes.getByRole('tab', { name: 'День', exact: true });
      await expect(day).toBeFocused();
      await expect(day).toHaveAttribute('aria-selected', 'true');
      await expect(day).toHaveCSS('outline-style', 'solid');
      await expectSelectedChoice(day);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBe(true);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: testInfo.outputPath(`selection-segmented-${width}-${theme}.png`),
      });
      if (width === 1280) {
        await page.emulateMedia({ forcedColors: 'active' });
        await expect(day).toHaveCSS('background-image', 'none');
        await expect(day).toHaveCSS('box-shadow', 'none');
        if (await page.evaluate(() => CSS.supports('forced-color-adjust', 'none'))) {
          await expect(day).toHaveCSS('forced-color-adjust', 'none');
        }
        const forced = await day.evaluate((element) => {
          const style = getComputedStyle(element);
          return { background: style.backgroundColor, color: style.color };
        });
        expect(forced.background).not.toBe('rgba(0, 0, 0, 0)');
        expect(forced.background).not.toBe(forced.color);
        await expect(day).toHaveCSS('outline-style', 'solid');
        await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'no-preference' });
        const durations = await day.evaluate((element) =>
          getComputedStyle(element).transitionDuration.split(',').map(Number.parseFloat),
        );
        expect(durations.some((duration) => duration > 0)).toBe(true);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        expect(
          await day.evaluate((element) =>
            getComputedStyle(element)
              .transitionDuration.split(',')
              .every((value) => parseFloat(value) <= 0.0001),
          ),
        ).toBe(true);
      }
    });
  }
}

test('#1876 недельные данные ведут к нужной тренировке и исчезают при отзыве согласия', async ({
  page,
}) => {
  await openCoach(page);
  let revoked = false;
  await page.route('**/coach/clients/11/access', (route) =>
    route.fulfill({ status: revoked ? 404 : 204 }),
  );
  await page.route('**/coach/clients/11/weekly-work', (route) =>
    route.fulfill({
      json: {
        start: '2026-08-17',
        end: '2026-08-19',
        completed_workouts: 1,
        planned_workouts: 1,
        performed_sets: 2,
        planned_sets: 21,
        repetitions: 15,
        unfinished_sets: 19,
        additional_sets: 0,
        warmup_sets: 0,
        partial_repetitions: false,
        sessions: [
          {
            workout_id: 501,
            day: '2026-08-19',
            title: 'Ноги и корпус',
            status: 'completed',
            unfinished_sets: 19,
          },
        ],
      },
    }),
  );
  await page.locator('.coach-client-row__main').filter({ hasText: 'Анна Петрова' }).click();
  const week = page.getByRole('region', { name: 'Неделя в цифрах' });
  await expect(week).toContainText('1 из 1');
  await expect(week).toContainText('2 из 21');
  await expect(week.locator('dd').last()).toHaveText('15');
  await expect(week).toContainText('завершена досрочно');
  await week.getByRole('button', { name: /Ноги и корпус/ }).click();
  await expect(page).toHaveURL(/client_id=11&workout_id=501/);
  await expect(page.locator('#coach-workout-501')).toHaveJSProperty('open', true);
  revoked = true;
  await expect(page.getByText('Ссылка недоступна', { exact: true })).toBeVisible();
  await expect(
    page.locator('#coach-workout-501, #coach-client-detail-title, [data-roster-id="11"]'),
  ).toHaveCount(0);
  await expect(week).toHaveCount(0);
});

test('операционный roster даёт факты и не загружает полную историю заранее', async ({ page }) => {
  await page.setViewportSize(
    captureLandingProductProofs ? { width: 1280, height: 972 } : { width: 1440, height: 1000 },
  );
  if (captureLandingProductProofs) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(() => localStorage.setItem('app-theme', 'light'));
  }
  const fullHistoryRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/coach\/clients\/\d+\/(workouts|training-analytics)$/.test(path)) {
      fullHistoryRequests.push(path);
    }
  });
  await openCoach(page);

  await expect(page.getByText('Состояние клиентской базы')).toHaveCount(0);
  await expect(page.getByText('Борис Александрович С Очень Длинной Фамилией')).toBeVisible();
  await expect(page.getByText('Выберите клиента', { exact: true })).toBeVisible();
  await page.locator('.coach-client-row__main').filter({ hasText: 'Анна Петрова' }).click();
  await expect(page.getByRole('heading', { name: 'Анна Петрова', exact: true })).toBeVisible();
  await page.locator('#coach-client-profile > summary').click();
  await expect(page.getByLabel('Вес, кг')).toHaveValue('78.4');
  await page.locator('#coach-client-nutrition > summary').click();
  await expect(page.locator('#coach-client-profile')).toHaveJSProperty('open', false);
  await expect(page.getByText('16 учтённых дней питания за период')).toBeVisible();
  await page.locator('#coach-client-program > summary').click();
  await expect(page.locator('.coach-client-program > .ui-badge--success')).toHaveCSS(
    'border-radius',
    '10px',
  );
  await expect(page.locator('.coach-client-program > .ui-badge--success')).toHaveCSS(
    'padding-top',
    '3px',
  );
  expect(
    (await page.locator('.coach-client-program > .ui-badge--success').boundingBox())?.height,
  ).toBeLessThanOrEqual(26);
  expect(fullHistoryRequests).toEqual([]);

  if (captureTask76) {
    await page.screenshot({
      path: '../.artifacts/screenshots/task-76/coach-nutrition-coverage-desktop-light.png',
      fullPage: true,
    });
  }

  if (captureAudit) {
    await page.screenshot({
      path: '../.artifacts/ui-audit/task-48/coach-desktop-light.png',
      fullPage: true,
    });
  }
  if (captureLandingProductProofs) {
    await page.screenshot({
      path: '../.artifacts/runtime/tests/product-proofs/landing-trainer-desktop-light.png',
    });
  }

  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await expectSelectedChoice(trainerDestination(page, 'Клиенты'));
  await expect(page.getByLabel('Найти клиента')).toHaveCSS('background-color', 'rgb(20, 23, 23)');
  await expect(page.getByRole('button', { name: 'Пригласить клиента', exact: true })).toHaveClass(
    /ui-button--secondary/,
  );
  if (captureAudit) {
    await page.screenshot({
      path: '../.artifacts/ui-audit/task-48/coach-desktop-dark.png',
      fullPage: true,
    });
  }
  if (captureLandingProductProofs) {
    await page.screenshot({
      path: '../.artifacts/runtime/tests/product-proofs/landing-trainer-desktop-dark.png',
    });
    return;
  }
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();

  await page.getByLabel('Показать').selectOption('attention');
  const clientList = page.locator('.coach-client-list');
  await expect(clientList.getByText('Анна Петрова', { exact: true })).toHaveCount(1);
  await expect(clientList.getByText('Борис Александрович С Очень Длинной Фамилией')).toBeVisible();
  await expect(clientList.getByText('Мария Орлова')).toBeVisible();

  await page.getByLabel('Найти клиента').fill('Борис');
  await expect(clientList.getByText('Мария Орлова')).toHaveCount(0);
  await expect(clientList.getByText('Борис Александрович С Очень Длинной Фамилией')).toBeVisible();
  await page.getByLabel('Найти клиента').fill('');
  await page.getByLabel('Показать').selectOption('pending');
  await expect(page.locator('.coach-client-roster .coach-client-row')).toHaveCount(1);
  await expect(page.getByText('Елена — приглашение ожидает подтверждения')).toBeVisible();
  await page.getByRole('button', { name: 'Пригласить клиента', exact: true }).first().click();
  await trainerDestination(page, 'Ещё').click();
  await page.getByRole('button', { name: 'Приглашения и подключения' }).click();
  await expect(page.getByLabel('Ссылка для браузера и Telegram')).toHaveValue(
    'https://example.test/join/test',
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
});

test('trainer loads the canonical workload contract only on request', async ({ page }) => {
  const trainingRequests: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/coach/clients/11/training-analytics')) {
      trainingRequests.push(request.url());
    }
  });
  await openCoach(page);

  await page.locator('.coach-client-row__main').filter({ hasText: 'Анна Петрова' }).click();
  await page.locator('#coach-client-progress > summary').click();
  await expect(page.getByRole('button', { name: 'Показать данные' })).toBeVisible();
  expect(trainingRequests).toEqual([]);
  await page.getByRole('button', { name: 'Показать данные' }).click();
  await expect(page.getByText('Грудные', { exact: true })).toBeVisible();
  expect(trainingRequests).toHaveLength(1);
  expect(trainingRequests[0]).toContain('/coach/clients/11/training-analytics?period_days=30');
});

test('Task 752 review workspace composes facts and keeps actions explicit on desktop and mobile', async ({
  page,
}) => {
  await openCoach(page);
  await page
    .getByRole('button', { name: /Анна Петрова/ })
    .first()
    .click();
  await page
    .getByRole('navigation', { name: 'Данные клиента' })
    .getByRole('link', { name: 'Проверка', exact: true })
    .click();

  const workspace = page.getByTestId('coach-review-workspace');
  await expect(workspace).toBeVisible();
  await expect(workspace.getByText('Значимые изменения', { exact: true })).toBeVisible();
  await expect(
    workspace.getByText('Тренеру: обсудить технику приседа.', { exact: true }),
  ).toBeVisible();
  await expect(workspace.getByText(/^Текущий итог:/)).toBeVisible();
  const draftAction0 = workspace.getByRole('button', { name: 'Подготовить черновик' });
  await draftAction0.evaluate((button) =>
    button.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  await draftAction0.click();
  const draft = workspace.getByPlaceholder('Зафиксируйте следующий шаг…');
  await expect(draft).toHaveValue(
    'За неделю завершено тренировок: 3. По плану: 3. Дней с записями питания: 5. Без записей: среда, четверг. Объём тренировок — 1200 кг. Новых личных рекордов — 2. Вес снизился на 0,5 кг. Давайте уточним питание за эти дни.',
  );
  await draft.fill('Исправленный текст тренера');
  const draftAction1 = workspace.getByRole('button', { name: 'Отклонить черновик' });
  await draftAction1.evaluate((button) =>
    button.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  await draftAction1.click();
  await expect(draft).toHaveValue('');

  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    '**/coach/clients/11/review-workspace',
    async (route) => {
      await delayed;
      await route.fallback();
    },
    { times: 1 },
  );
  const refresh = page.waitForRequest('**/coach/clients/11/review-workspace');
  await draftAction0.evaluate((button) =>
    button.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  await draftAction0.click();
  await refresh;
  await draft.fill('Ответ, написанный во время обновления');
  const loaded = page.waitForResponse('**/coach/clients/11/review-workspace');
  release();
  await loaded;
  await expect(draft).toHaveValue('Ответ, написанный во время обновления');
  await draft.fill('');
  await expect(draftAction0).toBeEnabled();

  await workspace
    .getByLabel('Основание предложения')
    .fill('Обсудить увеличение объёма после следующего review.');
  await workspace.getByLabel('Срок предложения').fill('2030-01-10T12:00');
  const proposalButton = workspace.getByRole('button', {
    name: 'Зафиксировать предложение',
    exact: true,
  });
  await proposalButton.evaluate((button) =>
    button.scrollIntoView({ block: 'center', behavior: 'instant' }),
  );
  await proposalButton.click();
  await expect(page.getByText('Действие тренера зафиксировано', { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(
    workspace.getByRole('heading', { name: 'Ответ и следующий шаг', exact: true }),
  ).toBeVisible();
});

test('Task 755 keeps client groups organizational and explains meaningful changes', async ({
  page,
}) => {
  await openCoach(page);
  await page.getByLabel('Группа').selectOption('Онлайн');
  const filteredRoster = page.locator('.coach-client-roster .coach-client-row');
  await expect(filteredRoster).toHaveCount(1);
  await expect(filteredRoster.getByText('Анна Петрова', { exact: true })).toBeVisible();

  await page
    .getByRole('button', { name: /Анна Петрова/ })
    .first()
    .click();
  await page.locator('.client-extras > summary').click();
  await expect(page.getByRole('heading', { name: 'Группы клиента', exact: true })).toBeVisible();
  await page.getByLabel('Метки через запятую').fill('Утро, онлайн');
  await page.getByRole('button', { name: 'Сохранить группы', exact: true }).click();
  await expect(page.getByText('Организационные группы сохранены', { exact: true })).toBeVisible();

  await page
    .getByRole('navigation', { name: 'Данные клиента' })
    .getByRole('link', { name: 'Проверка', exact: true })
    .click();
  const workspace = page.getByTestId('coach-review-workspace');
  await expect(workspace.getByText('Завершённые тренировки', { exact: true })).toBeVisible();
  await expect(workspace.getByText('2 → 3', { exact: true })).toBeVisible();
  await expect(workspace.getByText(/недельный итог/).first()).toBeVisible();
  await expect(
    workspace.getByText('Что проверить позже (необязательно)', { exact: true }),
  ).toBeVisible();
  await expect(
    workspace.getByRole('heading', { name: 'Следующая проверка', exact: true }),
  ).toBeVisible();
  await expect(workspace.getByText('Дата следующей проверки', { exact: true })).toBeVisible();
  await expect(
    workspace.getByRole('button', { name: 'Запланировать проверку', exact: true }),
  ).toBeVisible();
  await expect(workspace).not.toContainText(/follow-up|review|rollout/i);
  const reviewButton = workspace.getByRole('button', {
    name: 'Отметить итог проверенным',
    exact: true,
  });
  const taskActions = workspace.locator('.coach-review-workspace__task-actions');
  const actionSpacing = async () => {
    const [reviewButtonBox, taskActionsBox] = await Promise.all([
      reviewButton.boundingBox(),
      taskActions.boundingBox(),
    ]);
    if (!reviewButtonBox || !taskActionsBox) return -1;
    return taskActionsBox.y - (reviewButtonBox.y + reviewButtonBox.height);
  };
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(actionSpacing, { timeout: 5000 }).toBeGreaterThanOrEqual(12);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect.poll(actionSpacing, { timeout: 5000 }).toBeGreaterThanOrEqual(12);
});

test('Product V10 B7 keeps onboarding and communication workflows Russian and mobile-safe', async ({
  browser,
  page,
}) => {
  const assertStageLayout = async (targetPage: Page, workflow: Locator, columns: number) => {
    const stageCards = workflow.locator('.coach-workflow-templates__step');
    await expect(stageCards).toHaveCount(9);
    const stageBoxes = await stageCards.evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect();
        return { height: box.height, width: box.width, x: box.x, y: box.y };
      }),
    );
    const firstStage = stageBoxes[0];
    const firstRow = stageBoxes.slice(0, columns);
    if (!firstStage || firstRow.length !== columns) {
      throw new Error('Этапы подключения не найдены');
    }
    expect(stageBoxes.every((box) => box.width > 0 && box.height >= 44)).toBe(true);
    expect(
      await stageCards.evaluateAll((elements) =>
        elements.every((element) => {
          const input = element.querySelector('input');
          const label = element.querySelector('span');
          if (!input || !label) return false;
          const inputBox = input.getBoundingClientRect();
          const labelBox = label.getBoundingClientRect();
          const inputCenter = inputBox.top + inputBox.height / 2;
          const labelCenter = labelBox.top + labelBox.height / 2;
          return inputBox.left < labelBox.left && Math.abs(inputCenter - labelCenter) <= 1;
        }),
      ),
    ).toBe(true);
    expect(
      Math.max(...firstRow.map((box) => box.y)) - Math.min(...firstRow.map((box) => box.y)),
    ).toBeLessThanOrEqual(1);
    expect(
      firstRow.every((box, index) => index === 0 || box.x > (firstRow[index - 1]?.x ?? box.x)),
    ).toBe(true);
    if (columns === 1) {
      expect(Math.abs(firstStage.x - (stageBoxes[1]?.x ?? firstStage.x))).toBeLessThanOrEqual(1);
    }
    if (stageBoxes[columns]) {
      expect(stageBoxes[columns]?.y).toBeGreaterThan(firstStage.y);
    }
    const firstRowColumns = stageBoxes.findIndex(
      (box, index) => index > 0 && box.y > firstStage.y + 1,
    );
    expect(firstRowColumns === -1 ? stageBoxes.length : firstRowColumns).toBe(columns);
    expect(
      await targetPage.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(targetPage.viewportSize()?.width ?? 390);
  };

  const openWorkflow = async (targetPage: Page, telegram = false) => {
    await targetPage.goto(telegram ? '/coach?tgWebAppPlatform=android' : '/coach');
    if (!telegram) await targetPage.getByRole('button', { name: 'Тренер' }).click();
    await expect(targetPage.getByRole('button', { name: 'Пригласить клиента' })).toBeVisible();
    await trainerDestination(targetPage, 'Ещё').click();
    const hub = targetPage.getByTestId('coach-tools-hub');
    await hub.getByRole('button', { name: /Подключение и сообщения/ }).click();
    const workflow = targetPage.getByTestId('coach-workflow-templates');
    await expect(
      workflow.getByRole('heading', { name: 'Подключение клиентов и сообщения', exact: true }),
    ).toBeVisible();
    await expect(workflow.getByText('Первые шаги клиента', { exact: true })).toBeVisible();
    await expect(workflow.getByText('После первой встречи', { exact: true })).toBeVisible();
    expect(await workflow.textContent()).not.toMatch(
      /follow-up|review|rollout|nutrition planning/i,
    );
    if ((targetPage.viewportSize()?.width ?? 0) <= 390) {
      expect(
        await targetPage.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(390);
    }
    return workflow;
  };

  await page.addInitScript(() => localStorage.setItem('app-theme', 'light'));
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockCoachWorkspace(page, { workflow: true });
  const desktopWorkflow = await openWorkflow(page);
  await assertStageLayout(page, desktopWorkflow, 3);
  await desktopWorkflow.locator('.coach-workflow-templates__steps').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: '../.artifacts/tasks/846/deliverables/visual/desktop-light.png',
  });

  const desktopDarkContext = await browser.newContext({
    colorScheme: 'dark',
    viewport: { width: 1280, height: 900 },
  });
  const desktopDarkPage = await desktopDarkContext.newPage();
  await desktopDarkPage.addInitScript(() => localStorage.setItem('app-theme', 'dark'));
  await mockCoachWorkspace(desktopDarkPage, { workflow: true });
  const desktopDarkWorkflow = await openWorkflow(desktopDarkPage);
  await expect(desktopDarkPage.locator('html')).toHaveAttribute('data-color-scheme', 'dark');
  await assertStageLayout(desktopDarkPage, desktopDarkWorkflow, 3);
  await desktopDarkWorkflow.locator('.coach-workflow-templates__steps').scrollIntoViewIfNeeded();
  await desktopDarkPage.screenshot({
    path: '../.artifacts/tasks/846/deliverables/visual/desktop-dark.png',
  });
  await desktopDarkContext.close();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(desktopWorkflow).toBeVisible();
  const questionnaire = desktopWorkflow.getByRole('checkbox', { name: 'Анкета' });
  await expect(questionnaire).not.toBeChecked();
  await desktopWorkflow.getByText('Анкета', { exact: true }).click();
  await expect(questionnaire).toBeChecked();
  await questionnaire.click();
  await expect(questionnaire).not.toBeChecked();
  await questionnaire.focus();
  await page.keyboard.press('Space');
  await expect(questionnaire).toBeChecked();
  await assertStageLayout(page, desktopWorkflow, 1);
  const createPlan = desktopWorkflow.getByRole('button', { name: 'Создать план подключения' });
  await createPlan.scrollIntoViewIfNeeded();
  await expect(createPlan).toBeVisible();
  await assertAboveMobileDock(page, createPlan);
  await desktopWorkflow.locator('.coach-workflow-templates__steps').evaluate((element) => {
    document.documentElement.style.scrollBehavior = 'auto';
    document.body.style.scrollBehavior = 'auto';
    window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY);
  });
  await expect
    .poll(async () =>
      Math.abs(
        (await desktopWorkflow.locator('.coach-workflow-templates__steps').boundingBox())?.y ??
          Number.POSITIVE_INFINITY,
      ),
    )
    .toBeLessThanOrEqual(1);
  await page.screenshot({
    path: '../.artifacts/tasks/846/deliverables/visual/mobile-web-light.png',
  });

  for (const [width, columns] of [
    [320, 1],
    [360, 1],
    [375, 1],
    [390, 1],
    [430, 1],
    [768, 2],
    [1024, 2],
  ] as const) {
    await page.setViewportSize({ width, height: 844 });
    await assertStageLayout(page, desktopWorkflow, columns);
  }

  const tmaContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  });
  const tmaPage = await tmaContext.newPage();
  await installTelegramHarness(tmaPage, {
    colorScheme: 'dark',
    safeAreaInset: { top: 16, right: 0, bottom: 20, left: 0 },
  });
  await mockCoachWorkspace(tmaPage, { workflow: true });
  const tmaWorkflow = await openWorkflow(tmaPage, true);
  await expect(tmaPage.locator('html')).toHaveAttribute('data-color-scheme', 'dark');
  const tmaAgenda = tmaWorkflow.getByRole('checkbox', { name: 'Внутренняя повестка' });
  await expect(tmaAgenda).not.toBeChecked();
  await tmaWorkflow.getByText('Внутренняя повестка', { exact: true }).click();
  await expect(tmaAgenda).toBeChecked();
  await assertStageLayout(tmaPage, tmaWorkflow, 1);
  const tmaCreatePlan = tmaWorkflow.getByRole('button', { name: 'Создать план подключения' });
  await tmaCreatePlan.scrollIntoViewIfNeeded();
  await expect(tmaCreatePlan).toBeVisible();
  await assertAboveMobileDock(tmaPage, tmaCreatePlan);
  await tmaWorkflow.locator('.coach-workflow-templates__steps').evaluate((element) => {
    document.documentElement.style.scrollBehavior = 'auto';
    document.body.style.scrollBehavior = 'auto';
    window.scrollTo(0, element.getBoundingClientRect().top + window.scrollY);
  });
  await expect
    .poll(async () =>
      Math.abs(
        (await tmaWorkflow.locator('.coach-workflow-templates__steps').boundingBox())?.y ??
          Number.POSITIVE_INFINITY,
      ),
    )
    .toBeLessThanOrEqual(1);
  await tmaPage.screenshot({
    path: '../.artifacts/tasks/846/deliverables/visual/mocked-tma-dark.png',
  });
  await expect(tmaWorkflow).toBeVisible();
  await tmaContext.close();
});

test('Task 291 показывает action-first Today и ленивый контекст клиента', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const contextRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      /\/coach\/clients\/11\/(workouts|weekly-check-ins(?:\/events)?|measurements|report-handoffs)$/.test(
        path,
      )
    ) {
      contextRequests.push(path);
    }
  });
  await mockCoachWorkspace(page, { attention: 'actionable' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();

  await expect(page.getByRole('heading', { name: 'Очередь' })).toBeVisible();
  await expect(page.getByTestId('coach-capacity')).toBeVisible();
  await expect(page.getByText('До 10 клиентов')).toBeVisible();
  await expect(page.getByText('Нужно назначить программу')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Разделы тренера' })).toHaveCount(0);
  await expect(
    page
      .getByRole('navigation', { name: 'Основная навигация' })
      .locator('.app-bottom-nav__primary')
      .getByRole('link'),
  ).toHaveCount(4);
  await captureTask291Evidence(page, 'today-actionable-mobile-light');

  await trainerDestination(page, 'Клиенты').click();
  await page.getByLabel('Показать').selectOption('pending');
  await expect(page.locator('.coach-client-roster .coach-client-row')).toHaveCount(1);
  await expect(page.getByText('Елена — приглашение ожидает подтверждения')).toBeVisible();
  await captureTask291Evidence(page, 'client-roster-mobile-pending-light');
  await page.getByLabel('Показать').selectOption('all');
  await page.getByLabel('Найти клиента').fill('Борис');
  await expect(page.getByText('Борис Александрович С Очень Длинной Фамилией')).toBeVisible();
  await expect(page.getByText('Мария Орлова')).toHaveCount(0);
  await captureTask291Evidence(page, 'client-roster-mobile-search-light');
  await page.getByLabel('Найти клиента').fill('');
  await page.getByLabel('Найти клиента').evaluate((element) => (element as HTMLElement).blur());
  await expect(page.locator('#appBottomNav')).toBeVisible();
  await trainerDestination(page, 'Сегодня').click();
  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#appMorePanel')).toBeHidden();
  await captureTask291Evidence(page, 'today-actionable-mobile-dark');
  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#appMorePanel')).toBeHidden();

  await trainerDestination(page, 'Клиенты').click();
  await page.getByRole('button', { name: /Анна Петрова/ }).click();
  await expect(page.getByRole('heading', { name: 'Анна Петрова', exact: true })).toBeVisible();
  expect(contextRequests).toEqual([]);
  await page.locator('.client-extras > summary').click();
  await expect(page.getByText(/Талия: 86 cm/)).toBeVisible();
  const clientQuickActions = page.getByLabel('Данные клиента');
  await expect(clientQuickActions.getByRole('link', { name: 'Последние события' })).toBeVisible();
  await expect(clientQuickActions.getByRole('link', { name: 'Прогресс' })).toBeVisible();
  await expect(clientQuickActions.getByRole('link', { name: 'Отчёт' })).toBeVisible();

  await clientQuickActions.getByRole('link', { name: 'Последние события' }).click();
  await expect(page.getByTestId('coach-client-timeline')).toBeVisible();
  await expect(page.getByText('Тренировка завершена')).toBeVisible();
  await expect(page.getByText('Недельный итог отправлен')).toBeVisible();
  await expect(page.locator('[data-event-kind="measurement"] p')).toHaveText(
    'Вес 68.5 кг · Талия 86 см',
  );
  expect(contextRequests).toHaveLength(3);
  expect(new Set(contextRequests)).toEqual(
    new Set([
      '/api/v1/coach/clients/11/workouts',
      '/api/v1/coach/clients/11/weekly-check-ins/events',
      '/api/v1/coach/clients/11/measurements',
    ]),
  );
  await captureTask291Evidence(page, 'client-timeline-mobile-light');

  await clientQuickActions.getByRole('link', { name: 'Отчёт' }).click();
  const coachReportEntry = page.getByTestId('coach-report-entry');
  await expect(coachReportEntry).toBeVisible();
  await expect(coachReportEntry.getByText('Комментарий клиента')).toBeVisible();
  await expect(
    page.getByText('В целом стало легче держать план, спасибо за обратную связь.'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Открыть расширенный отчёт' })).toHaveAttribute(
    'href',
    '/app/report?period=days_30&client_id=11',
  );
  await captureTask291Evidence(page, 'client-report-handoff-mobile-light');
  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#appMorePanel')).toBeHidden();
  await clientQuickActions.getByRole('link', { name: 'Последние события' }).click();
  await expect(page.getByTestId('coach-client-timeline')).toBeVisible();
  await captureTask291Evidence(page, 'client-timeline-mobile-dark');
  await captureTask291Evidence(page, 'client-workspace-mobile-dark');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('Task 291 показывает все четыре trainer destinations на узких mobile viewport', async ({
  page,
}) => {
  await mockCoachWorkspace(page, { attention: 'actionable' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  await expect(page.getByRole('heading', { name: 'Очередь' })).toBeVisible();

  for (const width of [320, 360, 390, 430]) {
    await assertCoachNavigationFits(page, width);
    await captureTask291Evidence(page, `trainer-navigation-${width}-light`);
  }
});

test('#1276 uses the same iOS dock baseline in personal and Coach OS workspaces', async ({
  page,
}, testInfo) => {
  test.slow(); // Same-user navigation through eight mobile viewport/theme combinations.
  await mockCoachWorkspace(page, { attention: 'actionable' });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Trainer-first entry must be completed once before comparing the personal workspace.
  await page.goto('/app');
  await page.getByRole('button', { name: 'Тренер', exact: true }).click();
  await expect(page).toHaveURL('/coach');

  const dockGeometry = async () =>
    page.locator('#appBottomNav').evaluate((element) => {
      const box = element.getBoundingClientRect();
      const viewport = window.visualViewport;
      const visualBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      return {
        bottomGap: visualBottom - box.bottom,
        bottomInset: Number.parseFloat(getComputedStyle(element).bottom),
        width: box.width,
        height: box.height,
        clearance: Number.parseFloat(getComputedStyle(document.body).paddingBottom),
        scrollWidth: document.documentElement.scrollWidth,
      };
    });

  for (const scheme of ['light', 'dark'] as const) {
    for (const width of [320, 360, 393, 430] as const) {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
      await page.goto('/app?section=programs');
      await page.evaluate((theme) => localStorage.setItem('app-theme', theme), scheme);
      await page.reload();
      const personalNav = page.getByRole('navigation', { name: 'Основная навигация' });
      await expect(personalNav.getByRole('link', { name: 'План', exact: true })).toBeVisible();
      await expect(personalNav.locator('.app-bottom-nav__quick-add')).toHaveCount(1);
      const personal = await dockGeometry();
      expect(personal.clearance).toBeGreaterThan(personal.height);
      expect(personal.scrollWidth).toBeLessThanOrEqual(width);
      if (width === 393) {
        await testInfo.attach(`1276-personal-${scheme}.png`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      }

      await page.getByRole('link', { name: 'В кабинет тренера', exact: true }).click();
      const trainerChoice = page.getByRole('button', { name: 'Тренер', exact: true });
      if (await trainerChoice.isVisible()) await trainerChoice.click();
      await expect(page).toHaveURL(/\/coach/);
      const coachNav = page.getByRole('navigation', { name: 'Основная навигация' });
      await expect(coachNav.locator('.app-bottom-nav__quick-add')).toHaveCount(0);
      for (const name of ['Сегодня', 'Клиенты', 'Программы', 'Ещё']) {
        await expect(coachNav.getByRole('link', { name, exact: true })).toBeVisible();
        await coachNav.getByRole('link', { name, exact: true }).click();
        await expect(coachNav.getByRole('link', { name, exact: true })).toHaveAttribute(
          'aria-current',
          'page',
        );
        const coach = await dockGeometry();
        expect(Math.abs(personal.bottomGap - coach.bottomGap)).toBeLessThanOrEqual(2);
        expect(Math.abs(personal.bottomInset - coach.bottomInset)).toBeLessThanOrEqual(2);
        expect(coach.clearance).toBeGreaterThan(coach.height);
        expect(coach.scrollWidth).toBeLessThanOrEqual(width);
      }
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const scrolled = await dockGeometry();
      expect(Math.abs(personal.bottomGap - scrolled.bottomGap)).toBeLessThanOrEqual(2);
      if (width === 393) {
        await testInfo.attach(`1276-coach-${scheme}.png`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        });
      }
      await page.getByRole('link', { name: 'Для себя', exact: true }).click();
      await expect(page).toHaveURL(/\/app\?section=today/);
      const returned = await dockGeometry();
      expect(Math.abs(personal.bottomGap - returned.bottomGap)).toBeLessThanOrEqual(2);
    }
  }
});

test('#1276 preserves Telegram host safe-area across personal and Coach OS', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 393, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  });
  try {
    const page = await context.newPage();
    await installTelegramHarness(page, {
      platform: 'ios',
      colorScheme: 'dark',
      safeAreaInset: { top: 16, right: 0, bottom: 20, left: 0 },
      contentSafeAreaInset: { top: 0, right: 0, bottom: 8, left: 0 },
    });
    await mockCoachWorkspace(page, { attention: 'actionable' });
    const dock = page.locator('#appBottomNav');
    const measure = async () =>
      dock.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return {
          bottom: window.innerHeight - box.bottom,
          bottomInset: Number.parseFloat(getComputedStyle(element).bottom),
          navHeight: box.height,
          pageWidth: document.documentElement.scrollWidth,
          pagePaddingBottom: Number.parseFloat(getComputedStyle(document.body).paddingBottom),
        };
      });

    await page.goto('/app?section=programs');
    await expect(dock.locator('.app-bottom-nav__quick-add')).toHaveCount(1);
    const personal = await measure();
    expect(personal.bottomInset).toBeGreaterThanOrEqual(20);
    await page.getByRole('link', { name: 'В кабинет тренера', exact: true }).click();
    const trainerChoice = page.getByRole('button', { name: 'Тренер', exact: true });
    if (await trainerChoice.isVisible()) await trainerChoice.click();
    await expect(page).toHaveURL(/\/coach/);
    await expect(dock.locator('.app-bottom-nav__quick-add')).toHaveCount(0);
    const coach = await measure();
    expect(Math.abs(coach.bottom - personal.bottom)).toBeLessThanOrEqual(2);
    expect(Math.abs(coach.bottomInset - personal.bottomInset)).toBeLessThanOrEqual(2);
    expect(coach.pagePaddingBottom).toBeGreaterThanOrEqual(coach.navHeight);
    expect(coach.pageWidth).toBeLessThanOrEqual(393);
    await page.getByRole('link', { name: 'Для себя', exact: true }).click();
    const returned = await measure();
    expect(Math.abs(returned.bottom - personal.bottom)).toBeLessThanOrEqual(2);
  } finally {
    await context.close();
  }
});

test('Stage 1 сохраняет trainer-first entry и явное переключение рабочего контекста', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockCoachWorkspace(page, { attention: 'actionable' });

  await page.goto('/app');
  await page.getByRole('button', { name: 'Тренер', exact: true }).click();
  await expect(page).toHaveURL('/coach');
  await expect(page.getByRole('heading', { name: 'Сегодня', exact: true })).toBeVisible();

  await page.goto('/app?section=nutrition');
  await expect(page).toHaveURL('/app?section=nutrition');
  await expect(page.getByRole('link', { name: 'В кабинет тренера', exact: true })).toHaveAttribute(
    'href',
    '/coach',
  );

  await page.goto('/app');
  await expect(page).toHaveURL('/coach');
  await expect(page.getByRole('navigation', { name: 'Разделы тренера' })).toHaveCount(0);
  const primaryNavigation = page.getByRole('navigation', { name: 'Основная навигация' });
  await expect(primaryNavigation.getByRole('link', { name: 'Сегодня', exact: true })).toBeVisible();
  await expect(primaryNavigation.getByRole('link', { name: 'Клиенты', exact: true })).toBeVisible();
  await expect(
    primaryNavigation.getByRole('link', { name: 'Программы', exact: true }),
  ).toBeVisible();
  await expect(primaryNavigation.getByRole('link', { name: 'Ещё', exact: true })).toBeVisible();
  await expect(primaryNavigation.getByRole('link', { name: 'Для себя', exact: true })).toHaveCount(
    0,
  );
  const mobileDockGeometry = await page.locator('#appBottomNav').evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const rootStyle = getComputedStyle(document.documentElement);
    return {
      position: getComputedStyle(element).position,
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      bottomInset: Number.parseFloat(getComputedStyle(element).bottom),
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      navHeight: Number.parseFloat(rootStyle.getPropertyValue('--app-bottom-nav-height')),
      bodyPaddingBottom: Number.parseFloat(getComputedStyle(document.body).paddingBottom),
    };
  });
  expect(mobileDockGeometry.position).toBe('fixed');
  expect(mobileDockGeometry.left).toBeGreaterThanOrEqual(0);
  expect(mobileDockGeometry.right).toBeLessThanOrEqual(mobileDockGeometry.viewportWidth);
  expect(mobileDockGeometry.bottomInset).toBeGreaterThan(0);
  expect(mobileDockGeometry.bottom + mobileDockGeometry.bottomInset).toBeCloseTo(
    mobileDockGeometry.viewportHeight,
    0,
  );
  expect(mobileDockGeometry.bodyPaddingBottom).toBeGreaterThanOrEqual(mobileDockGeometry.navHeight);
  await captureTask387Evidence(page, '390-light-trainer-today');

  await primaryNavigation.getByRole('link', { name: 'Программы', exact: true }).click();
  await expect(page).toHaveURL('/coach?tab=programs');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Программы', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Разделы тренера' })).toHaveCount(0);
  await expect(
    primaryNavigation.getByRole('link', { name: 'Программы', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await captureTask387Evidence(page, '390-programs-trainer');

  await page.getByRole('link', { name: 'Для себя', exact: true }).click();
  await expect(page).toHaveURL(/\/app\?section=today&trainer_return=/);
  expect(new URL(page.url()).searchParams.get('trainer_return')).toBe('/coach?tab=programs');
  await expect(page.getByRole('link', { name: 'В кабинет тренера', exact: true })).toHaveAttribute(
    'href',
    '/coach?tab=programs',
  );
  await expect(
    page
      .getByRole('navigation', { name: 'Основная навигация' })
      .locator('.app-bottom-nav__primary')
      .getByRole('link', { name: 'Сегодня', exact: true }),
  ).toHaveAttribute('aria-current', 'page');
  await captureTask387Evidence(page, '390-personal-after-switch');

  await page.getByRole('link', { name: 'Питание', exact: true }).click();
  await expect(page).toHaveURL(/\/app\?section=nutrition&trainer_return=/);
  expect(new URL(page.url()).searchParams.get('trainer_return')).toBe('/coach?tab=programs');
  await page.getByRole('link', { name: 'В кабинет тренера', exact: true }).click();
  await expect(page).toHaveURL('/coach?tab=programs');

  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#appMorePanel')).toBeHidden();
  await expect(
    page.getByRole('heading', { level: 1, name: 'Программы', exact: true }),
  ).toBeVisible();
  await captureTask387Evidence(page, '390-dark-trainer');

  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#appMorePanel')).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(trainerDestination(page, 'Программы')).toHaveAttribute('aria-selected', 'true');
  await captureTask387Evidence(page, '1440-trainer-programs');

  await page.setViewportSize({ width: 320, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('Issue 388 оставляет Today компактным и ведёт CRM-факты в focused destinations', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockCoachWorkspace(page, { attention: 'actionable', operations: 'seeded' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();

  await expect(page.getByRole('heading', { name: 'Сегодня', exact: true })).toBeVisible();
  await expect(page.getByTestId('coach-tools-hub')).toHaveCount(0);
  await expect(page.locator('.coach-inbox')).toBeVisible();
  await expect(page.locator('.coach-operations__overview')).toHaveCount(0);
  await expect(page.getByText('Проверить технику приседа', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await expect(page.getByRole('button', { name: 'Открыть клиентов', exact: true })).toHaveCount(0);
  const clientsCta = page.getByRole('button', { name: /Открыть список клиентов/ });
  await expect(clientsCta).toHaveCount(1);
  const clientsCard = page.locator('.coach-today__section--compact');
  await expect(clientsCta).toBeVisible();
  const clientsCtaBox = await clientsCta.boundingBox();
  const clientsCardBox = await clientsCard.boundingBox();
  expect(clientsCtaBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(clientsCtaBox?.width ?? 0).toBeGreaterThanOrEqual((clientsCardBox?.width ?? 0) - 48);
  const todayInviteCta = page.getByRole('button', { name: 'Пригласить клиента', exact: true });
  await expect(todayInviteCta).toBeVisible();
  const todayInviteCtaBox = await todayInviteCta.boundingBox();
  const firstAction = page.locator('.coach-day-list > li:first-child > a');
  const rowBox = await page.locator('.coach-day-list > li:first-child').boundingBox();
  expect(todayInviteCtaBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(todayInviteCtaBox?.width ?? 0).toBeGreaterThanOrEqual(44);
  expect((await firstAction.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(
    (rowBox?.width ?? 0) - 2,
  );
  await firstAction.scrollIntoViewIfNeeded();
  await assertAboveMobileDock(page, firstAction);
  await todayInviteCta.scrollIntoViewIfNeeded();
  await assertAboveMobileDock(page, todayInviteCta);
  await captureTask388ViewportEvidence(page, '390-today-invite-cta');
  await clientsCta.scrollIntoViewIfNeeded();
  await captureTask388ViewportEvidence(page, '390-clients-cta-full-width');

  await captureTask388Evidence(page, '390-today-light');

  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#appMorePanel')).toBeHidden();
  await captureTask388Evidence(page, '390-today-dark');
  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#appMorePanel')).toBeHidden();

  const primaryNavigation = trainerPrimaryNavigation(page);
  await primaryNavigation.getByRole('link', { name: 'Ещё', exact: true }).click();
  await expect(page).toHaveURL('/coach?tab=tools');
  await expect(page.getByTestId('coach-tools-hub')).toBeVisible();
  await captureTask388Evidence(page, '390-tools-hub');

  await page.getByRole('button', { name: 'Расписание и встречи' }).click();
  await expect(page).toHaveURL('/coach?tab=tools&tool=schedule');
  await expect(page.getByRole('heading', { name: 'Встречи', exact: true })).toBeVisible();
  await expect(page.locator('.coach-operations__agenda')).toBeVisible();
  await expect(page.getByTestId('coach-session-601')).toBeVisible();
  await captureTask388Evidence(page, '390-schedule');

  await page.goBack();
  await expect(page).toHaveURL('/coach?tab=tools');
  await expect(page.getByTestId('coach-tools-hub')).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL('/coach?tab=tools&tool=schedule');
  await expect(page.getByTestId('coach-session-601')).toBeVisible();
  await primaryNavigation.getByRole('link', { name: 'Ещё', exact: true }).click();

  await page.getByRole('button', { name: 'Задачи' }).click();
  await expect(page).toHaveURL('/coach?tab=tools&tool=tasks');
  await expect(
    page.getByRole('heading', { name: 'Задачи клиентов', exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByText('Проверить технику приседа', { exact: true })).toBeVisible();
  await captureTask388Evidence(page, '390-tasks');
  await primaryNavigation.getByRole('link', { name: 'Ещё', exact: true }).click();

  await page.getByRole('button', { name: 'Пакеты и оплаты' }).click();
  await expect(page).toHaveURL('/coach?tab=tools&tool=finance');
  await expect(page.getByRole('heading', { name: 'Пакеты и оплаты', exact: true })).toBeVisible();
  const record = page.locator('.payment-record');
  await expect(record.getByText('Сопровождение · август', { exact: true })).toBeVisible();
  await expect(record.getByText('Остаток по пакету')).toBeVisible();
  await expect(record.getByRole('progressbar', { name: 'Оплачено за пакет' })).toHaveAttribute(
    'value',
    '150000',
  );
  await expect(page.getByText(/Сопровождение · август · осталось 2 из 10/)).toBeVisible();
  await expect(page.getByText('Частично оплачено', { exact: true })).toBeVisible();
  const newPackageCta = page.getByRole('button', { name: 'Новый пакет', exact: true });
  const recordPaymentCta = page.getByRole('button', { name: 'Учесть оплату', exact: true });
  const newPackageBox = await newPackageCta.boundingBox();
  const recordPaymentBox = await recordPaymentCta.boundingBox();
  expect(newPackageBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(recordPaymentBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(recordPaymentBox?.y ?? 0).toBeGreaterThanOrEqual(
    (newPackageBox?.y ?? 0) + (newPackageBox?.height ?? 0) + 8,
  );
  await newPackageCta.scrollIntoViewIfNeeded();
  await assertAboveMobileDock(page, newPackageCta);
  await captureTask388ViewportEvidence(page, '390-finance-actions');
  await captureTask388Evidence(page, '390-finance');
  await primaryNavigation.getByRole('link', { name: 'Ещё', exact: true }).click();

  await page.getByRole('button', { name: 'Приглашения и подключения' }).click();
  const createInviteCta = page.getByRole('button', { name: 'Создать приглашение', exact: true });
  const pendingInvitesCta = page.getByRole('button', {
    name: /Открыть ожидающие подключения/,
  });
  await expect(createInviteCta).toBeVisible();
  await expect(pendingInvitesCta).toBeVisible();
  const createInviteBox = await createInviteCta.boundingBox();
  const pendingInvitesBox = await pendingInvitesCta.boundingBox();
  const inviteCardBox = await page.locator('.coach-invite-panel').boundingBox();
  expect(createInviteBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(createInviteBox?.width ?? 0).toBeGreaterThanOrEqual((inviteCardBox?.width ?? 0) - 48);
  expect(pendingInvitesBox?.height ?? 0).toBeGreaterThanOrEqual(44);
  await pendingInvitesCta.scrollIntoViewIfNeeded();
  await assertAboveMobileDock(page, pendingInvitesCta);
  await captureTask388ViewportEvidence(page, '390-invitations-actions');
  await captureTask388Evidence(page, '390-invitations');

  await primaryNavigation.getByRole('link', { name: 'Клиенты', exact: true }).click();
  await expect(page.getByLabel('Найти клиента')).toBeVisible();
  await captureTask388Evidence(page, '390-clients');
  await primaryNavigation.getByRole('link', { name: 'Программы', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Программы клиентов', exact: true }),
  ).toBeVisible();
  await captureTask388Evidence(page, '390-programs');

  await primaryNavigation.getByRole('link', { name: 'Сегодня', exact: true }).click();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(page.getByRole('heading', { level: 1, name: 'Сегодня', exact: true })).toBeVisible();
  await expect(trainerDestination(page, 'Сегодня')).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('.coach-operations__agenda')).toHaveCount(0);
  await captureTask388Evidence(page, '1440-today-light');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
});

test('Task 291 сохраняет плотную desktop-композицию и Light/Dark контраст', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockCoachWorkspace(page, { attention: 'actionable' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  await expect(page.getByRole('heading', { name: 'Очередь' })).toBeVisible();
  await captureTask291Evidence(page, 'today-actionable-desktop-light');
  await page.setViewportSize({ width: 1280, height: 900 });
  await captureTask291Evidence(page, 'today-actionable-desktop-1280-light');
  await page.setViewportSize({ width: 1440, height: 900 });

  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await captureTask291Evidence(page, 'today-actionable-desktop-dark');
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();

  await trainerDestination(page, 'Клиенты').click();
  await page.locator('.coach-client-row__main').filter({ hasText: 'Анна Петрова' }).click();
  await expect(page.getByRole('heading', { name: 'Анна Петрова', exact: true })).toBeVisible();
  await captureTask291Evidence(page, 'client-workspace-desktop-light');
  await page.getByLabel('Данные клиента').getByRole('link', { name: 'Последние события' }).click();
  await expect(page.getByTestId('coach-client-timeline')).toBeVisible();
  await captureTask291Evidence(page, 'client-timeline-desktop-light');
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await captureTask291Evidence(page, 'client-workspace-desktop-dark');
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();

  for (const width of [320, 360, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  }
});

test('Task 291 спокойно показывает отсутствие срочных действий', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockCoachWorkspace(page, { review: 'empty' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  await expect(page.getByRole('heading', { name: 'Очередь' })).toBeVisible();
  await expect(page.getByText('Новых действий нет')).toBeVisible();
  await expect(
    page.getByText('Здесь появится только следующий шаг, выведенный из текущих данных кабинета.'),
  ).toBeVisible();
  await captureTask291Evidence(page, 'today-no-attention-mobile-light');
});

test('trainer nutrition report stays scoped to the active client and remains read-only', async ({
  page,
}) => {
  const reportRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/nutrition-report')) reportRequests.push(request.url());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await openCoach(page);
  await page
    .getByRole('button', { name: /Анна Петрова/ })
    .first()
    .click();

  const nutrition = page.locator('#coach-client-nutrition');
  await nutrition.locator(':scope > summary').click();
  const report = nutrition.locator('#nutrition-period-report');
  await expect(report.getByRole('heading', { name: 'Отчёт по питанию' })).toBeVisible();
  await expect(report.getByText('Заполнено 1 из 30 дней')).toBeVisible();
  const days = report.locator('.nutrition-report-days');
  await expect(days).not.toHaveAttribute('open', '');
  await days.locator(':scope > summary').click();
  await expect(days).toHaveAttribute('open', '');
  await expect(
    report.getByRole('table', {
      name: 'Дневные КБЖУ, статус заполнения и действовавшая цель',
    }),
  ).toBeAttached();
  await expect(report.getByRole('link', { name: /Открыть дневник/ })).toHaveCount(0);
  expect(reportRequests.some((url) => url.includes('/coach/clients/11/nutrition-report'))).toBe(
    true,
  );
  expect(reportRequests.some((url) => url.includes('/workouts/progress/nutrition-report'))).toBe(
    false,
  );

  await report.getByRole('button', { name: 'Скачать CSV' }).click();
  await expect
    .poll(() =>
      reportRequests.some((url) => url.includes('/coach/clients/11/nutrition-report.csv')),
    )
    .toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('mobile использует список и отдельный контекст клиента', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openCoach(page);

  expect((await page.locator('.coach-os-header').boundingBox())?.height).toBeLessThan(210);
  await expect(page.getByRole('heading', { name: 'Анна Петрова', exact: true })).toBeHidden();
  await page.getByRole('button', { name: /Борис Александрович/ }).click();
  await expect(
    page.getByRole('heading', {
      name: 'Борис Александрович С Очень Длинной Фамилией',
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator('.coach-os-header')).toBeHidden();
  await expect(page.getByRole('button', { name: 'К списку клиентов' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Разделы тренера' })).toHaveCount(0);
  await expect(page.locator('.coach-client-detail__header')).toBeInViewport({ ratio: 0.99 });
  await page.locator('.client-extras > summary').click();
  await expect(page.getByText('Цель: Набор мышц')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.locator('#coach-client-program > summary').click();
  await page.getByText('Назначить новую программу').click();
  await expect(page.getByRole('heading', { name: 'Тренировочные дни' })).toBeVisible();
  const editor = page.locator('.copy-editor');
  await expect(editor).toBeVisible();
  const dayInput = editor.getByRole('textbox', { name: 'Название дня' });
  await expect(dayInput).toHaveValue('Тренировка 1');
  const dayManagement = editor.locator('.copy-editor__day-actions');
  await expect(dayManagement).not.toHaveAttribute('open', '');
  await dayManagement.locator('summary').click();
  await expect(dayManagement.getByRole('button', { name: 'Дублировать день' })).toBeVisible();
  await dayManagement.locator('summary').click();
  await expect(editor.getByRole('button', { name: 'Переместить день выше' })).toHaveCount(0);
  await expect(editor.getByRole('button', { name: 'Переместить день ниже' })).toHaveCount(0);
  await editor.getByRole('button', { name: 'Все дни' }).click();
  const allDaysDialog = page.getByRole('dialog', { name: 'Все дни программы' });
  await expect(allDaysDialog).toBeVisible();
  await expect(allDaysDialog.getByRole('button', { name: 'Изменить порядок' })).toHaveCount(0);
  await allDaysDialog.getByRole('button', { name: 'Закрыть список дней' }).click();
  await expect(allDaysDialog).toHaveCount(0);
  const exerciseRow = editor.locator('.copy-editor__exercise').first();
  expect((await exerciseRow.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const addExercise = editor.getByRole('button', { name: 'Добавить упражнение' });
  expect((await addExercise.boundingBox())?.height).toBeGreaterThanOrEqual(44);

  await exerciseRow.click();
  const parameters = page.getByRole('dialog', { name: 'Параметры упражнения' });
  await expect(parameters).toBeVisible();
  await parameters.getByRole('button', { name: 'Поиск упражнения' }).click();
  const picker = page.getByRole('dialog', { name: 'Выбор упражнения' });
  await expect(picker.getByRole('searchbox')).toBeInViewport({ ratio: 1 });
  await picker.getByRole('button', { name: 'Закрыть выбор упражнения' }).click();
  await expect(picker).toHaveCount(0);
  const trainingFields = parameters.locator('.copy-editor__metrics .field');
  await expect(trainingFields).toHaveCount(2);
  const fieldBoxes = await trainingFields.evaluateAll((fields) =>
    fields.map((field) => field.getBoundingClientRect()),
  );
  expect(fieldBoxes.every((box) => box.width >= 70)).toBe(true);
  await expect(
    parameters.getByRole('textbox', {
      name: 'Повторы, включая последовательность по подходам',
    }),
  ).toBeVisible();
  const advanced = parameters.locator('.copy-editor__advanced');
  await expect(advanced.getByText('Заметка и дополнительные параметры')).toBeVisible();
  await expect(advanced.getByText('Суперсеты, замены, комментарий')).toBeVisible();
  expect(
    (await parameters.getByRole('button', { name: 'Удалить упражнение' }).boundingBox())?.height,
  ).toBeGreaterThanOrEqual(44);
  await parameters.getByRole('button', { name: 'Закрыть параметры' }).click();

  for (const viewport of [
    { width: 430, height: 932 },
    { width: 360, height: 800 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    expect((await addExercise.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(editor.locator('.copy-editor__detail-rail')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1280);
  await page.setViewportSize({ width: 390, height: 844 });

  if (captureAudit) {
    await page.screenshot({
      path: '../.artifacts/ui-audit/task-48/coach-mobile-program-390.png',
      fullPage: true,
    });
  }
  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'dark');
  if (captureAudit) {
    await page.screenshot({
      path: '../.artifacts/ui-audit/task-48/coach-mobile-program-dark-390.png',
      fullPage: true,
    });
  }

  await page.setViewportSize({ width: 360, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await expect(dayInput).toBeVisible();
  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'К списку клиентов' }).click();
  await expect(page.getByLabel('Найти клиента')).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  if (captureAudit) {
    await page.screenshot({
      path: '../.artifacts/ui-audit/task-48/coach-mobile-360.png',
      fullPage: true,
    });
  }
});

test('trainer leaves contextual workout and exercise feedback without messenger UI', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockCoachWorkspace(page);
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  await trainerDestination(page, 'Клиенты').click();

  await page.locator('.coach-client-row__main').filter({ hasText: 'Анна Петрова' }).click();
  const rosterBox = await page.locator('.coach-client-roster').boundingBox();
  const detailBox = await page.locator('.coach-client-detail').boundingBox();
  expect(Math.abs((rosterBox?.y ?? 0) - (detailBox?.y ?? 0))).toBeLessThan(2);

  const progress = page.locator('#coach-client-progress');
  await progress.locator(':scope > summary').click();
  const workout = progress
    .locator('details.compact-disclosure')
    .filter({ hasText: 'Ноги и корпус' });
  await workout.locator(':scope > summary').click();
  const feedback = workout.locator('.workout-feedback-disclosure');
  await feedback.locator(':scope > summary').click();

  await expect(feedback.getByText('Анна Петрова · 19 августа 2026 г.')).toBeVisible();
  await expect(feedback.getByText('Хороший контроль темпа во всех подходах.')).toBeVisible();
  const desktopContextField = await feedback
    .getByRole('combobox', { name: 'Контекст комментария' })
    .locator('..')
    .boundingBox();
  const desktopCommentField = await feedback
    .getByRole('textbox', { name: 'Комментарий' })
    .locator('..')
    .boundingBox();
  expect(desktopContextField).not.toBeNull();
  expect(desktopCommentField).not.toBeNull();
  expect(Math.abs(desktopContextField!.y - desktopCommentField!.y)).toBeLessThan(2);
  await feedback.getByRole('combobox', { name: 'Контекст комментария' }).selectOption('551');
  await feedback
    .getByRole('textbox', { name: 'Комментарий' })
    .fill('Колени держите по направлению носков.');
  await expect(feedback.getByText(/\d+ из 2000/)).toBeVisible();
  await feedback.getByRole('button', { name: 'Отправить комментарий' }).click();
  await expect(feedback.getByText('Колени держите по направлению носков.')).toBeVisible();
  await expect(feedback.getByText('Упражнение · Присед со штангой')).toBeVisible();
  await expect(page.locator('[class*="chat"], [class*="bubble"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);

  if (captureAudit) {
    await page.getByRole('button', { name: 'Закрыть сообщение' }).click();
    await feedback.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: '../.artifacts/ui-audit/task-49/trainer-feedback-desktop-light.png',
      fullPage: false,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#coach-client-detail-title')).toHaveText('Анна Петрова');
  await expect(progress).toHaveJSProperty('open', true);
  await expect(page.locator('.coach-client-roster')).toBeHidden();
  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.keyboard.press('Escape');
  await expect(feedback.getByText('Колени держите по направлению носков.')).toBeVisible();
  await expect(feedback.getByRole('textbox', { name: 'Комментарий' })).toHaveCSS(
    'background-color',
    'rgb(20, 23, 23)',
  );
  const mobileContextField = await feedback
    .getByRole('combobox', { name: 'Контекст комментария' })
    .locator('..')
    .boundingBox();
  const mobileCommentField = await feedback
    .getByRole('textbox', { name: 'Комментарий' })
    .locator('..')
    .boundingBox();
  expect(mobileContextField).not.toBeNull();
  expect(mobileCommentField).not.toBeNull();
  expect(mobileCommentField!.y).toBeGreaterThan(mobileContextField!.y + mobileContextField!.height);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  if (captureAudit) {
    await page.screenshot({
      path: '../.artifacts/ui-audit/task-49/trainer-feedback-mobile-dark.png',
      fullPage: true,
    });
  }
});

test('Program lifecycle summary stays compact on a phone', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('app-theme', 'light'));
  await page.setViewportSize({ width: 390, height: 844 });
  await openCoach(page);
  await trainerDestination(page, 'Программы').click();
  const card = page.locator('.coach-programs-card');
  await card.locator(':scope > summary').click();

  const lifecycle = page.locator('.program-lifecycle');
  await expect(lifecycle).toBeVisible();
  await expect(lifecycle).toContainText('Неделя 3 из 8');
  await expect(lifecycle).toContainText('Следующая тренировка');
  const bounds = await lifecycle.boundingBox();
  expect(bounds).not.toBeNull();
  expect(bounds!.height).toBeLessThanOrEqual(220);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('Coach Programs keeps responsive geometry content-driven', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('app-theme', 'light'));
  await page.setViewportSize({ width: 390, height: 844 });
  await openCoach(page);
  await trainerDestination(page, 'Программы').click();

  const card = page.locator('.coach-programs-card');
  await card.locator(':scope > summary').click();
  const searchField = card.locator('.coach-programs-search');
  const searchInput = card.locator('input[type="search"]');
  await expect(card.locator('.card-disclosure__header-action')).toHaveCount(0);
  await expect(card.locator('.card-disclosure__actions')).toHaveCount(0);
  await expect(card.getByRole('link', { name: 'Мой план →', exact: true })).toHaveCount(0);
  await expect(card.getByText('Мои программы', { exact: true })).toHaveCount(0);
  await expect(
    card.getByText(
      'Здесь только назначения вашим клиентам. Собственные программы хранятся в личном плане.',
      { exact: true },
    ),
  ).toHaveCount(0);
  await expect(card.locator(':scope > summary small')).toHaveCount(0);
  await expect(card.getByText('Поиск', { exact: true })).toHaveCount(0);
  await expect(searchField).toBeVisible();
  await expect(searchInput).toHaveAttribute('placeholder', 'Поиск по клиенту или программе');
  await expect(searchField.locator('[data-icon="search"]')).toBeVisible();
  await expect(card.locator('.card-disclosure__body > :first-child')).toHaveClass(
    /coach-programs-search/,
  );
  await expect(card.getByText('Тренировочные блоки ещё не настроены')).toBeVisible();

  const measureGeometry = async () =>
    page.evaluate(() => {
      const box = (selector: string) => {
        const element = document.querySelector<HTMLElement>(selector);
        if (!element) throw new Error(`Missing geometry target: ${selector}`);
        const rect = element.getBoundingClientRect();
        return {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
          width: rect.width,
          height: rect.height,
        };
      };
      const body = box('.coach-programs-card .card-disclosure__body');
      const bodyStyles = getComputedStyle(
        document.querySelector<HTMLElement>('.coach-programs-card .card-disclosure__body')!,
      );
      const header = box('.coach-os-header');
      const headerElement = document.querySelector<HTMLElement>('.coach-os-header')!;
      const headerStyles = getComputedStyle(headerElement);
      const headerContent = {
        left: header.left + Number.parseFloat(headerStyles.paddingLeft),
        right: header.right - Number.parseFloat(headerStyles.paddingRight),
      };
      const summary = box('.coach-programs-card > summary');
      const summaryCopy = box('.coach-programs-card > summary > span:first-child');
      const heading = box('.coach-programs-card > summary h2');
      const collapse = box('.coach-programs-card > summary .disclosure-icon');
      const summaryStyles = getComputedStyle(
        document.querySelector<HTMLElement>('.coach-programs-card > summary')!,
      );
      const headingStyles = getComputedStyle(
        document.querySelector<HTMLElement>('.coach-programs-card > summary h2')!,
      );
      const searchField = box('.coach-programs-card .coach-programs-search');
      const searchInput = box('.coach-programs-card input[type="search"]');
      const searchIcon = box('.coach-programs-card .coach-programs-search [data-icon="search"]');
      const programsDivider = box('.coach-programs-card .list-grid');
      const programRow = box('.coach-program-row');
      const evolution = box('.program-history');
      const lifecycle = box('.program-lifecycle');
      const evolutionIntro = box('.program-history__intro');
      const evolutionEmpty = box('.program-history .empty-state');
      const evolutionSummary = box('.program-history__disclosure > summary');
      const invite = box('.coach-os-header__actions > button');

      return {
        viewportWidth: window.innerWidth,
        dividerBottom: body.top + Number.parseFloat(bodyStyles.borderTopWidth),
        summary,
        summaryCopy,
        heading,
        collapse,
        summaryGap: Number.parseFloat(summaryStyles.gap),
        headingLineHeight: Number.parseFloat(headingStyles.lineHeight),
        searchField,
        searchInput,
        searchIcon,
        programsDivider,
        programRow,
        evolution,
        lifecycle,
        evolutionIntro,
        evolutionEmpty,
        evolutionSummary,
        invite,
        headerContent,
        documentScrollWidth: document.documentElement.scrollWidth,
      };
    });

  const assertGeometry = (geometry: Awaited<ReturnType<typeof measureGeometry>>) => {
    expect(geometry.documentScrollWidth).toBeLessThanOrEqual(geometry.viewportWidth);
    expect(geometry.lifecycle.left).toBeGreaterThanOrEqual(geometry.evolution.left);
    expect(geometry.lifecycle.right).toBeLessThanOrEqual(geometry.evolution.right);
    if (geometry.viewportWidth <= 430) {
      expect(geometry.lifecycle.height).toBeLessThanOrEqual(220);
    }
    expect(geometry.heading.left).toBeGreaterThanOrEqual(geometry.summary.left);
    expect(geometry.heading.right).toBeLessThanOrEqual(
      geometry.collapse.left - geometry.summaryGap + 1,
    );
    expect(geometry.collapse.left).toBeGreaterThanOrEqual(geometry.summary.left);
    expect(geometry.collapse.right).toBeLessThanOrEqual(geometry.summary.right);
    if (geometry.viewportWidth <= 430) {
      expect(geometry.heading.height).toBeLessThanOrEqual(geometry.headingLineHeight + 1);
    }
    expect(geometry.searchField.top - geometry.dividerBottom).toBeGreaterThanOrEqual(8);
    expect(geometry.searchField.top - geometry.dividerBottom).toBeLessThanOrEqual(24);
    expect(Math.abs(geometry.searchField.top - geometry.searchInput.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(geometry.searchField.height - geometry.searchInput.height)).toBeLessThanOrEqual(
      1,
    );
    expect(
      Math.abs(
        geometry.searchIcon.top +
          geometry.searchIcon.height / 2 -
          (geometry.searchInput.top + geometry.searchInput.height / 2),
      ),
    ).toBeLessThanOrEqual(1);
    expect(geometry.programsDivider.top - geometry.searchField.bottom).toBeGreaterThanOrEqual(8);
    expect(geometry.programsDivider.top - geometry.searchField.bottom).toBeLessThanOrEqual(24);
    expect(Math.abs(geometry.programsDivider.top - geometry.programRow.top)).toBeLessThanOrEqual(1);

    for (const target of [
      geometry.evolution,
      geometry.evolutionIntro,
      geometry.evolutionEmpty,
      geometry.evolutionSummary,
    ]) {
      expect(Math.abs(target.left - geometry.programRow.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(target.right - geometry.programRow.right)).toBeLessThanOrEqual(1);
    }

    if (geometry.viewportWidth <= 640) {
      expect(Math.abs(geometry.invite.left - geometry.headerContent.left)).toBeLessThanOrEqual(1);
      expect(Math.abs(geometry.invite.right - geometry.headerContent.right)).toBeLessThanOrEqual(1);
    } else {
      expect(geometry.invite.left).toBeGreaterThanOrEqual(geometry.headerContent.left);
      expect(geometry.invite.right).toBeLessThanOrEqual(geometry.headerContent.right);
    }
  };

  const widths = [320, 360, 390, 430, 768, 1280, 1440];
  const measurements: Array<Record<string, number | string>> = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 1000 });
    const geometry = await measureGeometry();
    assertGeometry(geometry);
    measurements.push({
      theme: 'light',
      width,
      dividerBottom: geometry.dividerBottom,
      headingHeight: geometry.heading.height,
      collapseWidth: geometry.collapse.width,
      searchFieldTop: geometry.searchField.top,
      searchFieldBottom: geometry.searchField.bottom,
      dividerToSearch: geometry.searchField.top - geometry.dividerBottom,
      searchToProgramsDivider: geometry.programsDivider.top - geometry.searchField.bottom,
      searchInputTop: geometry.searchInput.top,
      evolutionWidth: geometry.evolution.width,
      parentWidth: geometry.programRow.width,
      evolutionEmptyWidth: geometry.evolutionEmpty.width,
      evolutionSummaryWidth: geometry.evolutionSummary.width,
      inviteWidth: geometry.invite.width,
      pageScrollWidth: geometry.documentScrollWidth,
    });
  }

  await page.setViewportSize({ width: 320, height: 844 });
  await page.screenshot({
    path: '../.artifacts/tasks/375/evidence/screenshots/coach-programs-320-light.png',
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: '../.artifacts/tasks/375/evidence/screenshots/coach-programs-390-light.png',
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#appMorePanel')).toBeHidden();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 1000 });
    const geometry = await measureGeometry();
    assertGeometry(geometry);
    measurements.push({
      theme: 'dark',
      width,
      dividerBottom: geometry.dividerBottom,
      headingHeight: geometry.heading.height,
      collapseWidth: geometry.collapse.width,
      searchFieldTop: geometry.searchField.top,
      searchFieldBottom: geometry.searchField.bottom,
      dividerToSearch: geometry.searchField.top - geometry.dividerBottom,
      searchToProgramsDivider: geometry.programsDivider.top - geometry.searchField.bottom,
      searchInputTop: geometry.searchInput.top,
      evolutionWidth: geometry.evolution.width,
      parentWidth: geometry.programRow.width,
      evolutionEmptyWidth: geometry.evolutionEmpty.width,
      evolutionSummaryWidth: geometry.evolutionSummary.width,
      inviteWidth: geometry.invite.width,
      pageScrollWidth: geometry.documentScrollWidth,
    });
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: '../.artifacts/tasks/375/evidence/screenshots/coach-programs-390-dark.png',
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }).click();
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#appMorePanel')).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({
    path: '../.artifacts/tasks/375/evidence/screenshots/coach-programs-1440-light.png',
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await card.locator('input[type="search"]').fill('несуществующая программа');
  await expect(card.getByText('Назначений не найдено', { exact: true })).toBeVisible();
  await card.locator('input[type="search"]').fill('');
  await expect(card.locator('.coach-program-row')).toBeVisible();
  await card.locator(':scope > summary').click();
  await expect(card.locator('.card-disclosure__body')).toBeHidden();
  await card.locator(':scope > summary').click();
  await expect(card.locator('.card-disclosure__body')).toBeVisible();

  console.log(`COACH_PROGRAMS_GEOMETRY ${JSON.stringify(measurements)}`);
});

test('desktop package actions keep the shared horizontal gap', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockCoachWorkspace(page, { operations: 'seeded' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  await trainerDestination(page, 'Ещё').click();
  await page.getByRole('button', { name: 'Пакеты и оплаты' }).click();
  await expect(page.getByRole('heading', { name: 'Пакеты и оплаты', exact: true })).toBeVisible();

  const group = page.locator('.coach-operations__header-actions');
  const [newPackage, recordPayment] = await Promise.all([
    page.getByRole('button', { name: 'Новый пакет', exact: true }).boundingBox(),
    page.getByRole('button', { name: 'Учесть оплату', exact: true }).boundingBox(),
  ]);
  expect(newPackage).not.toBeNull();
  expect(recordPayment).not.toBeNull();
  expect(await group.evaluate((element) => getComputedStyle(element).gap)).toBe('8px');
  expect(Math.abs(newPackage!.y - recordPayment!.y)).toBeLessThanOrEqual(1);
  expect(recordPayment!.x - (newPackage!.x + newPackage!.width)).toBeGreaterThanOrEqual(8);
});

test('task 525 visual package covers operational workspace states', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockCoachWorkspace(page, { attention: 'actionable', operations: 'seeded' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  await expect(page.locator('.coach-inbox')).toBeVisible();
  await page.screenshot({
    path: `${task525VisualDir}/coach-home-desktop-light.png`,
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await page.screenshot({
    path: `${task525VisualDir}/coach-home-desktop-dark.png`,
    fullPage: true,
  });

  await page.getByRole('button', { name: 'Включить светлую тему' }).click();
  await trainerDestination(page, 'Ещё').click();
  await page.getByRole('button', { name: 'Реестр и факты' }).click();
  await expect(page.getByTestId('coach-roster-analytics')).toBeVisible();
  await expect(page.getByText('Список клиентов', { exact: true })).toBeVisible();
  await expect(page.getByPlaceholder('Имя или имя пользователя')).toBeVisible();

  const rosterTable = page.getByTestId('coach-roster-table');
  const rosterCard = page.locator('.coach-roster-analytics__roster');
  await expect(rosterTable).toBeVisible();
  const rosterGeometry = await rosterTable.evaluate((element) => {
    const rect = (node: Element | null) => {
      if (!node) throw new Error('Missing roster geometry target');
      const bounds = node.getBoundingClientRect();
      return { left: bounds.left, right: bounds.right, width: bounds.width };
    };
    const header = Array.from(
      element.querySelectorAll<HTMLElement>(
        ':scope > .coach-roster-table__header > [role="columnheader"]',
      ),
    ).map(rect);
    const rows = Array.from(
      element.querySelectorAll<HTMLElement>(':scope > .coach-roster-row'),
    ).map((row) => ({
      cells: Array.from(row.querySelectorAll<HTMLElement>(':scope > [role="cell"]')).map(rect),
      action: (() => {
        const button = row.querySelector('.coach-roster-row__actions button');
        return button ? rect(button) : null;
      })(),
    }));
    return {
      header,
      rows,
      documentScrollWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
    };
  });
  expect(rosterGeometry.header).toHaveLength(6);
  expect(rosterGeometry.rows.length).toBeGreaterThanOrEqual(3);
  expect(rosterGeometry.documentScrollWidth).toBeLessThanOrEqual(rosterGeometry.viewportWidth);
  for (const row of rosterGeometry.rows) {
    for (const [index, cell] of row.cells.entries()) {
      const headerCell = rosterGeometry.header[index];
      expect(headerCell).toBeDefined();
      if (!headerCell) continue;
      expect(Math.abs(cell.left - headerCell.left)).toBeLessThanOrEqual(1);
    }
  }
  const actionButtons = rosterGeometry.rows
    .map((row) => row.action)
    .filter((action): action is { left: number; right: number; width: number } => action != null);
  expect(actionButtons.length).toBeGreaterThanOrEqual(2);
  const firstAction = actionButtons[0];
  expect(firstAction).toBeDefined();
  if (!firstAction) throw new Error('Missing action button geometry');
  for (const action of actionButtons.slice(1)) {
    expect(Math.abs(action.right - firstAction.right)).toBeLessThanOrEqual(1);
  }
  await rosterCard.screenshot({
    path: `${task525VisualDir}/roster-analytics-populated.png`,
  });

  await page.getByRole('button', { name: 'Включить тёмную тему' }).click();
  await expect(rosterTable).toBeVisible();
  await rosterCard.screenshot({
    path: `${task525VisualDir}/roster-analytics-desktop-dark.png`,
  });
  await page.getByRole('button', { name: 'Включить светлую тему' }).click();

  await trainerDestination(page, 'Ещё').click();
  await page.getByRole('button', { name: 'Проверка итогов' }).click();
  await expect(page.getByTestId('coach-check-in-reviews')).toBeVisible();
  await expect(page.getByText('Энергии на этой неделе было достаточно.')).toBeVisible();
  await page.screenshot({
    path: `${task525VisualDir}/check-in-review-pending.png`,
    fullPage: true,
  });
  const reviewCard = page.locator('.coach-review-card').first();
  await reviewCard.getByRole('button', { name: 'Заметка только мне' }).click();
  await expect(reviewCard.getByText('Эту запись видите только вы')).toBeVisible();
  await reviewCard.getByText('Задача для меня', { exact: true }).click();
  await reviewCard
    .locator('textarea')
    .fill('Зафиксировать текущий объём и проверить следующий шаг.');
  await reviewCard
    .getByLabel('Последующая задача, если нужна')
    .fill('Написать после следующей тренировки');
  await reviewCard.locator('input[type="datetime-local"]').fill('2030-01-10T12:00');
  await reviewCard.getByRole('button', { name: 'Отметить проверенным' }).click();
  await expect(page.getByText('Очередь проверки пуста')).toBeVisible();
  await page.screenshot({
    path: `${task525VisualDir}/check-in-review-after-confirmation.png`,
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Закрыть сообщение' }).click();

  await trainerDestination(page, 'Клиенты').click();
  await page
    .getByRole('button', { name: /Анна Петрова/ })
    .first()
    .click();
  await expect(page.locator('#coach-client-detail-title')).toHaveText('Анна Петрова');
  await page.screenshot({ path: `${task525VisualDir}/client-360.png`, fullPage: true });

  await trainerDestination(page, 'Программы').click();
  await expect(page.getByText('Программы клиентов', { exact: true })).toBeVisible();
  await page.screenshot({
    path: `${task525VisualDir}/program-template-revision.png`,
    fullPage: true,
  });

  await trainerDestination(page, 'Ещё').click();
  await page.getByRole('button', { name: 'Задачи' }).click();
  await expect(page.getByText('Проверить технику приседа', { exact: true })).toBeVisible();
  await page.screenshot({ path: `${task525VisualDir}/tasks-follow-ups.png`, fullPage: true });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/coach');
  await expect(page.locator('.coach-inbox')).toBeVisible();
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth).toBeLessThanOrEqual(390);
  await page.screenshot({ path: `${task525VisualDir}/mobile-attention-queue.png`, fullPage: true });

  await trainerDestination(page, 'Ещё').click();
  await page.getByRole('button', { name: 'Реестр и факты' }).click();
  await expect(page.getByTestId('coach-roster-table')).toBeVisible();
  await expect(page.locator('.coach-roster-table__header')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.setViewportSize({ width: 390, height: 2000 });
  await page.locator('.coach-roster-analytics__roster').screenshot({
    path: `${task525VisualDir}/roster-analytics-mobile.png`,
  });
});

test('task 525 visual package covers empty and permission-error states', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockCoachWorkspace(page, { attention: 'empty', operations: 'empty', review: 'empty' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  await expect(page.getByText('Новых действий нет')).toBeVisible();
  await page.screenshot({ path: `${task525VisualDir}/empty-low-data.png`, fullPage: true });

  await page.route('**/api/v1/coach/check-ins/review*', async (route) => {
    await route.fulfill({
      status: 403,
      json: { detail: 'Недоступно для этого рабочего кабинета' },
    });
  });
  await trainerDestination(page, 'Ещё').click();
  await page.getByRole('button', { name: 'Проверка итогов' }).click();
  await expect(
    page.getByText('Не удалось загрузить итоги клиентов.', { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: `${task525VisualDir}/permission-error-review.png`,
    fullPage: true,
  });
});

test('Task 751 check-in templates stay usable on desktop and mobile', async ({ page }) => {
  await mockCoachWorkspace(page, { operations: 'empty' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  await trainerDestination(page, 'Ещё').click();
  await page.getByRole('button', { name: 'Шаблоны проверок' }).click();

  await expect(page).toHaveURL('/coach?tab=tools&tool=templates');
  await expect(page.getByTestId('coach-check-in-templates')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Статус недели', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Ответы клиентов', exact: true }).click();
  await expect(page.getByText(/recovery: 4 · hunger: 2/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(page.getByTestId('coach-check-in-templates')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.getByRole('button', { name: 'Создать шаблон', exact: true })).toBeVisible();
});

test('Task 753 workflow automation stays pending and fits desktop and mobile', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockCoachWorkspace(page, { operations: 'empty' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();

  const workflow = page.getByTestId('coach-workflow-automation');
  await expect(workflow).toBeVisible();
  await expect(workflow.getByText('Черновик', { exact: true })).toBeVisible();
  await expect(
    workflow.getByText('Черновик задачи требует подтверждения тренера.', { exact: true }),
  ).toBeVisible();

  await workflow.getByRole('button', { name: 'Собрать предложения', exact: true }).click();
  await expect(workflow.getByText('Открыто', { exact: true })).toBeVisible();
  await expect(workflow.getByRole('link', { name: 'Открыть задачу', exact: true })).toHaveAttribute(
    'href',
    '/coach?tab=tools&tool=tasks',
  );

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(workflow).toBeVisible();
});

test('Product V10 B5 rollout preview keeps compatible and manual cases visible', async ({
  browser,
  page,
}) => {
  const prepareRollout = async (targetPage: Page, telegram = false) => {
    await targetPage.goto(telegram ? '/coach?tgWebAppPlatform=android' : '/coach');
    if (!telegram) {
      await targetPage.getByRole('button', { name: 'Тренер' }).click();
    }
    await expect(targetPage.getByRole('button', { name: 'Пригласить клиента' })).toBeVisible();
    const programsLink = trainerDestination(targetPage, 'Программы');
    if (await programsLink.count()) {
      await programsLink.click();
    } else {
      await targetPage.getByRole('link', { name: 'Программы', exact: true }).click();
    }
    const programsCard = targetPage.locator('.coach-programs-card');
    await programsCard.locator(':scope > summary').click();
    const operations = targetPage.locator('.coach-program-operations');
    await operations.locator(':scope > summary').click();
    await operations.getByLabel('Базовый шаблон').selectOption('17');
    await operations.getByRole('button', { name: 'Выбрать всех', exact: true }).click();
    const rollout = operations.locator('.coach-program-rollout');
    await rollout.locator(':scope > summary').click();
    await rollout.getByRole('button', { name: 'Собрать предпросмотр', exact: true }).click();
    await expect(
      rollout.getByText('Проверить применение выбранного шаблона', { exact: true }),
    ).toBeVisible();
    await expect(rollout.getByText('Совместимо', { exact: true })).toBeVisible();
    await expect(rollout.getByText('Нужна ручная проверка', { exact: true })).toHaveCount(2);
    await expect(rollout.getByLabel('Причина применения')).toBeVisible();
    await expect(
      rollout.getByRole('button', { name: 'Применить к 1 клиенту', exact: true }),
    ).toBeVisible();
    expect(await rollout.textContent()).not.toMatch(/rollout/i);
    return rollout;
  };

  await page.addInitScript(() => localStorage.setItem('app-theme', 'light'));
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockCoachWorkspace(page, { rollout: true });
  const desktopRollout = await prepareRollout(page);
  await page.screenshot({
    path: '../.artifacts/tasks/754/evidence/screenshots/owner-approval/desktop-light-rollout.png',
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(desktopRollout).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.screenshot({
    path: '../.artifacts/tasks/754/evidence/screenshots/owner-approval/mobile-web-light-rollout.png',
    fullPage: true,
  });

  const tmaContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    reducedMotion: 'reduce',
  });
  const tmaPage = await tmaContext.newPage();
  await installTelegramHarness(tmaPage, {
    colorScheme: 'dark',
    safeAreaInset: { top: 16, right: 0, bottom: 20, left: 0 },
  });
  await mockCoachWorkspace(tmaPage, { rollout: true });
  const tmaRollout = await prepareRollout(tmaPage, true);
  await expect(tmaPage.locator('html')).toHaveAttribute('data-color-scheme', 'dark');
  expect(await tmaPage.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    390,
  );
  await tmaPage.screenshot({
    path: '../.artifacts/tasks/754/evidence/screenshots/owner-approval/mocked-tma-dark-rollout.png',
    fullPage: true,
  });
  await expect(tmaRollout).toBeVisible();
  await tmaContext.close();
});

test('Ещё разделяет инструменты тренера и элементы форм', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await mockCoachWorkspace(page, { attention: 'actionable', operations: 'seeded' });
  await page.goto('/coach');
  await page.getByRole('button', { name: 'Тренер' }).click();
  const hub = page.getByTestId('coach-tools-hub');
  const checkSpacing = async (selector: string) => {
    const target = page.locator(selector).first();
    await expect(target).toBeVisible();
    const gap = await target.evaluate((element) => {
      const previous = element.previousElementSibling;
      if (!previous) throw new Error('Нет соседнего элемента');
      return element.getBoundingClientRect().top - previous.getBoundingClientRect().bottom;
    });
    expect(gap, selector).toBeGreaterThanOrEqual(8);
  };
  for (const [title, selectors] of [
    [
      'Проверка итогов',
      [
        '.coach-review-list',
        '.weekly-review-actions + .coach-review-card__form',
        '.coach-review-card__follow-up',
      ],
    ],
    [
      'Шаблоны проверок',
      ['.coach-check-in-template__assign', '.coach-check-in-template__assignments'],
    ],
    [
      'Подключение и сообщения',
      [
        '.coach-workflow-templates__section > .practice-check',
        '.coach-workflow-templates__section > .practice-check + .empty-state',
      ],
    ],
    ['Каталог упражнений', ['.catalog-search__summary + .empty-state']],
  ] as const) {
    await trainerDestination(page, 'Ещё').click();
    await expect(hub.locator('button')).toHaveCount(9);
    await checkSpacing('.coach-tools-hub__link + .coach-tools-hub__link');
    await hub.getByRole('button', { name: title }).click();
    if (title === 'Проверка итогов') {
      const form = page.locator('.coach-review-card').first();
      await form.getByRole('button', { name: 'Заметка только мне' }).click();
      await expect(form.getByText('Эту запись видите только вы')).toBeVisible();
      await form.getByText('Задача для меня', { exact: true }).click();
    }
    for (const selector of selectors) await checkSpacing(selector);
  }
});

test('фильтр не подменяет получателя и возврат восстанавливает выбранную строку', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCoach(page);
  const search = page.getByRole('searchbox', { name: 'Найти клиента' });
  const anna = page.locator('.coach-client-row__main').filter({ hasText: 'Анна Петрова' });
  const identity = page.locator('#coach-client-detail-title');
  await anna.click();
  await expect(anna).toHaveAttribute('aria-pressed', 'true');
  await search.fill('Борис');
  await expect(page.getByText('Карточка закрыта')).toBeVisible();
  await expect(identity).toHaveCount(0);
  await expect(page.locator('.coach-client-row__main[aria-pressed=true]')).toHaveCount(0);
  await search.fill('Отсутствующее имя');
  await expect(page.getByText('Клиенты не найдены')).toBeVisible();
  await expect(page.locator('#coach-client-profile')).toHaveCount(0);
  await page.getByRole('button', { name: 'Сбросить фильтры' }).click();
  await expect(identity).toHaveText('Анна Петрова');
  await search.fill('Анна');
  await page.setViewportSize({ width: 393, height: 852 });
  await expect(identity).toBeVisible();
  await page.getByRole('button', { name: 'К списку клиентов' }).click();
  await expect(anna).toBeFocused();
  await expect(search).toHaveValue('Анна');
  await anna.press('Enter');
  await expect(identity).toHaveText('Анна Петрова');
  await page.goBack();
  await expect(anna).toBeFocused();
  await page.goForward();
  await expect(identity).toHaveText('Анна Петрова');
});

test('быстрый переход к программе сохраняет фокус после открытия карточки', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openCoach(page);
  const row = page.locator('.coach-client-row__main').filter({ hasText: 'Анна Петрова' });
  await expect(row).toBeVisible();
  // Place focus as soon as the new card mounts, before its first animation frame.
  const stayed = await row.evaluate(
    (button: HTMLElement) =>
      new Promise<boolean>((resolve) => {
        const observer = new MutationObserver(() => {
          const summary = document.querySelector<HTMLElement>('#coach-client-program > summary');
          if (!summary) return;
          observer.disconnect();
          summary.focus();
          requestAnimationFrame(() =>
            requestAnimationFrame(() => resolve(document.activeElement === summary)),
          );
        });
        observer.observe(document.body, { childList: true, subtree: true });
        button.click();
      }),
  );
  expect(stayed).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.locator('#coach-client-program')).toHaveJSProperty('open', true);
});
