"use strict";
const { chromium, webkit, expect } = require("@playwright/test");
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const { pathToFileURL } = require("node:url");
const root = path.resolve(__dirname, ".."),
  url = pathToFileURL(root + "/index.html").href;
const summary = [];
async function run(browser, n, width, height, theme, full) {
  const touch = width < 500,
    eng = browser.browserType().name(),
    id = `${n}-${eng}-${width}-${theme}`;
  const ctx = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    reducedMotion: "reduce",
    locale: "ru-RU",
    colorScheme: theme,
    timezoneId: "Europe/Moscow",
  });
  const tracing = full && width === 393 && theme === "dark";
  if (tracing) await ctx.tracing.start({ screenshots: false, snapshots: true, sources: false });
  const p = await ctx.newPage(),
    errors = [],
    log = [];
  let start = 0,
    steps = [],
    scenario = "";
  p.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  p.on("request", (r) => {
    if (/^https?:/.test(r.url())) errors.push(r.url());
  });
  p.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  p.setDefaultTimeout(8000);
  p.setDefaultNavigationTimeout(16000);
  const el = (a) => p.locator(`button[data-act="${a}"]:visible`).last();
  const click = async (a) => {
    steps.push(a);
    if (touch) await el(a).tap();
    else await el(a).click();
  };

  const visibleText = async (t) =>
    assert((await p.locator("body").innerText()).includes(t), `${scenario}: ${t} missing`);
  const noText = async (t) =>
    assert(!(await p.locator("body").innerText()).includes(t), `${scenario}: ${t} leaked`);
  const layout = async () => {
    const undersized = await p.evaluate(() =>
      [...document.querySelectorAll("button,select,input,summary,.link")]
        .filter((e) => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 43.9)
        .map((e) => [e.tagName, e.textContent.slice(0, 35)]),
    );
    assert.deepEqual(undersized, [], id + " " + scenario + " targets " + JSON.stringify(undersized));
    const sizes = await p.evaluate(() =>
      [
        document.documentElement,
        ...document.querySelectorAll("dialog[open],button,main,aside,section,dd,summary"),
      ]
        .filter((e) => e.clientWidth && e.scrollWidth > e.clientWidth + 1)
        .map((e) => [e.tagName, e.className, e.scrollWidth, e.clientWidth]),
    );
    assert.deepEqual(sizes, [], id + " " + scenario + " " + JSON.stringify(sizes));
  };
  const shot = async (label = "") => {
    await layout();
    if ([393, 1440].includes(width) || label)
      await p.screenshot({ path: `${root}/screens/${id}${label}.png`, caret: "initial" });
  };
  const begin = async (c) => {
    if (await p.locator("dialog[open]").count()) await p.keyboard.press("Escape");
    await p.selectOption("#case", c);
    scenario = c;
    steps = [];
    start = performance.now();
    await layout();
  };
  const end = async (check, role = "клиент") => {
    await layout();
    log.push({
      scenario,
      role,
      steps: [...steps],
      expected: check,
      actual: "PASS",
      elapsed_ms: Math.round(performance.now() - start),
    });
  };

  try {
    await p.goto(url);
    await p.locator(`a[href="#${n}"]`).click();
    await p.locator("#case").waitFor();
    if (theme === "light") await click("theme");
    await p.evaluate(() => document.fonts.ready);
    await layout();
    await p.locator("#case").focus();
    await p.keyboard.press("Tab");
    assert.equal(await p.evaluate(() => document.activeElement.dataset.act), "reset");
    assert(
      await p.evaluate(() => parseFloat(getComputedStyle(document.activeElement).outlineWidth) >= 2),
    );
    await p.keyboard.press("Enter");
    await p.locator("aside summary").click();
    await click("baseline");
    await p.locator("dialog img").evaluate((img) => img.decode());
    await p.keyboard.press("Escape");
    await p.locator("aside summary").click();
    await p.evaluate(() => window.scrollTo(0, 0));
    const all = await p.locator("#case option").evaluateAll((opts) => opts.map((o) => o.value));
    if (n === 1) {
      await begin("return");
      await click("history");
      await visibleText("45 кг × 12");
      await click("machine-a");
      await visibleText("60 кг × 10");
      await visibleText("Сиденье 4");
      await visibleText("18 декабря");
      await noText("45 кг × 12");
      await shot();
      await end("У окна · 18 декабря · 60 × 10");
      await click("machine-b");
      await visibleText("Сиденье 7");
      await visibleText("45 кг × 12");
      await click("machine-a");
      await visibleText("Сиденье 4");
      await click("machine-all");
      await visibleText("27 ноября");
      await click("machine-u");
      await noText("18 декабря");
      await click("close");
      await click("history");
      await visibleText("25 декабря");
      await p.keyboard.press("Escape");
      if (full)
        for (const c of all.slice(1)) {
          await begin(c);
          await click("history");
          if (c === "error") {
            await visibleText("Не удалось");
            await click("retry");
            await visibleText("25 декабря");
          } else if (c === "empty") await visibleText("не настроены");
          else if (c === "first" || c === "legacy") {
            await click(c === "first" ? "machine-c" : "machine-a");
            await visibleText("пока нет результатов");
          } else if (c === "unknown") {
            await click("machine-u");
            await visibleText("25 декабря");
            await noText("18 декабря");
          } else {
            await click("machine-a");
            await visibleText("60 кг × 10");
            if (c === "plain") await visibleText("памятки нет");
            await click("machine-b");
            await visibleText(c === "scale" ? "Деление 9" : c === "same" ? "60 кг × 12" : "45 кг × 12");
          }
          await end("Выбор по метке, восстановление или явное отсутствие результата");
        }
    }

    if (n === 2) {
      const work = () => p.evaluate(() => JSON.stringify(s.workout));
      for (const c of full ? all : ["personal", "coach", "five"]) {
        await begin(c);
        const before = await work();
        await click("menu");
        await click("estimate");
        if (c === "error") {
          await visibleText("не загрузился");
          await click("reload");
        }
        if (c === "empty") await visibleText("Все подходы выполнены");
        else if (c === "missing") {
          await visibleText("Время неизвестно");
          await noText("По плану ≈");
        } else {
          if (c === "five") await visibleText("не поместиться");
          else if (["pause", "rest"].includes(c)) {
            await visibleText("Без запаса времени");
            await visibleText("22 мин 15 с");
            await visibleText("По плану ≈ 15 мин");
            await visibleText("Может остаться — тяга к поясу");
          } else if (c === "extra") {
            await visibleText("Может остаться — сгибание ног");
            await visibleText("23 мин 30 с");
          } else {
            await visibleText("13 мин 30 с");
            await visibleText("20 мин 45 с");
            await visibleText("Может остаться — тяга к поясу");
          }
          if (c === "coach") await visibleText("обязательный отдых");
          if (c === "offline" || c === "pending") await visibleText("локальной записи");
          if (c === "edited" || c === "active") await visibleText("Черновик");
          if (c === "personal") {
            await shot();
            await click("minutes-5");
            await visibleText("не поместиться");
            await click("minutes-10");
            await visibleText("7 мин 15 с");
            await click("minutes-20");
            await visibleText("Может остаться — тяга к поясу");
            await click("minutes-30");
            await visibleText("весь остаток");
            await click("minutes-15");
            await click("minutes-15");
          }
        }
        await layout();
        await click("close");
        assert.equal(await work(), before);
        await end("Верный остаток или отказ от оценки, снимок тренировки совпал");
        if (c === "rest") {
          await click("tick");
          await visibleText("Идёт отдых · 1 мин");
        }
        if (c === "personal" || c === "pending") {
          await click("menu");
          await click("early");
          await visibleText(c === "pending" ? "Сначала синхронизируйте" : "Не отмечено подходов — 9");
          await p.keyboard.press("Escape");
          assert.equal(await work(), before);
        }
      }
    }

    if (n === 3) {
      const state = () =>
        p.evaluate(() => ({
          id: s.booking.id,
          start: s.booking.start,
          version: s.booking.version,
          charges: s.charges,
          count: s.count,
          balance: s.balance,
          phase: s.phase,
        }));
      const verify = async (phase, slot = -1) =>
        assert.deepEqual(await state(), {
          id: 42,
          start: ["2027-01-02T15:00:00Z", "2027-01-03T16:00:00Z", "2027-01-04T17:00:00Z"][slot + 1],
          version: slot < 0 ? 1 : 2,
          charges: 0,
          count: 1,
          balance: 8,
          phase,
        });
      for (const c of full ? all : ["normal", "race", "zones"]) {
        await begin(c);
        switch (c) {
          case "normal":
            await click("request");
            await verify("requested");
            await click("coach");
            await visibleText("Иван Орлов");
            await click("offer");
            await verify("offered");
            await visibleText("Свободно");
            if ([393, 1440].includes(width)) await shot("-coach");
            await click("client");
            await click("slot-0");
            await verify("offered");
            await visibleText("Ольга Соколова");
            await shot();
            await click("confirm");
            await verify("moved", 0);
            await click("coach");
            await visibleText("Перенос подтверждён");
            await visibleText("3 января");
            break;
          case "yes":
            await click("yes");
            await click("coach");
            await verify("confirmed");
            await visibleText("Клиент подтвердил");
            break;
          case "repeat":
            await click("request");
            await click("request");
            await verify("requested");
            await visibleText("уже есть");
            await click("withdraw");
            await verify("booked");
            break;
          case "decline":
            await click("decline");
            await verify("declined");
            await click("coach");
            await visibleText("отклонены");
            break;
          case "cancel":
            await click("cancel");
            await click("close");
            await verify("offered");
            await click("cancel");
            await click("cancelYes");
            await verify("cancelled");
            await click("client");
            await visibleText("Встреча отменена");
            await noText("Подтвердить перенос");
            break;
          case "expiry":
            await click("slot-0");
            await click("clock");
            await verify("expired");
            await visibleText("Срок предложения истёк");
            await visibleText("Встреча по плану");
            break;
          case "changed":
            await click("busy");
            await click("client");
            await verify("offered");
            await expect(el("slot-0")).toBeDisabled();
            break;
          case "busy":
            await expect(el("slot-0")).toBeDisabled();
            await click("slot-1");
            await click("confirm");
            await verify("moved", 1);
            break;
          case "race":
          case "stale":
          case "offline":
            await click("slot-0");
            await click("confirm");
            await verify("offered");
            await visibleText(c === "race" ? "уже занято" : c === "stale" ? "устарело" : "Нет сети");
            if (c === "offline") await click("online");
            else await click("slot-1");
            await click("confirm");
            await verify("moved", c === "offline" ? 0 : 1);
            break;
          case "parallel":
            await click("slot-0");
            await click("confirm");
            await visibleText("Ваш выбор не применён");
            await verify("moved", 1);
            await noText("Подтвердить перенос");
            break;
          case "double":
            await click("slot-0");
            await click("confirm");
            await click("confirm");
            await verify("moved", 0);
            await visibleText("Повтор ничего не изменил");
            break;
          case "zones":
            await visibleText("3 января");
            await visibleText("01:00");
            await visibleText("UTC+10");
            await click("slot-0");
            await click("confirm");
            await verify("moved", 0);
            await visibleText("4 января");
            await visibleText("02:00");
            await click("coach");
            await visibleText("3 января");
            await visibleText("19:00");
            break;
          case "revoked":
            await click("slot-0");
            await click("revoke");
            await noText("Соколова");
            await noText("января");
            await click("coach");
            await noText("Орлов");
            await visibleText("Доступ отозван");
            break;
          case "missing":
            await visibleText("недоступна");
            await noText("Соколова");
            break;
          case "loading":
            await visibleText("Загружаем");
            await click("load");
            await visibleText("Запланирована");
            break;
          default:
            throw Error(c);
        }
        await end(
          {
            yes: "confirmed",
            repeat: "booked",
            decline: "declined",
            cancel: "cancelled",
            expiry: "expired",
            changed: "offered",
            revoked: "доступ отозван",
            missing: "нет встречи",
            loading: "booked",
          }[c] || "moved",
          "клиент / тренер",
        );
      }
    }

    if (n === 4) {
      const why = {
        one: "хотя бы два",
        none: "хотя бы два",
        rir: "запаса повторов",
        machines: "Тренажёры различаются",
        movement: "Разные движения",
        two: "Одновременно изменили",
        freq: "Частота изменилась",
        context: "дома",
        partial: "не завершено",
        warmup: "Разминка не учитывается",
        range: "за границы",
        identity: "Не подтверждено место",
        missing: "снимок отсутствует",
        unknown: "причину не записали",
      };
      for (const c of full ? all : ["normal", "movement", "machines", "revoked"]) {
        await begin(c);
        const data = () => p.evaluate(() => JSON.stringify(s.data));
        const before = await data();
        if (c === "historic") {
          await visibleText("Исходное назначение");
          await click("latest");
        }
        if (c === "normal") {
          await p.locator("#date").fill("2026-12-17");
          await click("review");
          await visibleText("Выберите дату");
          await p.locator("#date").fill("2026-12-20");
          await click("review");
          await visibleText("хотя бы два");
          await click("back");
          await p.selectOption("[data-field=reason]", "goal");
          await p.fill("#comment", "Держать запас <2>");
          await p.locator("#date").fill("2026-12-26");
          await click("review");
          await visibleText("Изменение цели");
          await visibleText("Держать запас <2>");
          await click("back");
          await p.selectOption("[data-field=reason]", "load");
          await p.fill("#comment", "");
        }
        await click("review");
        await layout();
        if (c === "revoked") {
          await click("revoke");
          await noText("Иван");
          await noText("Тяга");
          await visibleText("Доступ отозван");
          await end("Данные скрыты", "тренер");
          continue;
        }
        if (why[c]) {
          await visibleText(why[c]);
          await noText("повторов за занятие");
          await expect(el("keep")).toHaveCount(0);
          await expect(el("revise")).toHaveCount(0);
          await click("low");
          await visibleText("Ваш выбор — Мало данных");
        } else {
          await visibleText("Сопоставимы по условиям");
          await visibleText("Слишком высокая нагрузка");
          assert.deepEqual(await p.locator(".comparison .value").allTextContents(), ["27", "31,5"]);
          if (c === "normal") await shot();
          await p.locator("#view summary").click();
          await visibleText("27 ноября");
          await visibleText("25 декабря");
          await layout();
          await p.locator("#view summary").click();
          await click("keep");
          await visibleText("Ваш выбор — Оставить");
          await click("undo");
          await click("revise");
          await visibleText("Ваш выбор — Пересмотреть");
        }
        assert.equal(before, await data());
        await end(why[c] || "Два решения доступны, факты неизменны", "тренер");
      }
    }

    // Reset must restore data as well as the visible selector.
    if (await p.locator("dialog[open]").count()) await p.keyboard.press("Escape");
    await click("reset");
    await expect(p.locator("#case")).toHaveValue(scenario);
    assert(await p.evaluate(() => JSON.stringify(s) === JSON.stringify(page.create(scenario))));
    assert.deepEqual(errors, []);
    assert(log.length > 0);
    summary.push({
      id,
      engine: browser.version(),
      viewport: [width, height],
      theme,
      touch,
      log,
      status: "PASS",
    });
    console.log(id, log.length, "PASS");
  } catch (e) {
    console.error(id, scenario, steps, e.message, errors);
    throw e;
  } finally {
    if (tracing) await ctx.tracing.stop({ path: `${__dirname}/trace-${n}-${eng}.zip` });
    await ctx.close();
  }
}
(async () => {
  const n = Number(process.argv[2]),
    quick = process.argv.includes("quick");
  await Promise.all(
    [chromium, webkit].map(async (engine) => {
      const b = await engine.launch();
      try {
        for (const [w, h] of quick
          ? [[393, 852]]
          : [
              [393, 852],
              [1440, 900],
              [375, 812],
              [1920, 1080],
            ]) {
          for (const t of quick ? ["dark"] : ["dark", "light"])
            await run(b, n, w, h, t, (w === 393 && t === "dark") || (w === 1440 && t === "light"));
        }
      } finally {
        await b.close();
      }
    }),
  );
  if (!quick)
    fs.writeFileSync(
      `${__dirname}/results-${n}.json`,
      JSON.stringify(
        summary.sort((a, b) => a.id.localeCompare(b.id)),
        null,
        2,
      ) + "\n",
    );
})().catch((err) => {
  console.error(err.stack?.slice(-610));
  process.exitCode = 1;
});
