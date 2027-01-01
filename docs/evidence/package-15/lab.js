"use strict";
const pages = [equipment, window.timeStudy, window.meetingStudy, window.changeStudy];
const bar = document.querySelector("#bar"),
  lab = document.querySelector("#lab"),
  sheet = document.querySelector("#sheet");
let page, n, s, scenario, lastOpener;
const esc = (v) =>
  String(v)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const icon = (name, size = 19) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${glyphs[name]}</svg>`;
const btn = (action, body, cls = "", attrs = "") =>
  `<button type="button" class="${cls}" data-act="${action}" ${attrs}>${body}</button>`;
const row = (a, text, sub = "", ico = "chevron-right") =>
  btn(a, `<span>${text}${sub ? `<small>${sub}</small>` : ""}</span>${icon(ico)}`, "line");
const pair = (label, value) => `<div><dt>${label}</dt><dd>${value}</dd></div>`;
const pick = (a, body, active, cls = "") => btn(a, body, cls, `aria-pressed="${active}"`);
const note = (body, cl = "") => `<div role="status" class="notice ${cl}">${body}</div>`;
const options = (o, v) =>
  Object.entries(o)
    .map(([k, t]) => `<option value="${k}" ${v === k ? "selected" : ""}>${t}</option>`)
    .join("");
const field = (label, key, o, v) =>
  `<label>${label}<select data-field="${key}">${options(o, v)}</select></label>`;
const close = () => {
  sheet.close();
  sheet.innerHTML = "";
  lastOpener?.focus({ preventScroll: true });
};
function show(title, html, keep) {
  const focus = keep && document.activeElement?.dataset.act;
  if (!sheet.open) lastOpener = document.activeElement;
  sheet.innerHTML = `<div class="head sheetHead"><h2 tabindex="-1" id="sheetTitle">${title}</h2>${btn("close", icon("close"), "icon ghost", 'aria-label="Закрыть"')}</div><div class="stack">${html}</div>`;
  if (!sheet.open) sheet.showModal();
  const target = focus && sheet.querySelector(`[data-act="${focus}"]`);
  (target || sheet.querySelector("h2")).focus({ preventScroll: !!target });
  if (!keep) sheet.scrollTop = 0;
}
function header() {
  const dark = document.documentElement.dataset.theme === "dark";
  bar.innerHTML = `<a href="#home" class="brand"><img alt="" src="assets/yfc-mark-${dark ? "dark" : "light"}.svg">YOUR FITNESS<br>COACH</a><small>Пакет 15 · Учебные данные</small>
 ${page ? `<a href="#home" class="link ghost">${icon("arrow-left", 16)}К списку</a>` : ""}
 ${btn("theme", icon(dark ? "theme-sun" : "theme-moon"), "icon ghost", `aria-label="${dark ? "Светлая" : "Тёмная"} тема"`)}`;
}
function view(focus) {
  const box = document.querySelector("#view");
  const key = focus || document.activeElement?.dataset.act;
  box.innerHTML = page.render();
  const target = (key && box.querySelector(`[data-act="${key}"]`)) || box.querySelector("h2");
  if (target) {
    target.tabIndex = target.tagName === "H2" ? -1 : 0;
    target.focus({ preventScroll: true });
  }
}
function start(id) {
  if (sheet.open) close();
  scenario = id || Object.keys(page.cases)[0];
  s = page.create(scenario);
  lab.innerHTML = `<div class="grid"><aside class="stack"><h1>${page.title}</h1>
 <div class="row"><label class="fill">Сценарий<select id="case">${options(page.cases, scenario)}</select></label>
 ${btn("reset", `${icon("sync", 16)}Сброс`, "ghost")}</div>
 <details class="brief"><summary>Что проверяем · сравнение</summary>
 <p>${page.question}</p><p><b>Сейчас.</b> ${page.base}</p><p><b>В макете.</b> ${page.test}</p>
 <p><b>${page.verdict}.</b> ${page.result}</p>
 <div class="stack tight">${btn("baseline", "Открыть исходный экран", "ghost")}<a href="report.html#issue-194${n + 3}">Отчёт по #194${n + 3}</a></div>
 </details></aside><section class="stage stack"><div class="stack" id="view" aria-live="polite">${page.render()}</div><p>Учебный пример · Данные остаются в этой вкладке.</p></section></div>`;
}
function route() {
  if (sheet.open) close();
  n = Number(location.hash.slice(1));
  page = pages[n - 1];
  header();
  if (page) start();
  else
    lab.innerHTML = `<div class="home"><h1>Что поможет в зале<br>и в работе тренера?</h1><p>Пакет 15 · Четыре интерактивных примера. Выберите задачу и попробуйте разные условия. Все записи вымышлены.</p><div class="list">${pages.map((p, i) => (p ? `<a href="#${i + 1}"><b class="num">15.${i + 1}</b><div><span>${p.title}</span><small>${p.question}</small></div>${icon("chevron-right", 22)}</a>` : "")).join("")}</div>
 <div class="actions"><a href="report.html" class="link ghost">Сводный отчёт</a><a href="report.html#method" class="link ghost">Как сравнивали</a></div></div>`;
  window.scrollTo(0, 0);
}
function exercise(title = "Жим сидя") {
  return `<div class="stack exercise"><div class="head"><div class="row">${icon("exercise", 30)}<div><h2>${title}</h2><small>Упражнение 3 из 5 · Отдых 2 мин</small></div></div>${btn("menu", icon("more-horizontal", 24), "icon", 'aria-label="Меню упражнения"')}</div>
 <div class="slots" aria-hidden="true"><i></i><i></i><i></i></div>
 <div class="seg">${btn("tech", `${icon("info", 16)}Техника`)}${btn("history", `${icon("confidence-stale", 16)}История`)}${btn("notes", `${icon("edit", 16)}Заметки`)}</div>
 <div><div class="setline small dim"><span>№</span><span>Прошлая тренировка</span><span>Сегодня</span></div>
 ${[1, 2, 3].map((i) => `<div class="setline ${i === 1 ? "focused" : ""}"><b>${i}</b><span>${s.previous || "45 × 12"}</span><span class="${i === 1 ? "good" : ""}">${i === 1 && s.draft ? s.draft : "10–12 повторений"}</span></div>`).join("")}</div></div>`;
}
document.addEventListener("click", (e) => {
  const el = e.target.closest("button[data-act]");
  if (!el) return;
  const a = el.dataset.act;
  if (a === "theme") {
    const d = document.documentElement;
    d.dataset.theme = d.dataset.theme === "dark" ? "light" : "dark";
    header();
    bar.querySelector("button").focus();
    return;
  }
  if (a === "close") return close();
  if (a === "reset") {
    start(scenario);
    document.getElementById("case").focus();
    return;
  }
  if (a === "baseline")
    return show(
      "В приложении",
      `<p>${page.base}</p><figure><img alt="Исходный интерфейс на тестовых данных" src="screens/paired-${page.screen}-393.png"></figure><a href="screens/paired-${page.screen}-1440.png">Экран на ПК</a>`,
    );
  if (a === "tech")
    return show(
      "Техника",
      `<p>В приложении здесь остаётся показ техники. В исследовании проверяем только ${n === 1 ? "поиск результата" : "оценку времени"}.</p><a href="screens/paired-sets-393.png">Посмотреть исходный экран</a>`,
    );
  page.act(a);
});
document.addEventListener("change", (e) => {
  if (e.target.id === "case") {
    start(e.target.value);
    document.getElementById("case").focus();
  } else if (e.target.dataset.field) page.change(e.target.dataset.field, e.target.value);
});
sheet.addEventListener("cancel", (e) => {
  e.preventDefault();
  close();
});
window.addEventListener("hashchange", route);
route();
