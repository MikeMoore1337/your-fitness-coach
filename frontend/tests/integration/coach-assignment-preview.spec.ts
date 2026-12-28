// Use a disposable seeded PostgreSQL stack with dev-login and no external delivery.
// From frontend, set PW_BASE_URL=http://127.0.0.1:18161 and run:
// playwright test -c tests/integration coach-assignment-preview.spec.ts --browser chromium --workers=2 --fully-parallel --trace off
// Repeat with --browser webkit after the one-minute dev-login window.
import { randomInt } from 'node:crypto';
import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
  type Request,
} from '@playwright/test';
import type { ApiSchemas, CoachAssignedProgram, ProgramTemplate } from '../../src/shared/api/types';
import { expectNoHorizontalOverflow } from '../e2e/fixtures/mobile-tma';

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
    data: { telegram_user_id: id, username: '', full_name: name, is_coach: trainer },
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

const assignedPath = (program: Assignment) => 'programs/assigned/' + program.user_program_id;
const assignmentPath = (client: Actor, template: ProgramTemplate) =>
  'coach/clients/' + client.id + '/templates/' + template.id + '/assign';

async function complete(client: Actor, program: Assignment) {
  const path = assignedPath(program) + '/lifecycle';
  const state = await client.get<ApiSchemas['ProgramLifecycleResponse']>(path);
  const completed = await client.post(path, {
    action: 'complete',
    reason: 'Программа завершена',
    expected_revision_number: state.current_revision_number,
  });
  expect(completed).toMatchObject({ is_active: false, status: 'completed' });
}

for (const width of [393, 1440]) {
  const touch = width === 393;
  for (const theme of ['light', 'dark'] as const) {
    const race = theme === 'light';
    const lostResponses = race ? 0 : touch ? 1 : 2;
    const scenario = race ? 'status change and revocation' : 'lost replies x' + lostResponses;
    test(`#1862 mixed group then individual assignment, ${scenario} (${width} ${theme})`, async ({
      browser,
    }, info) => {
      test.setTimeout(150_000);
      const contexts: BrowserContext[] = [];
      const failures: string[] = [];
      const expectedFailures = new Map<string, number>();
      const seed = 18_620_000_000_000 + 10 * randomInt(100_000_000);
      const actor = async (name: string, trainer = false) => {
        const context = await browser.newContext({
          baseURL,
          serviceWorkers: 'block',
          hasTouch: touch,
          colorScheme: theme,
          viewport: { width, height: touch ? 852 : 900 },
        });
        contexts.push(context);
        context.on('page', (page) => {
          page.on('pageerror', (error) =>
            failures.push(error.name + ' ' + new URL(page.url()).pathname),
          );
          page.on('console', (message) => {
            if (message.type() !== 'error') return;
            const source = message.location().url;
            const path = source ? new URL(source, baseURL).pathname : '';
            if (
              !expectedFailures.has(path) ||
              !/Failed to load resource|Fetch API cannot load/i.test(message.text())
            )
              failures.push('console ' + path);
          });
          page.on('response', (response) => {
            const path = new URL(response.url()).pathname;
            if (response.status() >= 400 && expectedFailures.get(path) !== response.status())
              failures.push(response.status() + ' ' + path);
          });
          page.on('requestfailed', (request) => {
            const path = new URL(request.url()).pathname;
            if (
              expectedFailures.get(path) !== 0 &&
              !/abort|cancel/i.test(request.failure()?.errorText ?? '')
            )
              failures.push('network ' + path);
          });
        });
        return signIn(context, seed + contexts.length, name, trainer, theme);
      };
      const capture = async (page: Page, target: Locator, file: string) => {
        await expect(page.locator('html')).toHaveAttribute('data-color-scheme', theme);
        await target.evaluate((node) =>
          node.scrollIntoView({ block: 'center', behavior: 'instant' }),
        );
        await expectNoHorizontalOverflow(page);
        await page.screenshot({ path: info.outputPath(file + '.png'), animations: 'disabled' });
      };
      const activate = async (control: Locator, key = 'Enter') => {
        if (touch) await control.tap();
        else {
          // The group selector renders disabled while the roster is loading.
          await expect(control).toBeEnabled();
          await control.focus();
          await expect(control).toBeFocused();
          await control.press(key);
        }
      };
      try {
        const coach = await actor('Тренер Альфа', true);
        const empty = await actor('Клиент Бета');
        const finished = await actor('Клиент Гамма');
        const personal = await actor('Клиент Дельта');
        const managed = await actor('Клиент Омега');
        const other = await actor(race ? 'Клиент Сигма' : 'Тренер Сигма', !race);
        const last = await actor('Клиент Каппа');
        const members = [empty, finished, personal, managed, ...(race ? [other] : []), last];
        const ready = [empty, finished, ...(race ? [other, last] : [])];
        const skipped = [
          [personal, 'Есть личная программа'],
          [managed, 'Есть программа тренера'],
          ...(!race ? [[last, 'Назначение недоступно'] as const] : []),
        ] as const;
        const templates = await personal.get<ProgramTemplate[]>('programs/templates/mine');
        const bwf = templates.find((t) => t.slug === 'bwf-recommended-routine')!;
        const strength = templates.find((t) => t.slug === 'stronglifts-5x5')!;
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' }).format(
          new Date(),
        );
        const schedule = { start_date: today, duration_weeks: 4, replace_active: false };
        const selfAssign = (client: Actor) =>
          client.post<Assignment>('programs/templates/' + bwf.id + '/assign-to-me', schedule);
        const privatePlan = await selfAssign(personal);
        const priorPlan = await selfAssign(finished);
        await complete(finished, priorPlan);
        if (!race) {
          await connect(other, last);
          await other.post(assignmentPath(last, bwf), schedule);
        }
        for (const member of members) await connect(coach, member);
        const existing = await coach.post<Assignment>(assignmentPath(managed, bwf), schedule);
        const group = await coach.post<ApiSchemas['GroupView']>(
          'coach/groups',
          { name: 'Смешанная группа', client_ids: members.map((user) => user.id) },
          201,
        );
        const version = { [group.id]: group.version };
        if (!race) {
          await other.post(
            'coach/bulk/preview',
            { groups: version, action: 'program', client_ids: [] },
            409,
          );
          expect(await other.get('coach/clients')).toEqual([]);
        }
        const history = (client: Actor, program: Assignment) =>
          client.get<ApiSchemas['ProgramRevisionResponse'][]>(assignedPath(program) + '/revisions');
        const end = new Date(Date.parse(today) + 27 * 86_400_000).toISOString().slice(0, 10);
        const calendar = 'workouts/schedule?date_from=' + today + '&date_to=' + end;
        const workouts = await personal.get(calendar);
        expect(workouts).toHaveLength(12);
        const snapshots = await Promise.all([
          history(personal, privatePlan),
          history(finished, priorPlan),
          history(managed, existing),
        ]);
        expect(snapshots[1]).toHaveLength(2);

        const page = await coach.context.newPage();
        const writes: Request[] = [];
        page.on('request', (request) => {
          if (
            request.method() === 'POST' &&
            /\/coach\/clients\/\d+\/templates\/\d+\/assign$/.test(request.url())
          )
            writes.push(request);
        });
        const pathFor = (client: Actor) => '/api/v1/' + assignmentPath(client, strength);
        const attempts = (client: Actor) =>
          writes.filter((req) => new URL(req.url()).pathname === pathFor(client));
        await page.goto('/coach?tab=clients');
        const groups = page.getByRole('region', { name: 'Группы клиентов' });
        await activate(groups.getByRole('button', { name: 'Выбрать нескольких' }));
        await activate(groups.getByRole('tab', { name: 'Программа', exact: true }));
        await activate(groups.getByRole('checkbox', { name: group.name }), 'Space');
        // A direct selection can overlap the group. The coach must see exactly one row per client.
        await activate(groups.getByRole('checkbox', { name: personal.name }), 'Space');
        await activate(groups.getByRole('button', { name: 'Проверить получателей' }));
        await expect(groups.getByRole('status')).toContainText(
          `Можно назначить: ${ready.length}. Пропущено: ${skipped.length}.`,
        );
        for (const [client, reason] of skipped) {
          await expect(
            groups.locator('.practice-row').filter({ hasText: client.name }),
          ).toContainText(reason);
        }
        const proceed = groups.getByRole('button', {
          name: 'Перейти к программам · ' + ready.length,
        });
        await capture(page, groups.locator('.practice-row').first(), 'group');
        await activate(proceed);
        const operations = page.locator('.coach-program-operations');
        await expect(operations).toHaveAttribute('open', '');
        const selector = operations.getByLabel('Базовый шаблон');
        await selector.selectOption(String(strength.id));
        const row = (client: Actor) =>
          operations.locator('.coach-program-operations__client').filter({ hasText: client.name });
        for (const client of members) await expect(row(client).getByRole('checkbox')).toBeChecked();
        for (const [client, reason] of skipped) await expect(row(client)).toContainText(reason);
        for (const client of ready) await expect(row(client)).toContainText('Плана нет');
        const submit = operations.locator('form button[type="submit"]');
        const counts = `${ready.length}. Пропущено: ${skipped.length}.`;
        await expect(operations).toContainText('Без плана: ' + counts);
        await expect(submit).toHaveText('Назначить выбранным · ' + ready.length);
        await capture(page, row(personal), 'selection');
        const dialog = page.getByRole('dialog', { name: 'Назначить один шаблон клиентам?' });
        const preview = async (count: number) => {
          const pending = page.waitForResponse('**/coach/bulk/preview');
          await activate(submit);
          const response = await pending;
          expect(response.status()).toBe(200);
          expect(response.request().postDataJSON()).toMatchObject({
            action: 'program',
            template_id: strength.id,
          });
          const targets = (await response.json()) as ApiSchemas['BulkRecipient'][];
          expect(targets.filter((target) => target.eligible)).toHaveLength(count);
          expect(response.request().postDataJSON().groups).toEqual(count === 1 ? {} : version);
          await expect(dialog).toBeVisible();
          await expect(dialog.locator(':focus')).toHaveCount(1);
          return targets;
        };
        const targets = await preview(ready.length);
        await expect(dialog).toContainText('Получат программу: ' + counts);
        await expect(dialog.locator('li')).toHaveCount(members.length);
        for (const member of members) await expect(dialog).toContainText(member.name);
        for (const [, reason] of skipped) await expect(dialog).toContainText(reason);
        await expect(dialog).not.toContainText(bwf.title);
        if (!race) await expect(dialog).not.toContainText(other.name);
        expect(writes).toHaveLength(0);
        const confirm = (count: number) =>
          dialog.getByRole('button', { name: 'Назначить ' + count, exact: true });
        await capture(page, confirm(ready.length), 'confirm');

        // Change other sessions only after the final preview, or lose the response after commit.
        const lostIds: number[] = [];
        let latePlan: Assignment | undefined;
        if (race) {
          expectedFailures.set(pathFor(other), 409);
          expectedFailures.set(pathFor(last), 404);
          latePlan = await selfAssign(other);
          const detached = await last.context.request.delete('/api/v1/me/trainer', {
            headers: last.headers,
          });
          expect(detached.status()).toBe(204);
        } else {
          expectedFailures.set(pathFor(empty), 0);
          await page.route(
            baseURL + pathFor(empty),
            async (route) => {
              const committed = await route.fetch();
              expect(committed.status()).toBe(200);
              lostIds.push((await committed.json()).user_program_id);
              await route.abort('failed');
            },
            { times: lostResponses },
          );
        }
        await activate(confirm(ready.length));
        const outcomes = operations.locator('.coach-program-operations__results');
        const result = (client: Actor) => outcomes.locator('li').filter({ hasText: client.name });
        await expect(result(finished)).toContainText('программа назначена');
        if (lostResponses === 2) {
          const retry = operations.getByRole('button', { name: 'Повторить без ответа · 1' });
          await expect(retry).toBeVisible();
          await capture(page, retry, 'retry');
          await activate(retry);
        }
        await expect(result(empty)).toContainText('программа назначена');
        await expect(outcomes.locator('li')).toHaveCount(members.length);
        for (const [client, reason] of skipped)
          await expect(result(client)).toContainText('Пропущено. ' + reason);
        if (race) {
          await expect(result(other)).toContainText('Не назначено. Есть личная программа');
          await expect(outcomes.locator('li').filter({ hasText: /Получатель \d+/ })).toContainText(
            'Нет действующей связи',
          );
          await expect(operations).not.toContainText(last.name);
          await expect(row(other)).toContainText('Есть личная программа');
          expect(await history(other, latePlan!)).toHaveLength(1);
          await coach.post(assignmentPath(last, strength), schedule, 404);
        } else {
          await expect(outcomes).not.toContainText(other.name);
        }
        for (const client of [empty, finished])
          await expect(row(client)).toContainText('Есть программа тренера');
        await expect(submit).toBeDisabled();
        await capture(page, outcomes, 'results');
        expect(writes).toHaveLength(ready.length + lostResponses);
        const keys = new Set<string>();
        for (const client of ready) {
          const requests = attempts(client);
          expect(requests).toHaveLength(client === empty ? 1 + lostResponses : 1);
          const finalResponse = await requests.at(-1)!.response();
          expect(finalResponse?.status(), pathFor(client)).toBe(
            race && client === other ? 409 : race && client === last ? 404 : 200,
          );
          const target = targets.find((t) => t.client_id === client.id)!;
          expect(target.eligible).toBe(true);
          expect(target.link_id).toBeGreaterThan(0);
          const key = requests[0]!.headers()['idempotency-key']!;
          expect(key).toBeTruthy();
          keys.add(key);
          for (const request of requests) {
            expect(request.headers()['idempotency-key'] === key).toBe(true);
            expect(request.postDataJSON()).toMatchObject({
              link_id: target.link_id,
              groups: version,
              replace_active: false,
            });
          }
        }
        expect(keys.size).toBe(ready.length);
        expect(await personal.get(calendar)).toEqual(workouts);
        expect(await history(personal, privatePlan)).toEqual(snapshots[0]);
        expect(await history(finished, priorPlan)).toEqual(snapshots[1]);
        expect(await history(managed, existing)).toEqual(snapshots[2]);
        const programs = await coach.get<CoachAssignedProgram[]>('coach/assigned-programs');
        expect(programs).toHaveLength(3);
        for (const client of [empty, finished]) {
          const assigned = programs.filter((p) => p.client_id === client.id);
          expect(assigned).toHaveLength(1);
          expect(assigned[0]).toMatchObject({
            template_id: strength.id,
            is_active: true,
            current_revision_number: 1,
          });
          if (client === empty) expect(lostIds).toEqual(Array(lostResponses).fill(assigned[0]!.id));
        }
        const checkPlan = async (client: Actor, source: string, title: string, file: string) => {
          const plan = await client.context.newPage();
          await plan.goto('/app?section=programs');
          await expect(plan.locator('#active-program-title')).toHaveText(title);
          const head = plan.locator('.program-active__head');
          await expect(head).toContainText(source);
          await capture(plan, head, file);
          return plan;
        };
        await checkPlan(empty, 'Программа тренера', strength.title, 'client');
        const athlete = await checkPlan(personal, 'Личная программа', bwf.title, 'personal');
        await expect(submit).toBeDisabled();
        expect(failures).toEqual([]);

        // Only a failed, still-linked recipient remains selected. An ineligible selection stays blocked.
        await expect(
          operations.locator('.coach-program-operations__client input:checked'),
        ).toHaveCount(race ? 1 : 0);
        if (race) {
          const failed = row(other).getByRole('checkbox');
          await expect(failed).toBeChecked();
          await activate(failed, 'Space');
        }
        await activate(row(personal).getByRole('checkbox'), 'Space');
        await expect(operations).toContainText('Без плана: 0. Пропущено: 1.');
        await expect(submit).toBeDisabled();
        await capture(page, submit, 'blocked');
        // Once the client completes the plan, this same selection becomes eligible without a reload.
        await complete(personal, privatePlan);
        const archive = await history(personal, privatePlan);
        expect(archive).toHaveLength(2);
        await expect(row(personal)).toContainText('Плана нет', { timeout: 45_000 });
        await expect(athlete.locator('#active-program-title')).toHaveText('План ещё не выбран', {
          timeout: 35_000,
        });
        await expect(submit).toBeEnabled();
        await expect(submit).toHaveText('Назначить выбранным · 1');
        await preview(1);
        if (touch) await activate(dialog.getByRole('button', { name: 'Отмена', exact: true }));
        else await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        expect(attempts(personal)).toHaveLength(0);
        await expect(row(personal).getByRole('checkbox')).toBeChecked();
        const single = await preview(1);
        expect(single.map((target) => target.client_id)).toEqual([personal.id]);
        await expect(dialog).toContainText(personal.name);
        await expect(dialog).not.toContainText(empty.name);
        await capture(page, confirm(1), 'single');
        await activate(confirm(1));
        await expect(result(personal)).toContainText('программа назначена');
        await expect(outcomes.locator('li')).toHaveCount(1);
        await expect(row(personal).getByRole('checkbox')).not.toBeChecked();
        await expect(row(personal)).toContainText('Есть программа тренера');
        await capture(page, outcomes, 'single-result');
        await expect(athlete.locator('#active-program-title')).toHaveText(strength.title, {
          timeout: 45_000,
        });
        await expect(athlete.locator('.program-active__head')).toContainText('Программа тренера');
        await capture(athlete, athlete.locator('.program-active__head'), 'client-refreshed');
        expect(await history(personal, privatePlan)).toEqual(archive);
        expect(attempts(personal)).toHaveLength(1);
        const direct = attempts(personal)[0]!;
        expect((await direct.response())?.status()).toBe(200);
        expect(direct.postDataJSON()).toMatchObject({
          link_id: single[0]!.link_id,
          replace_active: false,
        });
        expect(direct.postDataJSON().groups).toEqual({});
        expect(direct.headers()['idempotency-key']).toBeTruthy();
        expect(writes).toHaveLength(ready.length + lostResponses + 1);
        expect(failures).toEqual([]);
      } finally {
        await Promise.all(contexts.map((context) => context.close()));
      }
    });
  }
}
