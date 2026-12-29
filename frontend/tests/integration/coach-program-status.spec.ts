// Use a disposable seeded PostgreSQL stack with dev-login and no external delivery.
// From frontend, set PW_BASE_URL=http://127.0.0.1:18161 and run:
// playwright test -c tests/integration coach-program-status.spec.ts --browser chromium --workers=2 --fully-parallel --trace off
// Repeat with --browser webkit.
import { randomInt } from 'node:crypto';
import { expect, test, type BrowserContext, type Locator, type Page } from '@playwright/test';
import type {
  ApiSchemas,
  Client,
  CoachAssignedProgram,
  ProgramTemplate,
} from '../../src/shared/api/types';

const stack = new URL(process.env.PW_BASE_URL ?? 'http://127.0.0.1:18161');
if (
  stack.protocol !== 'http:' ||
  stack.hostname !== '127.0.0.1' ||
  !stack.port ||
  stack.port === '18080' ||
  stack.href !== stack.origin + '/'
) {
  throw new Error('Use an isolated loopback test stack, never the existing DEV instance.');
}
const baseURL = stack.origin;
type Assignment = ApiSchemas['ProgramAssignmentResponse'];

async function signIn(
  context: BrowserContext,
  id: number,
  name: string,
  trainer: boolean,
  theme: string,
) {
  const request = context.request;
  const login = await request.post('/api/v1/auth/dev-login', {
    data: { telegram_user_id: id, full_name: name, is_coach: trainer },
  });
  expect(login.status()).toBe(200);
  const token = (await login.json()).access_token as string;
  const headers = { Authorization: 'Bearer ' + token };
  await context.addInitScript(
    ({ token, theme, baseURL }) => {
      if (location.origin !== baseURL) return;
      sessionStorage.setItem('fit_access_token', token);
      localStorage.setItem('app-theme', theme);
    },
    { token, theme, baseURL },
  );
  const get = async <T>(path: string): Promise<T> => {
    const response = await request.get('/api/v1/' + path, { headers });
    expect(response.status(), path).toBe(200);
    return response.json();
  };
  const post = async <T>(path: string, data?: object, status = 200): Promise<T> => {
    const response = await request.post('/api/v1/' + path, { headers, data });
    expect(response.status(), path).toBe(status);
    if (status === 204) return undefined as T;
    return response.json();
  };
  const me = await get<{ id: number }>('me');
  return { id: me.id, name, context, get, post, headers };
}

type Actor = Awaited<ReturnType<typeof signIn>>;

async function connect(coach: Actor, client: Actor) {
  const link = await coach.post<{ code: string }>('coach/invite-links', undefined, 201);
  await client.post('me/coach-invites/link/confirm', { token: link.code }, 204);
}

for (const width of [393, 1440]) {
  const touch = width === 393;
  for (const theme of ['light', 'dark'] as const) {
    test(`#1861 program ownership follows the current relationship (${width} ${theme})`, async ({
      browser,
    }, info) => {
      test.setTimeout(100_000);
      const contexts: BrowserContext[] = [];
      const failures: string[] = [];
      const seed = 18_610_000_000_000 + 10 * randomInt(100_000_000);
      const actor = async (name: string, trainer = false) => {
        const context = await browser.newContext({
          baseURL,
          serviceWorkers: 'block',
          hasTouch: touch,
          colorScheme: theme,
          viewport: { width, height: touch ? 852 : 900 },
          // Match the migrated stack's distinct synthetic clients without disabling rate limits.
          extraHTTPHeaders: { 'X-Forwarded-For': `127.61.${seed % 239}.${contexts.length + 1}` },
        });
        contexts.push(context);
        context.on('page', (page) => {
          page.on('pageerror', (error) =>
            failures.push(error.name + ' ' + new URL(page.url()).pathname),
          );
          page.on('console', (message) => {
            if (message.type() === 'error') failures.push('console error');
          });
          page.on('response', (response) => {
            if (response.status() >= 400)
              failures.push(response.status() + ' ' + new URL(response.url()).pathname);
          });
          page.on('requestfailed', (request) => {
            const error = request.failure()?.errorText ?? 'unknown';
            if (!/abort|cancel/i.test(error))
              failures.push(error + ' ' + new URL(request.url()).pathname);
          });
        });
        return signIn(context, seed + contexts.length, name, trainer, theme);
      };
      const capture = async (page: Page, target: Locator, file: string) => {
        await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme);
        await target.scrollIntoViewIfNeeded();
        await target.evaluate((node) =>
          node.scrollIntoView({ block: 'center', behavior: 'instant' }),
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          width + 1,
        );
        await page.screenshot({ path: info.outputPath(file + '.png'), animations: 'disabled' });
      };
      const activate = async (control: Locator) => {
        if (touch) await control.tap();
        else {
          await control.focus();
          await expect(control).toBeFocused();
          await control.press('Enter');
        }
      };
      try {
        const personal = await actor('Клиент Бета');
        const templates = await personal.get<ProgramTemplate[]>('programs/templates/mine');
        const bwf = templates.find((t) => t.slug === 'bwf-recommended-routine')!;
        const strength = templates.find((t) => t.slug === 'stronglifts-5x5')!;
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(
          new Date(),
        );
        const schedule = { start_date: today, duration_weeks: 4, replace_active: false };
        const plan = await personal.post<Assignment>(
          `programs/templates/${bwf.id}/assign-to-me`,
          schedule,
        );
        expect(plan).toMatchObject({ duration_weeks: 4, workouts_created: 12, status: 'active' });

        const coach = await actor('Тренер Альфа', true);
        await connect(coach, personal);
        const empty = await actor('Клиент Гамма');
        const assigned = await actor('Клиент Дельта');
        const switched = await actor('Клиент Омега');
        const prior = await actor('Тренер Сигма', true);
        await connect(coach, empty);
        await connect(coach, assigned);
        await connect(prior, switched);
        const assign = (client: Actor) =>
          `coach/clients/${client.id}/templates/${strength.id}/assign`;
        const current = await coach.post<Assignment>(assign(assigned), schedule);
        const restricted = await prior.post<Assignment>(assign(switched), schedule);
        await connect(coach, switched);
        expect(await prior.get('coach/clients')).toEqual([]);
        expect(await prior.get('coach/assigned-programs')).toEqual([]);
        await prior.post(assign(switched), schedule, 404);
        for (const viewer of [prior, coach]) {
          const denied = await viewer.context.request.get(
            `/api/v1/programs/assigned/${restricted.user_program_id}/revisions`,
            { headers: viewer.headers },
          );
          expect(denied.status()).toBe(404);
        }
        const clients = await coach.get<Client[]>('coach/clients');
        const states = [
          [personal, 'personal', 'Есть личная программа'],
          [empty, 'none', 'Плана нет'],
          [assigned, 'coach', 'Есть программа тренера'],
          [switched, 'unavailable', 'Назначение недоступно'],
        ] as const;
        expect(clients).toHaveLength(states.length);
        for (const [user, status] of states) {
          expect(clients.find((c) => c.id === user.id)?.program_status).toBe(status);
        }
        const visible = await coach.get<CoachAssignedProgram[]>('coach/assigned-programs');
        expect(visible.map((row) => row.id)).toEqual([current.user_program_id]);
        const path = `programs/assigned/${plan.user_program_id}`;
        const end = new Date(Date.parse(today) + 27 * 86_400_000).toISOString().slice(0, 10);
        const calendar = `workouts/schedule?date_from=${today}&date_to=${end}`;
        const versions = await personal.get(path + '/revisions');
        const workouts = await personal.get(calendar);
        expect(workouts).toHaveLength(12);
        await coach.post(assign(personal), schedule, 409);
        expect(await personal.get(path + '/revisions')).toEqual(versions);
        expect(await personal.get(calendar)).toEqual(workouts);

        const openPlan = async (client: Actor, title: string) => {
          const page = await client.context.newPage();
          await page.goto('/app?section=programs');
          await expect(page.locator('#active-program-title')).toHaveText(title);
          return page;
        };
        const athlete = await openPlan(personal, bwf.title);
        await expect(athlete.locator('.program-active__head')).toContainText('Личная программа');
        await capture(athlete, athlete.locator('.program-active__head'), 'plan');
        const coached = await openPlan(assigned, strength.title);
        await expect(coached.locator('.program-active__head')).toContainText('Программа тренера');
        await capture(coached, coached.locator('.program-active__head'), 'coach-plan');
        const unassigned = await openPlan(empty, 'План ещё не выбран');
        await capture(unassigned, unassigned.locator('#active-program-title'), 'empty-plan');
        const page = await coach.context.newPage();
        await page.goto('/coach?tab=clients');
        const row = (user: Actor) =>
          page.locator('.coach-client-row__main').filter({ hasText: user.name });
        for (const [user, , label] of states) await expect(row(user)).toContainText(label);
        await capture(page, row(personal), 'list');
        const filter = page.getByRole('combobox', { name: 'Показать', exact: true });
        await filter.selectOption('without_program');
        await expect(page.locator('.coach-client-row__main')).toHaveCount(1);
        await expect(row(empty)).toBeVisible();
        await filter.selectOption('all');
        await activate(row(personal));
        await expect(page.locator('#coach-client-detail-title')).toHaveText(personal.name);
        const overview = page.locator('.coach-client-overview');
        await expect(overview).toContainText('Есть личная программа');
        const nextWorkout = overview
          .locator(':scope > div')
          .filter({ hasText: 'Следующая тренировка' });
        await expect(nextWorkout.locator('strong')).toHaveText(/\d+ .+ · .+/);
        await capture(page, overview, 'overview');
        const section = page.locator('#coach-client-program');
        await activate(section.locator(':scope > summary'));
        await expect(section.locator('.coach-client-programs__head')).toContainText(
          'Есть личная программа',
        );
        await expect(section).not.toContainText(bwf.title);
        await expect(section.locator('.coach-program-assignment')).toHaveCount(0);
        await capture(page, section.locator('.coach-client-programs__head'), 'program');
        for (const [user, status, label] of states.slice(1)) {
          if (touch) await activate(page.getByRole('button', { name: 'К списку клиентов' }));
          await activate(row(user));
          await expect(page.locator('#coach-client-detail-title')).toHaveText(user.name);
          await expect(overview).toContainText(label);
          await activate(section.locator(':scope > summary'));
          await expect(section.locator('.coach-client-programs__head')).toContainText(label);
          await expect(section.locator('.coach-program-assignment')).toHaveCount(
            status === 'none' ? 1 : 0,
          );
          if (status === 'coach') await expect(section).toContainText(strength.title);
          if (status === 'unavailable') {
            await expect(section).not.toContainText(strength.title);
            await expect(section).not.toContainText(prior.name);
            await capture(page, section.locator('.coach-client-programs__head'), 'restricted');
          }
        }
        await activate(
          touch
            ? page
                .getByRole('navigation', { name: 'Основная навигация' })
                .getByRole('link', { name: 'Программы', exact: true })
            : page.getByRole('tab', { name: 'Программы', exact: true }),
        );
        const operations = page.locator('.coach-program-operations');
        await activate(operations.locator(':scope > summary'));
        await operations.getByLabel('Базовый шаблон').selectOption(String(strength.id));
        const recipient = (user: Actor) =>
          operations.locator('.coach-program-operations__client').filter({ hasText: user.name });
        for (const [user, , label] of states) await expect(recipient(user)).toContainText(label);
        await expect(recipient(assigned)).toContainText(strength.title);
        await expect(recipient(personal)).not.toContainText(bwf.title);
        await expect(recipient(switched)).not.toContainText(strength.title);
        await expect(recipient(switched)).not.toContainText(prior.name);
        const check = recipient(personal).getByRole('checkbox');
        if (touch) await check.tap();
        else await check.press('Space');
        await expect(check).toBeChecked();
        const submit = operations.locator('form button[type="submit"]');
        await expect(submit).toBeDisabled();
        await capture(page, recipient(personal), 'recipient');

        expect(failures).toEqual([]);
        // Both changes originate in other sessions. The open form must catch up without a reload.
        const lifecycle = await personal.get<ApiSchemas['ProgramLifecycleResponse']>(
          path + '/lifecycle',
        );
        const completed = await personal.post(path + '/lifecycle', {
          action: 'complete',
          reason: 'План завершён',
          expected_revision_number: lifecycle.current_revision_number,
        });
        expect(completed).toMatchObject({ status: 'completed', is_active: false });
        const detached = await empty.context.request.delete('/api/v1/me/trainer', {
          headers: empty.headers,
        });
        expect(detached.status()).toBe(204);
        await coach.post(assign(empty), schedule, 404);
        await expect(recipient(personal)).toContainText('Плана нет', { timeout: 45_000 });
        await expect(recipient(empty)).toHaveCount(0);
        await expect(submit).toBeEnabled();
        await expect(athlete.locator('#active-program-title')).toHaveText('План ещё не выбран', {
          timeout: 35_000,
        });
        await expect(coached.locator('#active-program-title')).toHaveText(strength.title);
        await capture(athlete, athlete.locator('#active-program-title'), 'completed');
        await expect(recipient(assigned)).toContainText('Есть программа тренера');
        await expect(recipient(switched)).toContainText('Назначение недоступно');
        await capture(page, recipient(personal), 'refreshed');
        expect(failures).toEqual([]);
      } finally {
        await Promise.all(contexts.map((context) => context.close()));
      }
    });
  }
}
