"use strict";
const equipment = {
  title: "Тренажёры и история",
  screen: "history",
  question: "Как найти прошлый вес именно на тренажёре у окна?",
  base: "На экране подходов видны 45 кг × 12 у входа. Памятка описывает обе настройки. В истории нет фильтра по месту.",
  test: "Откройте «История» и выберите «У окна». Проверьте дату и вернитесь ко всем записям.",
  result:
    "Два действия дают 60 кг × 10 за 18 декабря. Сначала стоит проверить, готовы ли клиенты отмечать тренажёр при записи.",
  verdict: "Изменить",
  cases: {
    return: "Возврат к окну",
    same: "Одинаковый вес",
    scale: "Разные шкалы",
    legacy: "Только старые записи",
    unknown: "Без отметки",
    plain: "Без памятки",
    long: "Длинные названия",
    first: "Новый тренажёр",
    empty: "Без тренажёров",
    error: "История недоступна",
  },
  create(c) {
    const machines =
      c === "empty"
        ? {}
        : {
            a: c === "long" ? "У окна в дальнем конце большого зала на втором этаже" : "У окна",
            b: c === "long" ? "У входа в основной зал рядом с зоной свободных весов" : "У входа",
          };
    const records = [
      ["b", "25 декабря", c === "same" ? "60 кг × 12" : c === "scale" ? "Деление 9 × 12" : "45 кг × 12"],
      ["a", "18 декабря", "60 кг × 10"],
      ["u", "11 декабря", "60 кг × 10"],
      ["u", "4 декабря", "60 кг × 10"],
      ["u", "27 ноября", "60 кг × 10"],
    ];
    if (c === "unknown") records[0][0] = "u";
    if (["legacy", "empty"].includes(c)) records.forEach((r) => (r[0] = "u"));
    if (c === "first") machines.c = "У зеркала";
    return {
      machines,
      records,
      previous: c === "scale" ? "Шкала · 9 × 12" : c === "same" ? "60 × 12" : "45 × 12",
      fault: c === "error",
      memory: !["plain", "empty"].includes(c),
      filter: "all",
    };
  },
  render() {
    return `${exercise()}${note("<strong>Жим сидя · 3 подхода</strong><p>Для сравнения откройте историю. Вес в плане и подстановка останутся прежними.</p>")}
  ${row("memory", "Личная памятка", s.memory ? "Настройки для жима сидя" : "Памятки пока нет", "edit")}`;
  },
  act(a) {
    if (a === "menu")
      return show("Жим сидя", row("history", "История") + row("memory", "Личная памятка"));
    if (a === "memory")
      return show(
        "Личная памятка",
        s.memory
          ? `<p>У окна — сиденье 4, ручки внутрь.<br>У входа — сиденье 7, ручки прямо.</p><small>Видно только вам</small>`
          : note("Для этого упражнения памятки пока нет."),
      );
    if (a === "notes")
      return show(
        "Заметка к выполнению",
        note("25 декабря · У входа, сиденье 7") +
          `<small>Текст заметки не задаёт метку тренажёра.</small>`,
      );
    if (a === "history") s.filter = "all";
    if (a === "retry") s.fault = false;
    if (a.startsWith("machine-")) s.filter = a.slice(8);
    if (s.fault)
      return show(
        "История",
        note("Не удалось загрузить результаты. Попробуйте ещё раз.", "warn") + btn("retry", "Повторить"),
      );
    const f = s.filter,
      names = { ...s.machines, u: "Без отметки" },
      selected = names[f],
      records = s.records.filter(([k]) => f === "all" || k === f);
    const controls = Object.keys(s.machines).length
      ? `<div class="stack tight"><h3>Тренажёр</h3><div class="pills">${Object.entries({
          all: "Все тренажёры",
          ...names,
        })
          .map(([k, t]) => pick("machine-" + k, t, k === f))
          .join("")}</div></div>`
      : note("Тренажёры не настроены. Показаны все результаты.");
    const memory = !s.memory
      ? "Личной памятки нет."
      : f === "a"
        ? "Сиденье 4 · Ручки внутрь"
        : f === "b"
          ? "Сиденье 7 · Ручки прямо"
          : "Для этого тренажёра настройки не записаны.";
    const last = records[0];
    show(
      "История · Жим сидя",
      controls +
        (selected && f !== "u"
          ? `<div class="notice stack tight"><small>Личная памятка · ${selected}</small><strong>${memory}</strong></div>`
          : "") +
        (last
          ? `<div class="stack tight"><small>${f === "all" ? "Последний подход по упражнению" : "Последний подход"} · ${last[1]}</small><b class="value good">${last[2]}</b>${f === "all" ? `<span>${names[last[0]]}</span>` : ""}</div>`
          : note("На этом тренажёре пока нет результатов.")) +
        (records.length > 1
          ? `<div><h3>Раньше</h3><dl>${records
              .slice(1)
              .map(([k, date, result]) => pair(`${date}<br>${names[k]}`, result))
              .join("")}</dl></div>`
          : "") +
        `<small>${f === "u" ? "У этих записей нет метки. Они не отнесены к тренажёрам." : "Одинаковые числа на разных шкалах могут означать разную нагрузку."} Фильтр действует только в истории.</small>` +
        btn("close", "К подходам", "primary"),
      a.startsWith("machine-"),
    );
  },
};
