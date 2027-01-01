"use strict";
const original = "2027-01-02T15:00:00Z";
const slotTimes = ["2027-01-03T16:00:00Z", "2027-01-04T17:00:00Z", "2027-01-05T13:00:00Z"];
const states = {
  booked: "Запланирована",
  confirmed: "Клиент подтвердил",
  requested: "Клиент просит перенос",
  offered: "Время на согласовании",
  declined: "Оба варианта отклонены",
  expired: "Срок предложения истёк",
  cancelled: "Встреча отменена",
  moved: "Перенос подтверждён",
};
function appointmentTime(iso, coach = s.coach) {
  const east = !coach && scenario === "zones";
  const date = new Intl.DateTimeFormat("ru-RU", {
    timeZone: east ? "Asia/Vladivostok" : "Europe/Moscow",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
  return `${date} · ${east ? "Владивосток, UTC+10" : "Москва, UTC+3"}`;
}
function offer() {
  s.proposal = {
    id: ++s.seq,
    version: s.booking.version,
    order: s.seq === 1 ? [0, 1] : [1, 2],
    expires: s.now + 60,
  };
  s.phase = "offered";
  s.choice = null;
  s.error = "";
}
function expire() {
  if (s.phase === "offered" && s.now >= s.proposal.expires) {
    s.phase = "expired";
    s.choice = null;
  }
}
function selectSlot(index) {
  if (s.phase !== "offered" || s.busy.includes(index)) return;
  s.choice = { index, id: s.proposal.id, version: s.proposal.version };
  s.error = "";
}
function confirmSlot(choice) {
  if (!choice || s.revoked || s.missing || s.coach) return;
  if (s.applied === choice.id) {
    s.error = "Перенос уже подтверждён. Повтор ничего не изменил.";
    return;
  }
  expire();
  if (s.phase !== "offered") return;
  if (s.offline) {
    s.error = "Нет сети. Время не изменилось.";
    return;
  }
  if (
    s.proposal.id !== choice.id ||
    s.booking.version !== choice.version ||
    !s.proposal.order.includes(choice.index)
  ) {
    s.choice = null;
    s.error = "Предложение устарело. Выберите время заново.";
    return;
  }
  if (s.busy.includes(choice.index)) {
    s.choice = null;
    s.error = "Это время уже занято. Выберите другое окно.";
    return;
  }
  s.booking.start = slotTimes[choice.index];
  s.booking.version++;
  s.phase = "moved";
  s.applied = choice.id;
  s.last = choice;
  s.choice = null;
  s.error = "";
}
window.meetingStudy = {
  title: "Подтверждение и перенос встречи",
  screen: "profile",
  question: "Можно ли договориться о новом времени без переписки?",
  base: "Клиент видит дату и статус. Тренер может сохранить перенос после согласования вне формы.",
  test: "Попросите перенос, переключитесь на тренера и предложите два окна. Вернитесь к клиенту для выбора.",
  verdict: "Отложить",
  result:
    "Пример обходится без внешних реплик. Спрос неизвестен, а контроль доступности потребуется даже при повторном ответе.",
  cases: {
    normal: "Перенос встречи",
    yes: "Подтверждение",
    decline: "Оба не подходят",
    cancel: "Отмена встречи",
    expiry: "Истёк срок",
    changed: "Смена расписания",
    busy: "Время занято",
    race: "Окно заняли",
    parallel: "Две правки сразу",
    double: "Повтор ответа",
    repeat: "Повтор запроса",
    stale: "Старая версия",
    zones: "Другой часовой пояс",
    revoked: "Отзыв доступа",
    missing: "Нет встречи",
    offline: "Сбой сети",
    loading: "Загрузка",
  },
  create(c) {
    const init = {
      booking: { id: 42, start: original, version: 1 },
      balance: 8,
      count: 1,
      charges: 0,
      phase: "booked",
      now: Date.parse("2027-01-01T10:00:00Z") / 60000,
      coach: false,
      seq: 0,
      busy: [],
      choice: null,
      missing: c === "missing",
      loading: c === "loading",
      offline: c === "offline",
    };
    if (!["normal", "yes", "repeat", "missing", "loading"].includes(c)) {
      init.phase = "offered";
      init.seq = 1;
      init.proposal = { id: 1, version: 1, order: [0, 1], expires: init.now + 60 };
      if (c === "busy") init.busy = [0];
      if (c === "cancel" || c === "changed") init.coach = true;
    }
    return init;
  },
  render() {
    const { coach, phase, proposal, booking, choice } = s,
      pending = phase === "offered",
      final = phase === "moved",
      cancelled = phase === "cancelled";
    const roles = `<div class="seg" role="group" aria-label="Роль">${pick("client", "Клиент", !coach)}${pick("coach", "Тренер", coach)}</div>`;
    if (s.revoked || s.missing || s.loading)
      return `${roles}<div class="stack panel"><h2>${s.loading ? "Загружаем встречу…" : s.revoked ? "Доступ отозван" : "Встреча недоступна"}</h2>${s.loading ? btn("load", "Завершить загрузку") : "<p>Проверьте связь с тренером или выберите другой сценарий.</p>"}</div>`;
    const who = coach ? "Иван Орлов" : "Ольга Соколова";
    const now = appointmentTime(s.now * 60000);
    const title = cancelled ? "Отменённая встреча" : final ? "Новое время" : "Встреча по плану";
    const when = appointmentTime(booking.start).split(" · ");
    let controls = "";
    if (!cancelled && !final) {
      if (coach) {
        if (phase === "requested" || phase === "expired" || phase === "declined") {
          controls = `<h3>Предложить два свободных окна</h3>${(s.seq ? [1, 2] : [0, 1]).map((i) => `<div>${appointmentTime(slotTimes[i])}</div>`).join("")}<small>Выбрать можно в течение часа. Время не резервируется.</small>${btn("offer", "Предложить два окна", "primary")}`;
        } else if (!pending)
          controls = "<p>Текущее время сохранено. Ответ клиента отобразится здесь.</p>";
      } else if (phase === "requested")
        controls = `<p>Ждём варианты от тренера. Встреча по-прежнему в календаре.</p>${scenario === "repeat" ? btn("request", "Повторить запрос", "ghost") : ""}${btn("withdraw", "Отозвать запрос", "ghost")}`;
      else if (!pending)
        controls = `<div class="actions">${phase === "confirmed" ? "" : btn("yes", "Подтверждаю", "primary")}${btn("request", "Нужен перенос", "ghost")}</div>`;
      if (pending) {
        controls = `<div class="stack tight rule"><h3>${coach ? "Предложенные окна" : "Выберите время"}</h3>
      <small>Ответ до ${appointmentTime(proposal.expires * 60000)}</small>
      ${proposal.order
        .map((i) => {
          const busy = s.busy.includes(i),
            local = appointmentTime(slotTimes[i]),
            other =
              scenario === "zones"
                ? `<small>У ${coach ? "клиента" : "тренера"} · ${appointmentTime(slotTimes[i], !coach)}</small>`
                : "";
          const body = `<span>${local.split(" · ")[0]}${other}<small>${busy ? "Занято" : choice?.index === i && !coach ? "Выбрано" : "Свободно"}</small></span>${busy ? "" : icon(!coach && choice?.index === i ? "check" : "clock")}`;
          return coach
            ? `<div class="line">${body}</div>`
            : btn(
                "slot-" + i,
                body,
                "slot",
                `aria-pressed="${choice?.index === i}" ${busy ? "disabled" : ""}`,
              );
        })
        .join("")}
      <small>Доступность проверим ещё раз. До подтверждения действует прежнее время.</small></div>`;
        if (!coach)
          controls += `${choice ? btn("confirm", "Подтвердить перенос", "primary") : ""}${btn("decline", "Оба не подходят", "ghost")}`;
        else if (scenario === "changed") controls += btn("busy", "Занять первое окно", "ghost");
      }
      if (coach) controls += btn("cancel", "Отменить встречу", "bare warn");
    }
    if (final && scenario === "double" && !coach)
      controls = btn("confirm", "Повторить подтверждение", "ghost");
    const sim = pending
      ? `<details ${["expiry", "stale", "revoked"].includes(scenario) ? "open" : ""}><summary>Условия проверки</summary>
   <div class="stack tight"><small>Сейчас ${now}</small><div class="actions">${btn("clock", "Пройдёт час", "ghost")}${btn("revoke", "Отозвать доступ", "ghost")}${btn("new", "Обновить окна", "ghost")}</div></div></details>`
      : "";
    return `${roles}<div class="panel stack"><div class="between"><div><small>${coach ? "Клиент" : "Тренер"}</small><h2>${who}</h2></div><b>60 мин</b></div>
    <div class="stack tight"><small>${title}</small><b class="value">${when[0]}</b><span class="dim small">${when[1]}</span>
    ${final ? `<small>Раньше · ${appointmentTime(original)}</small>` : ""}
    <strong class="${cancelled ? "warn" : "good"}" role="status">${states[phase]}</strong></div>
    ${s.error ? note(esc(s.error), "warn") : ""}${s.error && s.offline ? btn("online", "Восстановить связь", "ghost") : ""}
    ${controls}</div>${sim}<small>Одна встреча · Списаний нет. Сообщения не отправляются.</small>`;
  },
  act(a) {
    const old = s.phase;
    s.error = "";
    if (a === "client" || a === "coach") {
      s.coach = a === "coach";
    } else if (a === "load") s.loading = false;
    else if (a === "revoke") {
      s.revoked = true;
      s.choice = null;
      s.proposal = null;
    } else if (a === "yes" && !s.coach) s.phase = "confirmed";
    else if (a === "request" && !s.coach) {
      if (old === "requested") s.error = "Запрос уже есть. Дождитесь ответа.";
      s.phase = "requested";
    } else if (a === "withdraw" && !s.coach) s.phase = "booked";
    else if (a === "offer" && s.coach) offer();
    else if (a === "clock") {
      s.now += 60;
      expire();
    } else if (a === "new") {
      offer();
      s.error = "Предыдущие окна заменены.";
    } else if (a === "busy" && s.coach) {
      s.busy = [0];
      s.choice = null;
      s.error = "Первое окно занято.";
    } else if (a === "cancel" && s.coach)
      return show(
        "Отменить встречу?",
        `<p>Встреча и предложение перестанут действовать. Пакет не изменится.</p>${btn("cancelYes", "Да, отменить", "ghost warn")}${btn("close", "Назад", "primary")}`,
      );
    else if (a === "cancelYes") {
      close();
      s.phase = "cancelled";
      s.choice = null;
    } else if (a === "decline") {
      s.phase = "declined";
      s.choice = null;
    } else if (a === "online") s.offline = false;
    else if (a.startsWith("slot-")) selectSlot(Number(a.slice(5)));
    else if (a === "confirm") {
      const selected = s.choice || s.last;
      if (scenario === "parallel" && !s.event) {
        s.event = true;
        s.booking.start = slotTimes[1];
        s.booking.version++;
        s.phase = "moved";
        s.choice = null;
        s.error = "Тренер уже изменил встречу. Ваш выбор не применён.";
      }
      if (scenario === "race" && !s.event) {
        s.event = true;
        s.busy = [selected.index];
      }
      if (scenario === "stale" && !s.event) {
        s.event = true;
        offer();
      }
      confirmSlot(selected);
    }
    view();
  },
};
