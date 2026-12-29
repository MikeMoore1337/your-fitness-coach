import { expect, test, type Page } from '@playwright/test';

const rootUser = {
  id: 1,
  telegram_user_id: 1001,
  username: 'root_owner',
  first_name: 'Root',
  is_coach: false,
  is_admin: true,
  is_root: true,
  has_active_program: false,
  has_workout_history: false,
  onboarding: { status: 'complete', required_fields: [], missing_fields: [] },
  profile: {
    full_name: 'Владелец продукта',
    goal: 'maintenance',
    level: 'intermediate',
    workouts_per_week: 3,
    timezone: 'Europe/Moscow',
    kbju: null,
  },
  trainer: null,
};

const searchRow = {
  id: 71,
  telegram_user_id: 710071,
  username: 'alexandra_support_case',
  display_name: 'Александра Константинопольская-Северная',
  is_active: true,
  is_trainer: true,
  is_root: false,
  created_at: '2030-01-01T10:00:00Z',
  linked_providers: ['telegram', 'google'],
};

const jobs = [
  {
    job_id: 'notification:7142',
    kind: 'notification',
    user_id: 71,
    status: 'failed',
    created_at: '2030-01-04T10:00:00Z',
    scheduled_for: '2030-01-04T10:00:00Z',
    completed_at: null,
    attempt_count: 3,
    error_code: null,
    retry_allowed: false,
  },
  {
    job_id: 'export:71000000-0000-0000-0000-000000000071',
    kind: 'account_export',
    user_id: 71,
    status: 'error',
    created_at: '2030-01-04T09:00:00Z',
    scheduled_for: null,
    completed_at: '2030-01-04T09:01:00Z',
    attempt_count: null,
    error_code: 'generation_failed',
    retry_allowed: true,
  },
];

const audit = [
  {
    id: 901,
    action: 'root.account_blocked',
    actor_user_id: 1,
    target_user_id: 71,
    resource_type: 'user',
    resource_id: '71',
    reason: 'security_incident',
    created_at: '2030-01-05T10:00:00Z',
  },
];

const detail = {
  ...searchRow,
  identities: [
    {
      provider: 'google',
      identifier: 'a***@example.com',
      verified: true,
      last_login_at: '2030-01-05T09:00:00Z',
    },
  ],
  relationships: [
    {
      id: 404,
      account_role: 'trainer',
      counterparty_user_id: 88,
      counterparty_name: 'Клиент с длинным отображаемым именем',
      status: 'active',
      created_at: '2030-01-01T10:00:00Z',
      accepted_at: '2030-01-01T11:00:00Z',
      ended_at: null,
      ended_reason: null,
      can_end: true,
    },
  ],
  jobs,
  audit_history: audit,
};

async function mockAdminApi(page: Page, { root = true, coach = false, sample = true } = {}) {
  await page.addInitScript(() => {
    sessionStorage.setItem('fit_access_token', 'root-e2e-token');
  });
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path.endsWith('/public/config')) {
      return route.fulfill({
        json: { app_env: 'dev', enable_dev_auth: true, telegram_bot_username: 'fit_bot' },
      });
    }
    if (path.endsWith('/auth/refresh')) {
      return route.fulfill({ status: 401, json: { detail: 'No refresh cookie' } });
    }
    if (path.endsWith('/me')) {
      return route.fulfill({
        json: { ...rootUser, is_coach: coach, is_root: root, is_admin: root },
      });
    }
    if (path.endsWith('/admin/users') && request.method() === 'GET') {
      return route.fulfill({ json: url.searchParams.get('q') ? [searchRow] : [] });
    }
    if (path.endsWith('/admin/users/71') && request.method() === 'GET') {
      return route.fulfill({ json: detail });
    }
    if (path.endsWith('/admin/jobs')) return route.fulfill({ json: jobs });
    if (path.endsWith('/admin/audit')) return route.fulfill({ json: audit });
    if (path.endsWith('/admin/assistance'))
      return route.fulfill({
        json: {
          attempts: 0,
          finalized: 0,
          mean_ms: null,
          p95_ms: null,
          provider: null,
          model: null,
          counters: {
            'local.sets.preview': 4,
            'local.sets.confirmed': 2,
            'local.sets.corrected': 1,
            'local.sets.cancelled': 1,
          },
        },
      });
    if (path.endsWith('/admin/funnel')) {
      return route.fulfill({
        json: {
          period_days: 30,
          program_import_metrics: {
            mature_previews: 4,
            confirmed_previews: 3,
            confirmation_rate_percent: 75,
          },
          observed_import_metrics: {
            mature_attempts: 0,
            completed_attempts: 0,
            observed_completion_percent: null,
            sample_status: 'NOT_ENOUGH_DATA',
          },
          weekly_activity: {
            meaningful_active_users: sample ? 42 : 0,
            monthly_active_users: sample ? 84 : null,
            wau_mau_percent: sample ? 50 : null,
            training_action_users: sample ? 0 : null,
            progress_action_users: null,
            nutrition_logging_users: sample ? 42 : 0,
            workout_starts_evaluable: 0,
            workouts_completed_within_72h: 0,
          },
          first_week_workouts: {
            eligible_accounts: 12,
            completed_one_or_more: 6,
            completed_two_or_more: 3,
            second_among_first_percent: 50,
          },
          cohort_since: '2030-01-01T00:00:00Z',
          cohort_until: '2030-01-31T00:00:00Z',
          as_of: '2030-01-31T00:00:00Z',
          cohort_size: 120,
          complete_weekly_cohorts: 4,
          eligible_real_account_count: 120,
          recovery_eligible_real_account_count: 132,
          analytics_provider_status: 'not_connected',
          coverage_note:
            'Только агрегаты подтверждённых данных аккаунта; anonymous landing, login и demo events не хранятся на сервере.',
          effect_status: 'NOT_YET_PROVEN',
          effect_note: 'Эффект пока не подтверждён.',
          exclusions: [],
          data_quality: {
            status: 'clean',
            duplicate_milestones: 0,
            impossible_order: 0,
            client_success_without_server: 0,
            invalid_milestones: 0,
            excluded_role_accounts: 0,
            timezone_fallback_accounts: 0,
          },
          kpis: [
            {
              key: 'activation_rate',
              numerator: 63,
              denominator: 120,
              cohort_size: 120,
              rate_percent: 52.5,
              median_seconds: null,
              window: 'первые 24 часа',
            },
            {
              key: 'time_to_first_useful_action',
              numerator: 70,
              denominator: 120,
              cohort_size: 120,
              rate_percent: 58.3,
              median_seconds: 7200,
              window: 'до первой тренировки',
            },
            {
              key: 'first_workout_completion_rate',
              numerator: 48,
              denominator: 70,
              cohort_size: 120,
              rate_percent: 68.6,
              median_seconds: null,
              window: 'до 72 часов',
            },
            {
              key: 'first_week_value_rate',
              numerator: 48,
              denominator: 100,
              cohort_size: 120,
              rate_percent: 48,
              median_seconds: null,
              window: 'первые 7 дней',
            },
            {
              key: 'd1_meaningful_return',
              numerator: 60,
              denominator: 110,
              cohort_size: 120,
              rate_percent: 54.5,
              median_seconds: null,
              window: 'следующий день',
            },
            {
              key: 'd7_meaningful_return',
              numerator: 50,
              denominator: 100,
              cohort_size: 120,
              rate_percent: 50,
              median_seconds: null,
              window: 'седьмой день',
            },
            {
              key: 'd30_meaningful_return',
              numerator: 30,
              denominator: 60,
              cohort_size: 120,
              rate_percent: 50,
              median_seconds: null,
              window: 'тридцатый день',
            },
            {
              key: 'missed_workout_recovery_conversion',
              numerator: 20,
              denominator: 30,
              cohort_size: 120,
              rate_percent: 66.7,
              median_seconds: null,
              window: 'после пропуска',
            },
            {
              key: 'recovery_to_completion_rate',
              numerator: 12,
              denominator: 20,
              cohort_size: 132,
              rate_percent: 60,
              median_seconds: null,
              window: 'восстановление',
            },
            {
              key: 'time_to_recovery',
              numerator: 20,
              denominator: 20,
              cohort_size: 132,
              rate_percent: null,
              median_seconds: 5400,
              window: 'до восстановления',
            },
            {
              key: 'nutrition_repeat_rate',
              numerator: 35,
              denominator: 75,
              cohort_size: 120,
              rate_percent: 46.7,
              median_seconds: null,
              window: 'первые 7 дней',
            },
            {
              key: 'weekly_loop_completion',
              numerator: 40,
              denominator: 100,
              cohort_size: 120,
              rate_percent: 40,
              median_seconds: null,
              window: 'первые 7 дней',
            },
          ],
        },
      });
    }
    if (path.endsWith('/admin/trainer-capacity')) {
      return route.fulfill({
        json: {
          period_days: 30,
          cohort_since: '2030-01-01T00:00:00Z',
          cohort_until: '2030-01-31T00:00:00Z',
          as_of: '2030-01-31T00:00:00Z',
          eligible_account_count: 120,
          activated_trainer_count: 12,
          trainer_activation_rate_percent: 10,
          trainers_with_first_client_action: 9,
          time_to_first_client_action_median_seconds: 3600,
          active_trainer_count: 4,
          active_client_count: 72,
          pending_invite_count: 3,
          open_task_count: 11,
          authorized_client_action_success_count: 85,
          authorized_client_action_failure_count: null,
          authorized_client_action_failure_status: 'not_recorded',
          response_time_p50_ms: null,
          response_time_p95_ms: null,
          response_time_status: 'not_measured',
          capacity_bands: [
            { band: '0_9', trainer_count: 1, active_client_count: 4 },
            { band: '10_29', trainer_count: 1, active_client_count: 18 },
            { band: '30_99', trainer_count: 2, active_client_count: 50 },
            { band: '100_plus', trainer_count: 0, active_client_count: 0 },
          ],
          coverage_note:
            'Отдельный trainer-capacity срез; клиентский funnel и его KPI в этот срез не входят.',
          exclusions: ['Неуспешные запросы не записываются.', 'Request latency не измеряется.'],
        },
      });
    }
    if (path.includes('/admin/') && ['PATCH', 'POST'].includes(request.method())) {
      return route.fulfill({ json: detail });
    }
    return route.fulfill({ status: 404, json: { detail: 'Not mocked' } });
  });
}

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript((value) => localStorage.setItem('app-theme', value), theme);
}

async function openAccount(page: Page) {
  const search = page.getByLabel('Безопасный идентификатор');
  await search.fill('@alexandra_support_case');
  const submit = page.getByRole('button', { name: 'Найти' });
  await expect(submit).toBeEnabled();
  await search.press('Enter');
  const result = page.getByRole('button', {
    name: /Александра Константинопольская-Северная/,
  });
  await result.focus();
  await result.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Александра Константинопольская-Северная' }),
  ).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true);
}

test('desktop admin navigation stays visible below the sticky header after scrolling', async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await mockAdminApi(page);
  await page.goto('/admin');
  const search = page.getByLabel('Безопасный идентификатор');
  await search.scrollIntoViewIfNeeded();
  await search.focus();
  const tab = page.getByRole('tab', { name: 'Задачи', exact: true });
  await tab.scrollIntoViewIfNeeded();
  await tab.focus();
  await expect(tab).toBeFocused();
  const geometry = await tab.evaluate((element) => {
    const rect = element.getBoundingClientRect();
    const header = document.querySelector('.app-desktop-header')!.getBoundingClientRect();
    const hit = document.elementFromPoint(
      (rect.left + rect.right) / 2,
      (rect.top + rect.bottom) / 2,
    );
    return {
      top: rect.top,
      headerBottom: header.bottom,
      unobscured: !!hit && (hit === element || element.contains(hit)),
    };
  });
  expect(geometry.top).toBeGreaterThanOrEqual(geometry.headerBottom);
  expect(geometry.unobscured).toBe(true);
});

test('root workspace keeps one desktop scan path and semantic operation boundaries', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await setTheme(page, 'light');
  await mockAdminApi(page);
  await page.goto('/admin');
  await openAccount(page);

  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'light');
  await expect(page.getByText('a***@example.com')).toBeVisible();
  await expect(page.getByText(/создание других администраторов здесь недоступны/)).toBeVisible();
  await expect(page.getByText('Удалить аккаунт')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /imperson/i })).toHaveCount(0);
  await expect(page.getByText('Заявки тренеров')).toHaveCount(0);
  await expect(page.getByText('Шаблоны программ')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /повтор.*уведом/i })).toHaveCount(0);

  const searchBox = await page.locator('.admin-search').boundingBox();
  const detailBox = await page.locator('.admin-detail').boundingBox();
  expect(searchBox).not.toBeNull();
  expect(detailBox).not.toBeNull();
  expect(searchBox!.x + searchBox!.width).toBeLessThan(detailBox!.x);
  await expectNoHorizontalOverflow(page);

  await page.screenshot({
    path: '../.artifacts/screenshots/task-71/1440-light-account-detail.png',
    fullPage: true,
  });
});

test('tablet dark state keeps job status readable and retry bounded to exports', async ({
  page,
}) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await setTheme(page, 'dark');
  await mockAdminApi(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Задачи' }).click();

  await expect(page.locator('html')).toHaveAttribute('data-color-scheme', 'dark');
  await expect(page.getByText('Notification retry отключён')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Повторить экспорт' })).toBeVisible();
  await expect(page.getByRole('button', { name: /повтор.*уведом/i })).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: '../.artifacts/screenshots/task-71/768-dark-jobs.png',
    fullPage: true,
  });
});

test('root workspace keeps trainer capacity metrics outside the client funnel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockAdminApi(page);
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Ёмкость тренеров' }).click();

  await expect(page.getByRole('heading', { name: 'Ёмкость тренеров' })).toBeVisible();
  await expect(page.getByText('Не клиентский funnel')).toBeVisible();
  await expect(page.getByText('До 10 клиентов')).toBeVisible();
  await expect(page.getByText('Ошибки: не записываются · p50/p95: не измерены')).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('mobile destructive confirmation names the subject and preserves touch geometry', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setTheme(page, 'dark');
  await mockAdminApi(page);
  await page.goto('/admin');
  await openAccount(page);
  await page
    .getByRole('button', { name: 'Заблокировать Александра Константинопольская-Северная' })
    .click();

  const dialog = page.getByRole('dialog', {
    name: 'Заблокировать Александра Константинопольская-Северная',
  });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Причина: Запрос поддержки/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Отмена' })).toBeFocused();
  const actionBoxes = await dialog.getByRole('button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const box = button.getBoundingClientRect();
      return { width: box.width, height: box.height };
    }),
  );
  expect(actionBoxes.every((box) => box.width >= 44 && box.height >= 44)).toBe(true);
  await expect(dialog.locator('.modal__panel')).toHaveCSS(
    'background-color',
    'rgba(28, 33, 33, 0.9)',
  );
  await expect(dialog.locator('.modal__panel')).toHaveCSS('opacity', '1');
  const [cancelBox, confirmBox] = await Promise.all([
    dialog.getByRole('button', { name: 'Отмена' }).boundingBox(),
    dialog.getByRole('button', { name: 'Подтвердить блокировку' }).boundingBox(),
  ]);
  expect(cancelBox).not.toBeNull();
  expect(confirmBox).not.toBeNull();
  expect(cancelBox!.x + cancelBox!.width).toBeLessThanOrEqual(confirmBox!.x);
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: '../.artifacts/screenshots/task-71/390-dark-destructive-confirm.png',
  });
});

test('non-root web account receives a controlled permission state', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setTheme(page, 'light');
  await mockAdminApi(page, { root: false });
  await page.goto('/admin');

  await expect(page.getByRole('heading', { name: 'Root-доступ не подтверждён' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Вернуться в личный режим' })).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await page.screenshot({
    path: '../.artifacts/screenshots/task-71/390-light-permission-denied.png',
    fullPage: true,
  });
});

test('Root and Trainer remain separate explicit workspaces for a dual-capability account', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await mockAdminApi(page, { coach: true });
  await page.goto('/admin');

  await expect(
    page.getByRole('heading', { name: 'Операции поддержки и безопасности' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Админ-панель' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  const trainerWorkspace = page.getByRole('link', { name: 'Тренер' });
  await expect(trainerWorkspace).toHaveAttribute('href', '/coach');
  await trainerWorkspace.click();
  await expect(page).toHaveURL('/coach');

  const personal = page.getByRole('button', { name: 'Личные разделы', exact: true });
  await expect(personal).toHaveAttribute('aria-expanded', 'false');
  await personal.click();
  await expect(personal).toHaveAttribute('aria-expanded', 'true');
  await expect(trainerWorkspace).toHaveAttribute('aria-current', 'page');
  const adminWorkspace = page.getByRole('link', { name: 'Админ-панель' });
  await expect(adminWorkspace).toBeVisible();
  await adminWorkspace.click();
  await expect(page).toHaveURL('/admin');
  await expect(
    page.getByRole('heading', { name: 'Операции поддержки и безопасности' }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'Админ-панель' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Тренер' })).toBeVisible();
});

for (const viewport of [
  { width: 360, height: 800 },
  { width: 430, height: 932 },
]) {
  test(`workspace remains usable at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await setTheme(page, viewport.width === 360 ? 'light' : 'dark');
    await mockAdminApi(page);
    await page.goto('/admin');
    if (viewport.width === 430) {
      await openAccount(page);
    } else {
      await expect(page.getByText('Введите идентификатор')).toBeVisible();
      await expect(page.getByLabel('Безопасный идентификатор')).toBeVisible();
    }
    await expectNoHorizontalOverflow(page);
    const navButtons = await page
      .getByRole('navigation', { name: 'Разделы Root workspace' })
      .getByRole('tab')
      .evaluateAll((buttons) =>
        buttons.map((button) => {
          const box = button.getBoundingClientRect();
          return { width: box.width, height: box.height };
        }),
      );
    expect(navButtons.every((box) => box.width >= 44 && box.height >= 44)).toBe(true);
  });
}

test('Telegram Mini App has no admin entry and redirects the direct route', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.assign(window, {
      Telegram: {
        WebApp: {
          initData: 'query_id=tma-root-boundary',
          colorScheme: 'dark',
          themeParams: { bg_color: '#0b0d0c', secondary_bg_color: '#171a18' },
          ready() {},
          expand() {},
          onEvent() {},
          offEvent() {},
          setHeaderColor() {},
          setBackgroundColor() {},
          BackButton: { show() {}, hide() {}, onClick() {}, offClick() {} },
        },
      },
    });
  });
  await mockAdminApi(page);
  await page.goto('/admin?tgWebAppPlatform=android&tgWebAppData=tma-root-boundary');

  await expect(page).toHaveURL(/\/app$/);
  await expect(
    page.getByRole('heading', { name: 'Операции поддержки и безопасности' }),
  ).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Войти и продолжить' })).toBeVisible();
});

for (const theme of ['dark', 'light'] as const)
  for (const width of [390, 1440]) {
    test('activity ' + theme + ' ' + width, async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await setTheme(page, theme);
      await mockAdminApi(page);
      await page.goto('/admin');
      await page.getByRole('tab', { name: 'Агрегаты' }).click();
      await page.getByRole('button', { name: 'Активность клиентов' }).click();
      const dialog = page.getByRole('dialog', { name: 'Активность клиентов' });
      await expect(dialog.getByText('Доля активных за неделю · 50 %')).toBeVisible();
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await page.screenshot({ path: info.outputPath('activity.png') });
      await dialog.getByText('Посмотреть формулы').click();
      await expect(dialog.getByText(/Тренировки · 0. Прогресс · Нет данных/)).toBeVisible();
      await expect(dialog.getByText(/Импорт программ · Подтверждено 3 из 4 .*75 %/)).toBeVisible();
      await expect(dialog.getByText(/Импорт за 24 часа · Нет данных/)).toBeVisible();
      await expect(dialog.getByText(/Зарегистрировались за 30 дн. · 120/)).toBeVisible();
      await expect(dialog.getByText(/Для выводов пока мало наблюдений/)).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await expect(dialog.getByText(/Завершили тренировку за 72 часа · 0 из 0/)).toBeVisible();
      await dialog.getByText('Закрыть').click();
      await expect(dialog).toBeHidden();
    });
  }

test('V24 distinguishes local previews from decisions', async ({ page }) => {
  await mockAdminApi(page, { sample: false });
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Агрегаты' }).click();
  await page.getByRole('button', { name: 'Контекстная помощь' }).click();
  const dialog = page.getByRole('dialog', { name: 'За последние сутки' });
  await expect(dialog.getByText('Разбор подходов · 4')).toBeVisible();
  await expect(dialog.getByText('Разбор питания · 0')).toBeVisible();
  await expect(dialog.getByText('Всего предпросмотров · 4')).toBeVisible();
  await expect(dialog.getByText(/провайдер|токенов|квоте/i)).toHaveCount(0);
  await expect(dialog.getByText('Подтверждения · 75 %')).toBeVisible();
  await expect(dialog.getByText('Исправления среди подтверждений · 33,3 %')).toBeVisible();
  await expect(dialog.getByText('Отмены · 25 %')).toBeVisible();
  await dialog.getByText('Закрыть').click();
  await expect(dialog).toBeHidden();
});

test('activity distinguishes unavailable sample from zero actions', async ({ page }) => {
  await mockAdminApi(page, { sample: false });
  await page.goto('/admin');
  await page.getByRole('tab', { name: 'Агрегаты' }).click();
  await page.getByRole('button', { name: 'Активность клиентов' }).click();
  const dialog = page.getByRole('dialog', { name: 'Активность клиентов' });
  await dialog.getByText('Посмотреть формулы').click();
  await expect(dialog.getByText(/Питание · Нет данных/)).toBeVisible();
  await expect(dialog.getByText(/Завершили тренировку за 72 часа · Нет данных/)).toBeVisible();
});
