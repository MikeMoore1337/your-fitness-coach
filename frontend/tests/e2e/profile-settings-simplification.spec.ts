import { expect, test } from '@playwright/test';
import { installPlatformApi } from './fixtures/platform-api';

test('desktop account entry stays available across primary sections and never opens the mobile sheet', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await installPlatformApi(page, { browserSession: true, authProviders: ['telegram', 'google'] });
  await page.goto('/app?section=profile');

  const accountEntry = page.getByRole('link', { name: 'Профиль и настройки', exact: true });
  await expect(accountEntry).toBeVisible();
  await expect(accountEntry).toHaveClass(/app-desktop-account-entry/);
  await expect(accountEntry).toHaveAttribute('aria-current', 'page');
  await expect(
    page.locator(
      '.app-bottom-nav__brand + .app-bottom-nav__profile-slot > .app-desktop-account-entry',
    ),
  ).toBeVisible();
  await expect(page.locator('.app-desktop-account-bar')).not.toBeAttached();
  await expect(page.locator('.app-bottom-nav__account-entry')).not.toBeAttached();
  await expect(page.getByRole('link', { name: 'Профиль', exact: true })).not.toBeAttached();
  await expect(page.getByText('Ресурсы', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Упражнения', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }),
  ).not.toBeAttached();
  await expect(page.locator('#appMorePanel')).not.toBeAttached();

  for (const section of ['today', 'programs', 'nutrition', 'progress']) {
    await page.goto(`/app?section=${section}`);
    await expect(accountEntry).toBeVisible();
    await expect(accountEntry).toHaveAttribute('href', '/app?section=profile');
    await expect(accountEntry).not.toHaveAttribute('aria-current', 'page');
  }
  await page.goto('/app?section=profile');
  await expect(accountEntry).toHaveAttribute('aria-current', 'page');

  const navigation = page.getByRole('navigation', { name: 'Основная навигация' });
  const theme = navigation.getByRole('button', { name: /Включить .* тему/ });
  const logout = navigation.getByRole('button', { name: 'Выйти из аккаунта' });
  const [themeBox, logoutBox] = await Promise.all([theme.boundingBox(), logout.boundingBox()]);
  expect(themeBox).not.toBeNull();
  expect(logoutBox).not.toBeNull();
  expect(Math.abs(themeBox!.width - logoutBox!.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(themeBox!.height - logoutBox!.height)).toBeLessThanOrEqual(1);

  // The profile module is lazy-loaded; ensure all disclosures mounted first.
  await expect(page.locator('.profile-settings > details.card-disclosure')).toHaveCount(6);
  await expect(page.locator('#profile-personal')).toHaveJSProperty('open', true);
  const summaryHeights = await page
    .locator('.profile-settings > details.card-disclosure:not([open]) > summary')
    .evaluateAll((summaries) => summaries.map((summary) => summary.getBoundingClientRect().height));
  expect(Math.max(...summaryHeights) - Math.min(...summaryHeights)).toBeLessThanOrEqual(1);

  await accountEntry.click();
  await expect(page).toHaveURL(/\/app\?section=profile$/);
  await expect(page.locator('#appMorePanel')).not.toBeAttached();
  await context.close();
});

test('mobile sheet closes cleanly on 899 to 900 resize and stays closed on return', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 899, height: 900 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await installPlatformApi(page, { browserSession: true, authProviders: ['telegram'] });
  await page.goto('/app?section=today');

  const mobileTrigger = page.getByRole('button', {
    name: 'Открыть профиль и настройки',
    exact: true,
  });
  await mobileTrigger.click();
  await expect(page.getByRole('dialog', { name: 'Профиль и настройки' })).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('position', 'fixed');

  await page.setViewportSize({ width: 900, height: 900 });
  await expect(page.locator('#appMorePanel')).not.toBeAttached();
  await expect(page.locator('body')).not.toHaveCSS('position', 'fixed');
  await expect(page.getByRole('link', { name: 'Профиль и настройки', exact: true })).toBeFocused();

  await page.setViewportSize({ width: 899, height: 900 });
  await expect(mobileTrigger).toBeVisible();
  await expect(mobileTrigger).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#appMorePanel')).not.toBeAttached();
  await context.close();
});

test('profile stays compact while disclosures, icons and shared provider actions remain usable', async ({
  browser,
}) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
  });
  const page = await context.newPage();
  await installPlatformApi(page, {
    browserSession: true,
    authProviders: ['telegram'],
  });
  await page.route('**/api/v1/public/config', (route) =>
    route.fulfill({
      json: {
        app_env: 'test',
        enable_dev_auth: true,
        enable_web_auth: true,
        enable_email_auth: false,
        telegram_bot_username: 'fit_test_bot',
        oauth_providers: ['google', 'yandex'],
      },
    }),
  );
  await page.goto('/app?section=profile');

  await expect(page.locator('.profile-identity')).not.toBeAttached();
  await expect(page.locator('.app-desktop-account-entry')).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Открыть профиль и настройки', exact: true }),
  ).toBeVisible();
  await expect(page.locator('.profile-settings-nav')).toHaveCount(0);

  const majorCards = page.locator('.profile-settings > details.card-disclosure');
  // Navigation renders before the lazily loaded profile; poll instead of reading zero early.
  await expect(majorCards).toHaveCount(6);
  for (const card of await majorCards.all()) await expect(card).not.toHaveAttribute('open');

  const equipmentCard = page.locator('.equipment-profiles-card');
  await expect(equipmentCard.locator('summary svg[data-icon="nav-plan"]')).toBeVisible();
  await equipmentCard.locator('summary').press('Enter');
  await expect(equipmentCard.getByRole('link', { name: 'Управлять профилями' })).toHaveAttribute(
    'href',
    '/app?section=profile&view=equipment',
  );

  await page.goto('/app?section=profile#profile-fitness');
  const profileCard = page.locator('#profile-personal');
  await expect(profileCard).toHaveAttribute('open');
  const saveProfile = page.getByRole('button', { name: 'Сохранить изменения' });
  await expect(saveProfile).toBeDisabled();
  await page.getByLabel('Имя').fill('Анна Петрова-Северная');
  await expect(saveProfile).toBeEnabled();

  const trainingPreferences = page.locator('#profile-training-preferences');
  await trainingPreferences.locator(':scope > summary').press('Enter');
  await expect(trainingPreferences).toHaveAttribute('open');
  const schedule = trainingPreferences.getByText('Расписание', { exact: true }).locator('..');
  const scheduleDetails = schedule.locator('xpath=ancestor::details[1]');
  await expect(scheduleDetails).not.toHaveAttribute('open');
  const scheduleSummary = scheduleDetails.locator(':scope > summary');
  await scheduleSummary.focus();
  await expect(scheduleSummary).toBeFocused();
  await scheduleSummary.press('Enter');
  await expect(scheduleDetails).toHaveAttribute('open');

  await page.goto('/app?section=profile#profile-notifications');
  const notificationCenter = page
    .getByText('Центр уведомлений', { exact: true })
    .locator('xpath=ancestor::details[1]');
  await expect(notificationCenter).not.toHaveAttribute('open');
  await notificationCenter.locator(':scope > summary').focus();
  await page.keyboard.press('Space');
  await expect(notificationCenter).toHaveAttribute('open');

  await page.goto('/app?section=profile#profile-security');
  await page.getByText('Способы входа', { exact: true }).click();
  const googleAction = page.getByRole('button', { name: 'Привязать Google' });
  await expect(googleAction).toHaveClass(/oauth-button--google/);
  await expect(googleAction.locator('.oauth-button__icon img')).toBeVisible();
  await context.close();
});

test('captures matching compact Profile state in light and dark themes', async ({ browser }) => {
  for (const surface of [
    { name: 'mobile-390x844', width: 390, height: 844, hasTouch: true, fullPage: false },
    { name: 'desktop-1280x900', width: 1280, height: 900, hasTouch: false, fullPage: true },
  ] as const) {
    for (const theme of ['light', 'dark'] as const) {
      const context = await browser.newContext({
        viewport: { width: surface.width, height: surface.height },
        hasTouch: surface.hasTouch,
        colorScheme: theme,
      });
      await context.addInitScript((selectedTheme) => {
        localStorage.setItem('app-theme', selectedTheme);
      }, theme);
      const page = await context.newPage();
      await installPlatformApi(page, {
        browserSession: true,
        authProviders: ['telegram', 'google'],
      });
      await page.goto('/app?section=profile');
      await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme);
      await expect(page.getByRole('heading', { name: 'Профиль и настройки' })).toBeVisible();
      await expect(page.locator('.profile-settings-nav')).toHaveCount(0);
      await expect(page.locator('.profile-settings > details.card-disclosure')).toHaveCount(6);
      if (surface.hasTouch) {
        await expect(page.locator('.profile-identity')).not.toBeAttached();
        await expect(page.locator('.app-desktop-account-entry')).not.toBeVisible();
        await expect(page.locator('.profile-settings > details[open]')).toHaveCount(0);
      } else {
        await expect(page.locator('.app-desktop-account-entry')).toBeVisible();
        await expect(page.locator('.profile-settings > details[open]')).toHaveCount(1);
        await expect(page.locator('#profile-personal')).toHaveJSProperty('open', true);
      }
      await page.screenshot({
        path: `../.artifacts/screenshots/task-122/profile-compact-${surface.name}-${theme}.png`,
        fullPage: surface.fullPage,
      });
      await context.close();
    }
  }
});

test('weekly feedback restores the expanded notification center only on return', async ({
  page,
}) => {
  await installPlatformApi(page, { browserSession: true });
  const centerUrl = '/app?section=profile#profile-notifications';
  const destination =
    '/app?section=profile&feedback_id=25&return_to=' + encodeURIComponent(centerUrl);
  const at = '2026-08-24T09:30:00+03:00';
  await page.route(/\/api\/v1\/notifications$/, (route) =>
    route.fulfill({
      json: [
        {
          id: 14,
          category: 'coach_feedback',
          event_kind: 'transactional',
          title: 'Ответ тренера',
          body: 'Откройте ответ в приложении.',
          created_at: at,
          scheduled_for: at,
          delivery_status: 'sent',
          sent_at: at,
          read_at: null,
          action_url: destination,
        },
      ],
    }),
  );
  await page.route('**/notifications/14/open', (route) =>
    route.fulfill({ json: { destination, stale: false, message: null } }),
  );
  await page.route('**/check-ins/trainer-feedback/25', (route) =>
    route.fulfill({
      json: {
        id: 25,
        response: 'Сохраняйте ровный темп.',
        task_title: 'Укажите запас повторений',
        due_at: at,
        completed_at: null,
        coach_name: 'Ирина',
        week_start: '2026-08-17',
        week_end: '2026-08-23',
      },
    }),
  );
  await page.goto(centerUrl);
  const center = page.locator('details.notification-center');
  const summary = center.locator('summary');
  await expect(summary).toBeVisible();
  await expect(center).not.toHaveAttribute('open');
  await summary.press('Enter');
  await center.getByRole('button', { name: 'Открыть: Ответ тренера' }).click();
  await expect(page).toHaveURL(destination);
  await expect(page.getByText('Сохраняйте ровный темп.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Отметить выполненным' })).toBeEnabled();
  await page.getByRole('link', { name: 'К уведомлениям' }).click();
  await expect(page).toHaveURL(centerUrl);
  await expect(center).toHaveAttribute('open');
  await expect(summary).toBeFocused();
});
