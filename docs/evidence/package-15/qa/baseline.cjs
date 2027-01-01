const { chromium, expect } = require("@playwright/test"),
  assert = require("node:assert/strict"),
  fs = require("fs");
const baseURL = "http://127.0.0.1:18080",
  lab = process.argv.includes("lab"),
  origin = lab ? "http://127.0.0.1:18715" : baseURL,
  out = __dirname + "/../screens/" + (lab ? "paired-" : "dev-");
const records = [];
const routes = [
  ["today", "/app"],
  ["profile", "/app?section=profile"],
  ["program", "/app?section=programs"],
  ["calendar", "/coach?tab=tools"],
  ["client", "/coach?tab=clients"],
];
async function flow(browser, entry, width, theme) {
  const [id, path] = entry,
    coach = path.startsWith("/coach"),
    ctx = await browser.newContext({
      baseURL,
      viewport: { width, height: width === 393 ? 852 : 900 },
      hasTouch: width === 393,
      reducedMotion: "reduce",
      colorScheme: theme,
      timezoneId: "Europe/Moscow",
      serviceWorkers: "block",
    }),
    req = ctx.request;
  try {
    const auth = await req.post(origin + "/api/v1/auth/dev-login", {
      data: { telegram_user_id: coach ? 1002 : 2001, is_coach: coach, is_admin: false },
    });
    assert.equal(auth.status(), 200);
    const { access_token } = await auth.json();
    const me = await req.get(origin + "/api/v1/me", {
      headers: { authorization: "Bearer " + access_token },
    });
    assert.equal(me.status(), 200);
    assert.equal((await me.json()).is_coach, coach);
    await ctx.addInitScript(
      ({ token, theme, baseURL }) => {
        if (location.origin === baseURL) {
          sessionStorage.setItem("fit_access_token", token);
          localStorage.setItem("app-theme", theme);
        }
      },
      { token: access_token, theme, baseURL },
    );
    const p = await ctx.newPage(),
      api = [],
      blocked = [],
      actions = [];
    await ctx.route("**/*", (r) => {
      let x = r.request(),
        u = new URL(x.url());
      if (u.origin !== baseURL) return r.abort();
      if (!["GET", "HEAD", "OPTIONS"].includes(x.method())) {
        blocked.push(u.pathname);
        return r.abort();
      }
      return lab && u.pathname.startsWith("/api/")
        ? r.continue({ url: origin + u.pathname + u.search })
        : r.continue();
    });
    p.on("response", (r) => {
      let path = new URL(r.url()).pathname;
      if (path.startsWith("/api/")) api.push(path + ":" + r.status());
    });
    p.setDefaultTimeout(7500);
    await p.goto(path);
    await p.waitForLoadState("networkidle", { timeout: 8500 }).catch(() => {});
    await p.evaluate(() => document.fonts.ready);
    const snap = async (name) => {
      await p.evaluate(() => document.fonts.ready);
      await p.screenshot({ path: out + name + "-" + width + ".png", animations: "disabled" });
      records.push({
        role: coach ? "тренер" : "клиент",
        width,
        theme,
        source: lab ? "FastAPI SQLite" : "Windows DEV",
        browser: browser.version(),
        screen: name,
        route: p.url().slice(baseURL.length),
        actions: [...actions],
        blocked: [...new Set(blocked)],
        status: "PASS",
      });
      console.log(name, width, "PASS");
    };
    const text = (name) => p.getByText(name, { exact: true }).first();
    const act = async (name) => {
      actions.push(name);
      await text(name).click();
    };
    const btn = async (name) => {
      actions.push(name);
      await p.getByRole("button", { name, exact: true }).first().click();
    };
    p.setDefaultTimeout(10000);
    if (id === "today") {
      const loaded = p
        .waitForResponse((r) => r.url().includes("/set-history") && r.status() === 200, {
          timeout: 13000,
        })
        .catch(() => null);
      await act("Продолжить тренировку");
      const response = await loaded;
      assert(response);
      if (lab)
        assert.equal(
          JSON.stringify(await response.json()).match(/"history_status":"matched"/g)?.length,
          3,
        );
      await expect(p.getByText("Обновляем историю…").first()).toBeHidden();
      await p.evaluate(() =>
        Promise.all(
          Array.from(document.images)
            .filter((i) => i.loading !== "lazy")
            .map((i) => i.decode().catch(() => {})),
        ),
      );
      await snap("sets");
      await btn("История");
      await expect(p.getByRole("dialog", { name: "История" })).toBeVisible();
      await expect(text("Загружаем последний результат…")).toBeHidden();
      if (lab) await expect(p.getByRole("dialog", { name: "История" })).toContainText("45 кг × 12");
      await snap("history");
      actions.push("Закрыть");
      await p.keyboard.press("Escape");
      await btn("Заметки");
      await expect(text("Заметка к этому выполнению")).toBeVisible();
      if (lab) await expect(p.locator("body")).toContainText("У входа, сиденье 7");
      await snap("notes");
      await act("Отмена");
      await btn("Меню упражнения");
      await snap("menu");
      await btn("Закончить раньше");
      await text("Завершить неполную тренировку?").waitFor();
      if (lab) await expect(p.locator("body")).toContainText("подходов: 9");
      await snap("finish");
    }
    if (id === "profile") {
      await act("Тренер и приглашения");
      await text("Встречи с тренером").scrollIntoViewIfNeeded();
      if (lab) await expect(p.locator("body")).toContainText("18:00");
      await snap(id);
    }
    if (id === "program") {
      await act("Управление программой");
      await act("Назначение и изменения");
      await act("Все этапы и изменения");
      await text("История изменений").scrollIntoViewIfNeeded();
      actions.push("Раскрыть версию");
      await p.locator(".program-revision-timeline summary").first().click();
      await text("Причина").scrollIntoViewIfNeeded();
      await snap(id);
    }
    if (id === "calendar") {
      await act("Расписание и встречи");
      await text("Собираем расписание…").waitFor({ state: "hidden" });
      await expect(p.locator("body")).toContainText("Рабочий день");
      if (lab) {
        const next = new Date(Date.now() + 86400000);
        let date = next.toLocaleDateString("ru-RU", {
          day: "numeric",
          month: "long",
          timeZone: "Europe/Moscow",
        });
        if (next.getUTCDay() === 1) await btn("Следующая неделя");
        actions.push("Выбрать день", "Раскрыть встречу");
        await p
          .getByRole("button", { name: new RegExp("(?:^| )" + date) })
          .first()
          .click();
        await p.locator(".meeting-details summary").first().click();
        await snap("schedule");
        await btn("Изменить");
        await text("Сохранить перенос").scrollIntoViewIfNeeded();
      }
      await snap(id);
    }
    if (id === "client") {
      await act(lab ? "Иван Орлов" : "DEV / клиент 3");
      await act("Программа тренировок");
      await text("Все этапы и изменения").waitFor();
      if (!lab) {
        await text("Все этапы и изменения").evaluate((e) => e.scrollIntoView({ block: "center" }));
      } else {
        await act("Все этапы и изменения");
        actions.push("Раскрыть версию");
        await p.locator(".program-revision-timeline summary").first().click();
        await text("Слишком высокая нагрузка").waitFor();
        await p
          .locator(".program-revision-timeline")
          .first()
          .evaluate((e) => e.scrollIntoView({ block: "center" }));
      }
      await snap(id);
    }
  } finally {
    await ctx.close();
  }
}
(async () => {
  for (const [e, w, t] of [
    [chromium, 393, "dark"],
    [chromium, 1440, "light"],
  ]) {
    let b = await e.launch();
    try {
      for (const x of routes)
        if (!process.argv.includes("only") || process.argv.includes(x[0]))
          await flow(b, x, w, t).catch((e) => {
            console.log(x[0], e.message.slice(0, 270));
            process.exitCode = 1;
          });
    } finally {
      await b.close();
    }
  }
  if (!process.exitCode && !process.argv.includes("only"))
    fs.writeFileSync(
      __dirname + "/" + (lab ? "paired" : "dev") + ".json",
      JSON.stringify(records, null, 2) + "\n",
    );
})().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
