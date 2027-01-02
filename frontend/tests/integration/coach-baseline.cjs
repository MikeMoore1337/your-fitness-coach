// Standalone measurements. Run from repository root against disposable #1997 only.
const { chromium, webkit } = require('playwright');
const { expect } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const [, , out, mode] = process.argv;
const cachePair = mode === '--cache-pair';
const baseURL = 'http://127.0.0.1:18551';
assert.equal(
  execFileSync('docker', ['port', 'yfc1997-backend-1', '8000/tcp'], { encoding: 'utf8' }).trim(),
  '127.0.0.1:18551',
);
const sha = process.env.BASELINE_SHA;
assert.match(sha || '', /^[a-f0-9]{40}$/);
const query = `select json_agg(r) from (select u.telegram_user_id-19970000 n,
c.client_user_id client,t.client_user_id twin,t.due_at_utc due,p.expires_on expires,
w.id report,w.week_start first,w.week_end last,w.note
from users u join coach_clients c on c.coach_user_id=u.id and c.private_name='Вера Север'
join coach_tasks t on t.coach_user_id=u.id and t.title='Проверить темп'
join coach_packages p on p.coach_user_id=u.id and p.name='Север плюс'
join weekly_check_ins w on w.user_id=c.client_user_id and w.note in ('Контроль 0-01','Контроль 0-04')) r`;
const oracle = JSON.parse(
  execFileSync('docker', ['exec', 'yfc1997-db-1', 'psql', '-U', 'yfc_dev', '-At', '-c', query], {
    encoding: 'utf8',
  }),
);
const file = out + '/baseline.jsonl';
assert.ok(!fs.existsSync(file), 'Choose a fresh output directory');
const date = (d) =>
  new Date(d + 'T12:00Z').toLocaleDateString('ru-RU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Moscow',
  });
const week = (r) => date(r.first) + ' – ' + date(r.last);
const client = 'Вера Север';
async function attempt(browser, engine, width, theme, n, scenario, rep, token, context) {
  const touch = width === 393,
    height = touch ? 852 : width === 1440 ? 1000 : 1080;
  const p = context
    ? await context.newPage()
    : await browser.newPage({
        baseURL,
        viewport: { width, height },
        colorScheme: theme,
        hasTouch: touch,
        serviceWorkers: 'block',
        timezoneId: 'Europe/Moscow',
      });
  const r = oracle.find((x) => x.n === n && x.note.endsWith(scenario === 2 ? '04' : '01'));
  const row = {
    ...(cachePair ? { cache: rep === 1 ? 'first' : 'repeat' } : {}),
    sha,
    engine,
    version: browser.version(),
    width,
    height,
    touch,
    theme,
    n,
    scenario,
    rep,
    clicks: 0,
    transitions: 0,
    expands: 0,
    searches: 0,
    researches: 0,
    returns: 0,
    reentries: 0,
    requests: 0,
    scroll: 0,
    overflow: 0,
    client: null,
    week: null,
    recipient: null,
    target: null,
    status: 'FAIL',
  };
  const role = (name, kind = 'button', root = p) =>
    root.getByRole(kind, { name, exact: typeof name === 'string' });
  const text = (name, root = p) => root.getByText(name, { exact: true });
  const see = async (loc) => {
    await loc.waitFor();
    await loc.scrollIntoViewIfNeeded();
    await expect(loc).toBeInViewport();
  };
  const click = async (loc, kind) => {
    await see(loc);
    if (touch) await loc.tap();
    else await loc.click();
    row.clicks++;
    if (kind) row[kind]++;
  };
  const nav = (name) => click(role(name, touch ? 'link' : 'tab'), 'transitions');
  const check = (key, value) => {
    row[key] = value;
    assert.ok(value, key);
  };
  let start;
  p.setDefaultTimeout(5000);
  try {
    await p.addInitScript(
      ({ token, theme }) => {
        sessionStorage.setItem('fit_access_token', token);
        localStorage.setItem('app-theme', theme);
        let y = 0;
        window.measure = () => {
          window.distance += Math.abs(scrollY - y);
          y = scrollY;
          window.extra = Math.max(window.extra, document.documentElement.scrollWidth - innerWidth);
        };
        window.distance = window.extra = 0;
        addEventListener('scroll', window.measure);
      },
      { token, theme },
    );
    await p.goto('/coach?tab=today');
    await expect(p.locator('html')).toHaveAttribute('data-color-scheme', theme);
    await role('Все анкеты').waitFor();
    await expect(p.getByTestId('coach-inbox')).toContainText('Всего анкет к проверке — 60');
    await role(/^Просрочено/).waitFor();

    p.on('request', () => row.requests++);
    start = performance.now();
    if (scenario === 1) {
      await click(role(/^Просрочено · 3/), 'transitions');
      const task = text('Проверить темп').locator('..');
      await see(task);
      check('client', (await task.innerText()).includes('Илья Мирный · Клиент №' + r.twin));
      check(
        'target',
        Date.parse(await task.locator('time').getAttribute('datetime')) ===
          Date.parse(r.due + 'Z') && (await task.innerText()).includes('Просрочено'),
      );
      row.record = r.twin + ' / Проверить темп';
    } else if (scenario === 3) {
      await nav('Программы');
      await click(text('Программы клиентов'), 'expands');
      await role('Поиск по клиенту или программе', 'searchbox').fill(client);
      row.searches++;
      const cards = p.locator('article').filter({ has: text(client) });
      await see(cards.filter({ hasText: 'Архив' }).first());
      const active = cards.filter({ hasText: 'Активна' });
      await see(active.getByText(/^Тяга Север ·/));
      check('client', await text(client, active).isVisible());
      check('target', (await active.innerText()).includes('4 дня'));
      row.record = client + ' / Тяга Север';
    } else if (scenario === 4) {
      await nav('Ещё');
      await click(text('Пакеты и оплаты'), 'transitions');
      const pack = p.locator('article').filter({ has: text('Север плюс') });
      await see(pack);
      check('client', await text(client, pack).isVisible());
      await expect(pack).toContainText('Осталось занятий · 1 из 2');
      await expect(pack).toContainText('Ожидается');
      await expect(p.locator('article').filter({ has: text('Север старт') })).toContainText(
        '0 из 1',
      );
      await click(
        role('История списаний', 'button', text('Север плюс · осталось 1 из 2').locator('../..')),
        'expands',
      );
      await see(p.getByText(/Списано 1 · встреча/));
      check(
        'target',
        await text('Действует до ' + r.expires.split('-').reverse().join('.')).isVisible(),
      );
      row.record = client + ' / Север плюс / ' + r.expires;
    } else {
      await click(role('Все анкеты'), 'searches');
      await expect(p.getByTestId('coach-inbox')).toContainText('из 60');
      if (scenario === 2) {
        await role('Страница очереди', 'combobox').selectOption({ label: 'Стр. 2' });
        row.clicks++;
      }
      const item = p
        .getByRole('listitem')
        .filter({ has: text(client) })
        .filter({ hasText: new RegExp('отчёт · ' + Number(r.first.slice(-2)) + '(–| )') });
      await click(role('Проверить', 'link', item), 'transitions');
      await see(text(r.note));
      const params = new URL(p.url()).searchParams;
      check(
        'client',
        params.get('client_id') === String(r.client) && (await role(client, 'heading').isVisible()),
      );
      check('week', params.get('check_in_id') === String(r.report));
      row.record = r.report;
      if (scenario === 2) {
        await see(role('Дни с записями о питании', 'group'));
        await click(role('Заметка только мне'), 'expands');
        await role('Эту запись видите только вы', 'textbox').fill('Личное наблюдение');
        await click(role('Ответить клиенту'), 'expands');
        await role('Клиент получит этот ответ', 'textbox').fill('Продолжайте по плану');
        await click(role('Проверить ответ'), 'transitions');
        await see(role('Отправить клиенту'));
        check('recipient', await text(client + ' · Клиент №' + r.client).isVisible());
        check(
          'target',
          (await text(week(r)).isVisible()) &&
            (await text('Продолжайте по плану').isVisible()) &&
            !(await p.locator('body').innerText()).includes('Личное наблюдение'),
        );
      } else {
        await see(text('Проверить запас 0'));
        await click(role(/^Есть запись · запас 2/), 'expands');
        await see(text('Подход 1 · повторов 8 · 40 кг'));
        check(
          'target',
          (await text('Запас повторений · 2').isVisible()) &&
            (await role('Жим лежа', 'heading').isVisible()),
        );
      }
    }
    row.status = 'PASS';
  } catch (e) {
    row.error = e.message
      .split('\n')
      .slice(0, 4)
      .join(' ')
      .replace(/\x1b\[[0-9;]*m/g, '')
      .slice(0, 350);
  }
  row.ms = start ? Math.round(performance.now() - start) : null;
  [row.scroll, row.overflow] = await p.evaluate(() => {
    window.measure();
    return [window.distance, window.extra];
  });
  const key = [engine, width, theme, n, scenario, rep].join('-');
  if (
    row.status === 'FAIL' ||
    (rep === 1 &&
      n === 3 &&
      engine === 'chromium' &&
      width !== 1920 &&
      touch === (theme === 'light'))
  )
    await p.screenshot({ path: out + '/' + key + '.png' });
  fs.appendFileSync(file, JSON.stringify(row) + '\n');
  console.log(key, row.status, row.ms, row.error || '');
  await p.close();
}
async function main() {
  for (const [engine, b] of Object.entries({ chromium, webkit })) {
    const browser = await b.launch();
    try {
      const ctx = await browser.newContext({ baseURL });
      for (const n of cachePair ? [3] : [3, 10, 30, 100]) {
        const login = await ctx.request.post('/api/v1/auth/dev-login', {
          data: { telegram_user_id: 19970000 + n, is_coach: true },
        });
        assert.equal(login.status(), 200);
        const token = (await login.json()).access_token;
        if (cachePair) {
          for (const s of [1, 2, 3, 4, 5]) {
            const context = await browser.newContext({
              baseURL,
              viewport: { width: 393, height: 852 },
              colorScheme: 'light',
              hasTouch: true,
              serviceWorkers: 'block',
              timezoneId: 'Europe/Moscow',
            });
            for (const rep of [1, 2])
              await attempt(browser, engine, 393, 'light', n, s, rep, token, context);
            await context.close();
          }
          continue;
        }
        for (const width of [393, 1440, 1920])
          for (const theme of ['light', 'dark'])
            for (
              let rep = 1;
              rep <= (width === 1920 ? 1 : engine === 'chromium' && theme === 'light' ? 5 : 2);
              rep++
            )
              for (let s = 1; s <= 5; s++)
                await attempt(browser, engine, width, theme, n, s, rep, token);
      }
    } finally {
      await browser.close();
    }
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
