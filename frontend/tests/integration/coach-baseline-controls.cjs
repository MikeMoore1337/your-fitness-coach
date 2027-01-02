// Supplementary control paths, no writes. Run after the #1997 seed.
const { chromium, webkit } = require('playwright');
const { expect } = require('@playwright/test');

const out = process.argv[2];
const baseURL = 'http://127.0.0.1:18551';
async function controls(browser, engine, width, n) {
  const mobile = width === 393;
  const p = await browser.newPage({
    baseURL,
    viewport: { width, height: mobile ? 852 : 1000 },
    hasTouch: mobile,
    serviceWorkers: 'block',
  });
  p.setDefaultTimeout(6000);
  const role = (kind, name, root = p) =>
    root.getByRole(kind, { name, exact: typeof name === 'string' });
  const btn = (name) => role('button', name);
  const text = (name) => p.getByText(name, { exact: true });
  const row = { engine, width, n };
  const shot = (label) =>
    p.screenshot({ path: out + '/' + [engine, width, label].join('-') + '.png' });
  const today = async () => {
    await p.goto('/coach?tab=today');
    await role('tab', /^Анкеты/).waitFor();
  };
  try {
    const login = await p.request.post('/api/v1/auth/dev-login', {
      data: { telegram_user_id: 19970000 + n, is_coach: true },
    });
    expect(login.ok()).toBeTruthy();
    await p.addInitScript(
      (t) => sessionStorage.setItem('fit_access_token', t),
      (await login.json()).access_token,
    );
    if (n === 0) {
      await p.goto('/coach?tab=today');
      const invite = btn('Пригласить первого клиента');
      await invite.click({ trial: true });
      await expect(text('Клиент подтвердит связь')).toBeVisible();
      row.buttons = await p.locator('main button:visible').allInnerTexts();
      row.alerts = await p.getByRole('alert').count();
      row.inbox = await p.getByTestId('coach-inbox').count();
      await shot('empty');
    } else if (n === 100) {
      await today();
      await role(
        mobile ? 'link' : 'tab',
        'Клиенты',
        mobile ? role('navigation', 'Основная навигация') : p,
      ).click();
      const long = p.getByText(/Александра Оченьдлинная/).first();
      await long.waitFor();
      await long.scrollIntoViewIfNeeded();
      row.longName = await long.innerText();
      await p.locator('html').evaluate((x) => (x.style.fontSize = '200%'));
      row.zoomOverflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      await shot('zoom');
    } else if (n === 3) {
      await today();
      for (const label of ['Открытые задачи', 'Пакеты']) {
        await role('combobox', 'События клиентов').selectOption({ label });
        await expect(text('В этом фильтре пусто')).toBeVisible();
      }
      await shot('filter');
      await btn('Все анкеты').click();
      await expect(p.getByTestId('coach-inbox')).toContainText('из 60');
      const reports = p.getByTestId('coach-inbox').getByRole('listitem');
      const vera = reports.filter({ has: text('Вера Север') });
      const link = role('link', 'Проверить', vera.first());
      await link.evaluate((x) => x.scrollIntoView({ block: 'center', behavior: 'instant' }));
      const y = await link.evaluate((x) => x.getBoundingClientRect().top);
      await link.click();
      await text('Контроль 0-01').waitFor();
      const past = role('region', 'Прошлое задание');
      await expect(past).toContainText('Отмечено клиентом');
      row.outcome = await past.innerText();
      row.sections = await p.locator('article > details[id]:visible').count();
      row.links = await role('navigation', 'Данные клиента').getByRole('link').count();
      await (mobile ? btn('К событиям') : role('tab', 'Сегодня')).click();

      try {
        await expect(link).toBeFocused();
        await expect(role('combobox', 'События клиентов')).toHaveValue('reviews');
        row.focus = 'PASS';
        row.returnDelta = (await link.evaluate((x) => x.getBoundingClientRect().top)) - y;
        row.exposed = await link.evaluate((x) => {
          const r = x.getBoundingClientRect();
          return x.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
      } catch {
        row.focus = 'FAIL';
        row.filter = await role('combobox', 'События клиентов').inputValue();
        row.returnedLink = await link.getAttribute('href');
        await shot('return');
        await btn('Все анкеты').click();
        await expect(p.getByTestId('coach-inbox')).toContainText('из 60');
      }
      await role('combobox', 'Страница очереди').selectOption({ label: 'Стр. 2' });
      await role('link', 'Проверить', vera.first()).click();
      await text('Контроль 0-04').waitFor();
      await btn('Ответить клиенту').click();
      await p.getByLabel('Клиент получит этот ответ').fill('Контроль ответа');
      await btn('Добавить задание').click();
      await p.getByLabel('Задание клиенту').fill('Уточнить запас');
      const due = new Date(Date.now() + 86400000).toISOString().slice(0, 16);
      await p.getByLabel(/^Срок ·/).fill(due);
      await btn('Проверить ответ').click();
      await btn('Отправить клиенту').waitFor();
      await expect(text('Уточнить запас')).toBeVisible();
      await shot('preview');
      row.preview = await text('Уточнить запас').isVisible();
      await today();
      await btn('Все анкеты').click();
      await expect(p.getByTestId('coach-inbox')).toContainText('из 60');
      const twins = reports.filter({ hasText: 'Илья Мирный' });
      const labels = await twins.locator('strong').allInnerTexts();
      const distinct = [...new Set(labels)].sort(
        (a, b) => Number(a.split('№')[1]) - Number(b.split('№')[1]),
      );
      expect(distinct.length).toBe(2);
      for (const [i, name] of distinct.entries()) {
        if (i) {
          await today();
          await btn('Все анкеты').click();
          await expect(p.getByTestId('coach-inbox')).toContainText('из 60');
        }
        await role('link', 'Проверить', reports.filter({ hasText: name }).first()).click();
        await text('Контроль ' + (i + 1) + '-01').waitFor();
        await expect(past).toContainText(i ? 'Нет отметки клиента' : 'Отмечено клиентом');
        await expect(past).toContainText('Подходящей записи нет');
        row['twin' + i] = await past.innerText();
      }
    } else {
      await today();
      await text('К продлению · 2').waitFor({ state: 'attached' });
      row.tabs = await p.getByTestId('coach-inbox').getByRole('tab').allInnerTexts();
      row.firstSix = await p.getByTestId('coach-inbox').locator('li strong').allInnerTexts();
      await btn(/^Итоги 22/).click();
      await role('link', 'Посмотреть отчёты').click();
      await text('Без ответа: 22').waitFor();
      await expect(btn('Ответить клиенту')).toHaveCount(22);
      row.editors = await p.locator('article textarea:visible').count();
      row.screens = await p.evaluate(() => document.documentElement.scrollHeight / innerHeight);
      await shot('reviews');
      for (const [label, action, heading, detail] of [
        ['Открытые задачи', 'К задаче', 'Задача', 'Проверить темп'],
        ['Пакеты', 'К пакету', 'Пакет', 'Осталось встреч: 1'],
        ['Ближайшие встречи', 'Открыть встречу', 'Встреча', 'Встреча сегодня'],
        ['Оплаты', 'К платежу', 'Платёж', 'Ожидается оплата'],
      ]) {
        await today();
        await role('combobox', 'События клиентов').selectOption({ label });
        const link = role('link', action, p.getByRole('listitem').filter({ hasText: detail }));
        const id = new URL(await link.getAttribute('href'), baseURL).searchParams.get(
          'operation_id',
        );
        await link.click();
        const target = role('region', heading + ' №' + id);
        await target.waitFor();
        row[heading] = await target.innerText();
      }
    }
    row.status = row.focus === 'FAIL' ? 'FAIL' : 'PASS';
  } catch (e) {
    row.status = 'FAIL';
    row.error = e.message.slice(0, 400);
    await shot('failure-' + n);
  }
  console.log(JSON.stringify(row));
  await p.close();
}
(async () => {
  for (const [engine, b] of Object.entries({ chromium, webkit })) {
    const browser = await b.launch();
    try {
      for (const w of [393, 1440])
        for (const n of [0, 22, 3, 100]) await controls(browser, engine, w, n);
    } finally {
      await browser.close();
    }
  }
})();
