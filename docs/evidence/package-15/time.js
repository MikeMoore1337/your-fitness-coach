"use strict";
window.timeStudy = {
  title: "Осталось мало времени",
  screen: "finish",
  question: "Что из плана поместится в оставшиеся 15 минут?",
  base: "«Закончить раньше» показывает девять неотмеченных подходов. Время выбирают до старта.",
  test: "В меню упражнения откройте «Сколько успею?». Смените лимит и проверьте, остались ли записи на месте.",
  verdict: "Внедрять",
  result:
    "Только оценку для простого плана. За два действия видно время первых двух упражнений. Решение остаётся за вами.",
  cases: {
    personal: "Личная тренировка",
    coach: "План тренера",
    five: "Всего 5 минут",
    active: "Начат подход",
    rest: "Идёт отдых",
    pause: "Таймер на паузе",
    missing: "Не задан отдых",
    offline: "Без сети",
    pending: "Ждёт отправки",
    extra: "Ещё подход",
    edited: "Правка вручную",
    empty: "Всё выполнено",
    error: "План недоступен",
  },
  create(c) {
    const hasRest = ["rest", "pause"].includes(c);
    const completed = ["Приседания", "Тяга блока"].flatMap((ex) =>
      [1, 2, 3].map((set) => ({ ex, set, kg: 35, reps: 10, rir: 2 })),
    );
    const basePlan = [
      ["Жим сидя", 3, 120],
      ["Сгибание ног", 3, c === "missing" ? null : 90],
      ["Тяга к поясу", 3, 120],
    ];
    const workout = {
      completed,
      basePlan,
      selected: 3,
      coach: c === "coach",
      offline: c === "offline",
      queue: ["pending", "offline"].includes(c) ? ["тяга-3"] : [],
      work:
        c === "empty"
          ? []
          : basePlan.map(([title, count, rest], i) => ({
              title,
              count: count + Number(i === 0 && c === "extra"),
              rest,
            })),
      timer: {
        status: hasRest ? (c === "rest" ? "Идёт отдых" : "Отдых на паузе") : "Нет отсчёта",
        left: hasRest ? 90 : 0,
      },
      draft:
        c === "active"
          ? { kg: 45, reps: 10, rir: 2 }
          : c === "edited"
            ? { kg: 42.5, reps: 11, rir: 1 }
            : null,
    };
    if (c === "empty")
      for (const [ex, count] of basePlan)
        for (let i = 1; i <= count; i++) completed.push({ ex, set: i, kg: 30, reps: 10, rir: 2 });
    return {
      workout,
      draft: workout.draft
        ? `${String(workout.draft.kg).replace(".", ",")} × ${workout.draft.reps}`
        : null,
      limit: c === "five" ? 5 : 15,
      error: c === "error",
    };
  },
  render() {
    const w = s.workout,
      t = w.timer;
    return `${w.work.length ? exercise() : "<h2>Все подходы записаны</h2>"}
  <div class="stack tight rule"><div class="between"><b>${w.coach ? "План тренера" : "Личная тренировка"}</b><small>${w.completed.length} из ${w.completed.length + left()} подходов</small></div>
  ${s.draft ? note(`Черновик · ${s.draft} · Запас ${w.draft.rir}`) : ""}
  ${w.queue.length ? note((w.offline ? "Без сети. " : "") + "Один подход ждёт отправки.", "warn") : ""}
  ${t.left ? `<div class="between">${icon("timer")}<b class="fill">${t.status} · ${duration(t.left)}</b>${btn("tick", "Пройдёт 30 с", "ghost", t.status === "Идёт отдых" ? "" : "disabled")}</div>` : ""}
  ${w.work.length ? row("menu", "Действия тренировки", "Оценить время или закончить раньше") : btn("menu", "К итогам")}
  <details><summary>Проверить запись и план</summary><p>${w.completed
    .slice(0, 6)
    .filter((x) => x.set === 3)
    .map((x) => `${x.ex} · 3 × ${x.reps}, ${x.kg} кг, запас ${x.rir}`)
    .join(
      "<br>",
    )}</p><p>${w.work.map((x) => `${x.title} · ${x.count} подх.`).join("<br>") || "Все упражнения выполнены"}</p></details></div>`;
  },
  act(a) {
    const w = s.workout;
    if (a === "tick") {
      w.timer.left = Math.max(0, w.timer.left - 30);
      return view();
    }
    if (a === "notes") return show("Заметки", note("Заметок к сегодняшнему жиму пока нет."));
    if (a === "history")
      return show("Жим сидя", note("25 декабря · Последний рабочий подход 45 кг × 12"));
    if (a === "menu")
      return show(
        "Тренировка",
        `${row("estimate", "Сколько успею?", "По порядку в плане", "clock")}${row("early", w.work.length ? "Закончить раньше" : "Завершить тренировку", "", "finish-flag")}`,
      );
    if (a === "early")
      return show(
        w.work.length ? "Завершить неполную тренировку?" : "Завершить тренировку?",
        `${w.queue.length ? note("Сначала синхронизируйте результаты.", "warn") : `<p>Не отмечено подходов — ${left()}. В приложении здесь запрашивается подтверждение.</p>`}
    <small>В макете тренировка остаётся открытой.</small>${btn("close", "Отмена", "primary")}`,
      );
    if (a === "reload") s.error = false;
    if (a.startsWith("minutes-")) s.limit = Number(a.slice(8));
    if (s.error)
      return show(
        "Сколько успею?",
        note("План не загрузился. Время неизвестно.", "warn") + btn("reload", "Повторить"),
      );
    const t = w.timer,
      known = w.work.every((x) => Number.isFinite(x.rest));
    const parts = w.work.map((x) => ({ ...x, seconds: x.count * 45 + (x.count - 1) * x.rest + 60 }));
    let total = parts.reduce((sum, x) => sum + x.seconds, t.left),
      used = t.left,
      fit = 0;
    for (const item of parts) {
      if (used + item.seconds > s.limit * 60) break;
      used += item.seconds;
      fit++;
    }
    const possible = parts.slice(0, fit),
      later = parts.slice(fit);
    const choice = `<div class="stack tight"><h3>Сколько минут осталось?</h3><div class="seg">${[5, 10, 15, 20, 30].map((m) => pick("minutes-" + m, m, m === s.limit)).join("")}</div></div>`;
    const result = !parts.length
      ? ""
      : !known
        ? note("Время неизвестно. Для сгибания ног не указан отдых. Порядок сохранён.", "warn") +
          `<p>${w.work.map((x) => x.title).join(" · ")}</p>`
        : `<div aria-live="polite" class="stack tight">
    <small>До конца плана ≈ ${duration(total)} · Доступно ${s.limit} мин</small>
    ${
      fit
        ? `<strong class="value good">По плану ≈ ${duration(used)}</strong><dl>${possible.map((x) => pair(x.title, `${x.count} подх. · ${duration(x.seconds)}`)).join("")}</dl>`
        : note(
            "Первое упражнение целиком может не поместиться. Нужно около " +
              duration(parts[0].seconds + t.left) +
              ".",
            "warn",
          )
    }
     ${used === s.limit * 60 ? '<b class="warn">Без запаса времени. Можно не успеть.</b>' : ""}<p>${later.length ? "Может остаться — " + later.map((x) => x.title.toLowerCase()).join(", ") + "." : "По оценке помещается весь остаток плана. Время может измениться."}</p></div>`;
    show(
      "Сколько успею?",
      w.work.length
        ? `<small>Готово 2 из 5 · Приседания и тяга блока</small>${choice}
  ${w.coach ? note("План тренера. Порядок и обязательный отдых сохраняются.") : ""}
  ${w.queue.length ? `<small class="warn">${w.offline ? "Без сети. " : ""}Расчёт по локальной записи. Один подход ждёт отправки.</small>` : ""}
  ${s.draft ? `<small>Черновик ${s.draft} учтён как полный оставшийся подход.</small>` : ""}
  ${t.left ? `<b>${t.status} · ${duration(t.left)} учтено.${t.status === "Отдых на паузе" ? " Длина паузы неизвестна." : ""}</b>` : ""}
  ${result}<details><summary>Как посчитано</summary><p>По 45 секунд на рабочий подход и минуте на переход к каждому упражнению. Между подходами — весь отдых по плану. Показана сумма без округления. Очереди к тренажёрам и паузы могут увеличить время.</p></details>
  <small>Оценка не меняет план и не пропускает подходы.</small>${btn("close", "К тренировке", "primary")}${btn("early", "Закончить раньше", "ghost")}`
        : note("Все подходы выполнены. Оценивать оставшееся время не нужно.") +
            btn("close", "К тренировке"),
      a.startsWith("minutes-"),
    );
  },
};
function left() {
  return s.workout.work.reduce((sum, x) => sum + x.count, 0);
}
function duration(seconds) {
  return seconds % 60
    ? `${Math.floor(seconds / 60)} мин ${seconds % 60} с`
    : `${Math.floor(seconds / 60)} мин`;
}
