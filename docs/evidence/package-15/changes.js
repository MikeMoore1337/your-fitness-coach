"use strict";
const changeCases = {
  normal: "Одна правка",
  one: "Одно занятие",
  none: "Нет занятий",
  rir: "Без запаса (RIR)",
  machines: "Другой тренажёр",
  movement: "Другое движение",
  two: "Две правки",
  freq: "Другая частота",
  context: "Иные условия",
  partial: "Занятие прервано",
  historic: "Старая версия",
  revoked: "Отзыв доступа",
  warmup: "Только разминка",
  range: "Вне диапазона",
  identity: "Неясное место",
  missing: "Нет снимка",
  unknown: "Нет причины",
};
const reasons = {
  load: "Слишком высокая нагрузка",
  comfort: "Неудобно выполнять",
  equipment: "Нет оборудования",
  goal: "Изменение цели",
  other: "Другая причина",
};
const versionNames = { current: "Версия 2 · 17 декабря", archive: "Версия 1 · 26 ноября" };
function sessions(c) {
  const dates = ["27 ноября", "4 декабря", "11 декабря", "18 декабря", "25 декабря"];
  const items = dates.map((date, i) => ({
    date,
    iso: ["2026-11-27", "2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25"][i],
    v: i < 3 ? 1 : 2,
    exercise: 2,
    slot: 2,
    motion: "Тяга блока",
    machine: "Блок 1",
    week: 1,
    complete: true,
    place: "Зал",
    range: i < 3 ? [8, 10] : [10, 12],
    sets: Array.from({ length: 3 }, () => ({
      reps: [8, 9, 10, 10, 11][i],
      kg: 35,
      rir: 2,
      kind: "working",
      done: true,
    })),
  }));
  const last = items[4];
  if (c === "one") items.pop();
  if (c === "none") items.splice(3);
  if (c === "rir") last.sets[1].rir = null;
  if (c === "machines") last.machine = "Блок 2";
  if (c === "identity") last.slot = null;
  if (c === "movement")
    for (const x of items.slice(3)) {
      x.exercise = 12;
      x.motion = "Тяга гантели";
    }
  if (c === "freq") last.week = 2;
  if (c === "context") last.place = "Дом";
  if (c === "partial") {
    last.complete = false;
    last.sets[2].done = false;
  }
  if (c === "warmup") last.sets.forEach((x) => (x.kind = "warmup"));
  if (c === "range") last.sets[0].reps = 6;
  if (c === "missing") items.splice(0, 3);
  return items;
}
function compare() {
  const earlier = s.data.filter((x) => x.v === 1),
    after = s.data.filter((x) => x.v === 2 && x.iso <= s.date);
  const issues = [];
  if (!earlier.length) issues.push("Исходный снимок отсутствует.");
  if (after.length < 2) issues.push("Нужно хотя бы два завершённых занятия после правки.");
  if (s.second) issues.push("Одновременно изменили отдых. Вклад одной правки неясен.");
  if (!s.reason) issues.push("В этой версии причину не записали.");
  const first = earlier[0];
  for (const x of earlier.concat(after)) {
    const rows = x.sets.filter((r) => r.kind === "working" && r.done);
    if (!x.complete) issues.push("Одно занятие не завершено.");
    if (rows.length !== 3) issues.push("Нужны три рабочих подхода. Разминка не учитывается.");
    if (first) {
      if (x.exercise !== first.exercise || x.motion !== first.motion)
        issues.push("Разные движения. Сравнение нагрузки невозможно.");
      if (!x.slot || x.slot !== first.slot) issues.push("Не подтверждено место упражнения в плане.");
      if (!x.machine || x.machine !== first.machine)
        issues.push("Тренажёры различаются или неизвестны.");
      if (x.week !== first.week) issues.push("Частота изменилась с одного до двух раз в неделю.");
      if (x.place !== first.place) issues.push("Вместо зала занятие прошло дома.");
    }
    if (rows.some((r) => r.rir !== 2)) issues.push("Нет одинаково записанного запаса повторов.");
    if (rows.some((r) => r.reps < x.range[0] || r.reps > x.range[1]))
      issues.push("Повторы выходят за границы своего плана.");
  }
  return { earlier, after, issues: [...new Set(issues)] };
}
function facts(rows) {
  if (!rows.length) return "<p>Занятий нет</p>";
  return `<dl>${rows
    .map((x) => {
      const work = x.sets.filter((r) => r.done && r.kind === "working");
      return pair(
        `${x.date} · ${x.motion}<br>${x.machine} · ${x.place}`,
        !x.complete
          ? "Не завершено"
          : work.length
            ? `${work.length} × ${work.map((r) => r.reps).every((r) => r === work[0].reps) ? work[0].reps : work.map((r) => r.reps).join("/")} · ${work[0].kg} кг<br>Запас ${work.map((r) => r.rir ?? "—").join("/")}`
            : "Только разминка",
      );
    })
    .join("")}</dl>`;
}
function compareColumn(label, rows, ok) {
  const count = rows.reduce(
    (n, x) => n + x.sets.filter((r) => x.complete && r.done && r.kind === "working").length,
    0,
  );
  const total = rows
    .flatMap((x) => x.sets)
    .filter((r) => r.done && r.kind === "working")
    .reduce((n, r) => n + r.reps, 0);
  return `<div class="stack tight"><b>${label}</b><small>Завершено — ${rows.filter((x) => x.complete).length} из ${rows.length}<br>Рабочих подходов — ${count}</small>${ok ? `<strong class="value">${(total / rows.length).toLocaleString("ru-RU")}</strong><small>повторов за занятие</small>` : ""}</div>`;
}
window.changeStudy = {
  title: "Проверка изменений программы",
  screen: "client",
  question: "Можно ли оставить правку после двух занятий?",
  base: "У версии уже есть причина и снимок. В карточке тренера рядом видны даты занятий, но нет проверки сопоставимости.",
  test: "Выберите версию и причину. Перейдите к дате проверки, сопоставьте условия и запишите решение.",
  result: "Лучше открыть первичные факты из версии. Новая форма для повторного ввода причины не нужна.",
  verdict: "Изменить",
  cases: changeCases,
  create(c) {
    return {
      rev: c === "historic" ? "archive" : "current",
      data: sessions(c),
      second: c === "two",
      reason: c === "unknown" ? "" : "load",
      context: "",
      date: "2026-12-26",
      review: false,
      decision: "",
      revoked: false,
    };
  },
  render() {
    if (s.revoked)
      return "<h2>Доступ отозван</h2><p>Карточка клиента закрыта. Вернуть учебные данные можно сбросом.</p>";
    const changed =
      scenario === "movement" ? "Тяга блока → Тяга гантели" : "Тяга блока · 8–10 → 10–12 повторений";
    const client = `<small>Клиент · Иван Орлов · Силовая тренировка</small>`;
    if (!s.review) {
      return `<div class="stack panel">${client}<h2>История изменений</h2>
   ${field("Версия плана", "rev", versionNames, s.rev)}
   ${
     s.rev === "archive"
       ? note(
           "<b>Исходное назначение</b><p>26 ноября · Версия 1. Причина — начало программы. Предыдущей версии нет.</p>",
         ) + btn("latest", "К правке 17 декабря", "primary")
       : `<div class="stack tight rule"><h3>${changed}</h3><small>Версия 1 → 2 · 17 декабря 2026 г.${s.second ? " · Отдых 120 → 90 с" : ""}</small></div>
    ${field("Причина правки", "reason", { "": "Причина не указана", ...reasons }, s.reason)}
    <label>Для себя · необязательно<textarea id="comment" rows="2" maxlength="120" placeholder="Что проверить на следующем занятии?">${esc(s.context)}</textarea></label>
    <label>Дата проверки<input type="date" placeholder="ГГГГ-ММ-ДД" id="date" lang="ru" min="2026-12-18" max="2027-01-01" value="${esc(s.date)}"></label>
    <p role="alert" id="dateError" class="warn"></p>
    ${btn("review", "Перейти к проверке", "primary")}`
   }
   </div><small>Выбор в примере не редактирует программу.</small>`;
    }
    const { earlier, after, issues } = compare(),
      ok = !issues.length;
    const dt = new Intl.DateTimeFormat("ru-RU", {
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(new Date(s.date + "T12:00Z"));
    return `<div class="stack panel">${client}<div class="between"><h2>Проверка · ${dt}</h2>${btn("back", icon("edit"), "ghost icon", 'aria-label="К правке"')}</div>
  <div class="stack tight"><small>17 декабря · Версия 1 → 2</small><h3>${changed}</h3><p>${reasons[s.reason] || "Причина не указана"}${s.context ? " · " + esc(s.context) : ""}</p></div>
  ${scenario === "revoked" ? btn("revoke", "Отозвать доступ", "ghost") : ""}
  <div class="comparison rule">${compareColumn("До · версия 1", earlier, ok)}${compareColumn("После · версия 2", after, ok)}</div>
  ${
    ok
      ? note(
          "<b>Сопоставимы по условиям</b><p>Блок 1 · 35 кг · запас 2. Зал, раз в неделю. Сменился план повторов. По двум занятиям нельзя установить причину результата.</p>",
        )
      : note("<strong>Мало данных</strong>" + issues.map((i) => `<p>${i}</p>`).join(""), "warn")
  }
  <details><summary>Посмотреть занятия и подходы</summary>${facts(earlier)}${facts(after)}
  <p>Проверяем место в плане, движение, тренажёр, частоту и условия. В каждом завершённом занятии нужны три рабочих подхода в своём диапазоне с запасом 2. Разминка исключена.</p></details>
  <div class="stack tight"><h3>Решение тренера</h3>${
    s.decision
      ? `${note(`Ваш выбор — ${s.decision}. Программа не менялась.`)}${btn("undo", "Сменить решение", "ghost")}`
      : `<div class="actions">${ok ? btn("keep", "Оставить", "ghost") + btn("revise", "Пересмотреть", "ghost") : ""}${btn("low", "Мало данных", "ghost")}</div>`
  }</div></div>`;
  },
  change(key, v) {
    if (key === "rev") {
      s.rev = v;
      view();
      document.querySelector("[data-field=rev]").focus();
    }
    if (key === "reason") s.reason = v;
  },
  act(a) {
    if (a === "latest") s.rev = "current";
    if (a === "review") {
      const date = document.querySelector("#date");
      const parsed = Date.parse(date.value + "T12:00:00Z");
      if (
        !date.validity.valid ||
        !Number.isFinite(parsed) ||
        new Date(parsed).toISOString().slice(0, 10) !== date.value ||
        date.value < date.min ||
        date.value > date.max
      ) {
        document.querySelector("#dateError").textContent = "Выберите дату с 18 декабря по 1 января.";
        date.focus();
        return;
      }
      s.context = document.querySelector("#comment").value.trim();
      s.date = date.value;
      s.review = true;
      s.decision = "";
    }
    if (a === "revoke") {
      s = { revoked: true };
    }
    if (a === "back") s.review = false;
    if (["keep", "revise", "low", "undo"].includes(a))
      s.decision = { keep: "Оставить", revise: "Пересмотреть", low: "Мало данных", undo: "" }[a];
    view();
    if (["review", "back", "revoke"].includes(a))
      document.querySelector("#view").scrollIntoView({ block: "start" });
  },
};
