# Анкеты недели · v1

Refs #1998 · Related to #1996 · Только макет. [Скачать index.html](index.html) через Download raw file и открыть локально. Шрифты внутри, сеть не нужна. Данные вымышлены, действия не отправляют сообщения. При перезагрузке остаётся маршрут, тестовые записи сбрасываются.

**Попробуйте** найти Мирного, выбрать неделю и сверить номер. Сохраните заметку, добавьте к ответу задание со сроком, проверьте адресата и выберите следующую анкету. Через «Сценарии» доступны крайние состояния и размер списка. Смена сценария сбрасывает примеры.

## Что согласовать

1. До 960 CSS-пикселей включительно список и анкета сменяют друг друга. На ПК слева шесть строк со страницами, справа одна проверка. Без выбранного ID открывается список, автоматического выбора нет.
2. Сначала комментарий и факты, затем прошлое задание, ответ и закрытая личная заметка. Завершение без ответа требует подтверждения. Проверенные отчёты нельзя отправлять повторно.
3. После завершения остаётся результат. Тренер сам выбирает «Далее» с именем, номером и неделей либо возвращается в список. Для конца выдачи предлагается ближайшая оставшаяся запись. При уходе с изменениями требуется подтверждение.

## Сравнение

[Телефон до](../1997/screens/chromium-393-light-3-2-1.png) · [v1](screens/chromium-393-light-preview.png) · [ПК до](../1997/screens/chromium-1440-dark-3-2-1.png) · [v1](screens/chromium-1440-dark-preview.png). Это разные синтетические примеры. [Замеры #1997](../1997/summary.md) и [контроли](../1997/findings.md) неизменны.

На Windows DEV 18080, HEAD 9a50752d, Chromium 1440×1000, роль «Тренер», повторено без сохранения данных. Из 32 событий 22 анкеты. Первая ссылка очереди оказалась 22-й из 22 в «Итоги» → «Посмотреть отчёты». В реестре видны 14 полей заметок. В макете строки не содержат полей, выбранная неделя открывает один редактор по запросу. Завершённое занятие 1 из 1 показано отдельно от 2 выполненных подходов из 21.

**FAIL на исходном DEV.** «Анкеты» → стр. 2 → «Проверить» → вкладка «Сегодня» дала все события, стр. 1 и фокус на вкладке. Back вернул точную анкету, Forward вернул общий фильтр. Прямая ссылка выдержала reload. «Все анкеты» появляется только при неполной ленте. В отдельной браузерной пробе сократили ответ ленты до шести событий без изменения total. Первая ссылка после фильтра изменилась, на стр. 3 возврат через «Сегодня» снова сбросил фильтр. При переходе в программу внутри карточки и Back в отдельной пробе восстановились стр. 2 и «Проверить». Это наблюдения конкретных путей.

[База](../1997/matrix.md) — 520/520 основных попыток, два сбоя возврата из 16 контролей. Светлый Chromium, сценарий 2 — 1316 / 1222,5 мс, 6 активаций, 2 перехода, 2 раскрытия, один поиск, повторных поисков 0, прокрутка 1406 / 544 px. Высота 16,36 окна относится к основному мобильному DEV, 12,76 / 8,55 к синтетике. Ускорение и время тренера не измерены. Сравнение после внедрения проводить по [протоколу](../1997/comparison-protocol.md).

## Карта сохранения функций

| Сейчас | Предлагаемый путь | Проверка после реализации |
|---|---|---|
| CoachToday → CoachInbox, /coach?tab=today, в том числе частичная лента и «Все анкеты» | «Проверить» → /coach?client_id=…&focus=weekly_check_in&check_in_id=… | Одинаковые ID при разном порядке, фильтр, страница, прокрутка и фокус после возврата через вкладку, Back и Forward |
| Сводка «Итоги» → диалог, CoachToolsHub → «Проверка итогов», старая /coach?tab=tools&tool=reviews | Один список ожидающих без автоподстановки | Отдельно число клиентов и анкет, события других источников продолжают грузиться независимо |
| CoachPage → Клиенты → карточка → Проверить, Отчёт, точная ссылка coachDestination | Сразу выбранная неделя в CoachReviewWorkspace, обратно в исходную карточку | Проверить совпадение клиента и анкеты, тёзок, reload, смену ширины, отзыв связи, устаревшие ответы |
| CoachCheckInReviews → «Проверенные итоги» → ссылка профиля с ID недели | «Проверены» → та же анкета | Только чтение ответа, предыдущие решения доступны, повторная отправка запрещена |
| Факты review-workspace и прошлое поручение | Факты выбранного снимка → запись тренировки или программа → назад | Архив, подходы, разрешения питания, пропуски, самооценка, отметка клиента отдельно от записи и проверки тренером |
| WeeklyReviewActions, локальный черновик, отдельная заметка note_only | Та же форма #1940, заметка отдельно, ответ → задание и срок → подтверждение | Заметка не завершает проверку, не попадает в ответ. Проверить expected_reviewed_at, двойной клик, повтор, задание с целью, прочтение версии и точный переход клиента |
| После проверки обновляются кэши списка, клиента и ленты | Сохранить результат и дать явный выбор следующей недели | Исчезновение последней строки и страницы, счётчик меняется один раз, никаких действий за следующего клиента |

В CoachCheckInReviews черновики лежат в состоянии React по ключу записи, в рабочей области идентичность зависит от связи, клиента и недели. Для реализации сохранить границы сессии и версии, очищать данные при отзыве доступа. В макете текст живёт только в памяти вкладки, параметры списка и ID в history.state. Нет личного текста в URL, аналитике или localStorage. Прямой вход без контекста возвращает к списку. Внешние разделы показаны как краткие примеры, оболочка приложения и экранная клавиатура не эмулируются.

**Контракт.** GET /api/v1/coach/check-ins/review принимает status, limit (до 100) и offset, сортирует по created_at и id по убыванию. Реестр сейчас берёт первые 50. Для глобального поиска без загрузки полных записей предложены необязательные фильтры клиента и недели и компактная проекция того же запроса с total после фильтрации и проверки прав. Детали только по выбранному ID через clients/{client_id}/review-workspace?check_in_id=… . Сохранение через существующий check-ins/{check_in_id}/review. Изменений API нет.

Основания — [пакет 13](https://github.com/MikeMoore1337/your-fitness-coach/pull/2012), [14](https://github.com/MikeMoore1337/your-fitness-coach/pull/2013) и код dev (каталоги package-13 и package-14 отсутствуют), [исследования 15](../../package-15/README.md), [события 16](../../package-16/README.md). Гипотезы, метрики, авторизация, демо, другие фильтры и #1999–2010 не меняются.

## Проверки макета

**PASS** — [verify.cjs](verify.cjs), Chromium 158.0.8127.18 и WebKit 27.2, обе темы, 393×852 с touch, 820×960, 1440×1000, 1920×1080, 16/16. Из каталога комплекта запустить node verify.cjs и node audit.cjs с доступным playwright-core и установленными браузерами. Первый сценарий перезаписывает PNG, запускать в копии. Проверены 0, 1, 22, 49, 50, 51, 60, 100, 120 ожидающих, все ID по порядку, последняя страница, поиск тёзок и неделя, заметка, задание, изменение ответа, предпросмотр, подтверждение, история, отмена, переходы, Back/Forward, reload и горизонтальная ширина выбранной анкеты при корневом шрифте 200%.

Отдельный [аудит](audit.cjs) прошёл в обоих движках. Фокус Tab, Enter, смена 1440 → 820 → 393 → 320 → 1440, отказ от потери черновика и переход к тёзке с чистым полем. При разборе убрали повтор адресата в предпросмотре, уточнили формат срока, исправили конфликт обработчика задания с формой и чрезмерную запись истории при быстрой пагинации WebKit. Разбор выполнен в одной сессии без второго рецензента.

**NOT_RUN** — продуктовая реализация, PostgreSQL, реальные разрешения и уведомления, конкурентная отправка, производительность API, физические устройства, Telegram, фактический AFTER и приёмка. **BLOCKED** — разработка до принятия макета.

## Все 80 снимков

Chromium

| Состояние | 393 светлая | 393 тёмная | 1440 светлая | 1440 тёмная |
|---|---|---|---|---|
| Список | [PNG](screens/chromium-393-light-list.png) | [PNG](screens/chromium-393-dark-list.png) | [PNG](screens/chromium-1440-light-list.png) | [PNG](screens/chromium-1440-dark-list.png) |
| Выбор | [PNG](screens/chromium-393-light-selected.png) | [PNG](screens/chromium-393-dark-selected.png) | [PNG](screens/chromium-1440-light-selected.png) | [PNG](screens/chromium-1440-dark-selected.png) |
| Личная заметка | [PNG](screens/chromium-393-light-note.png) | [PNG](screens/chromium-393-dark-note.png) | [PNG](screens/chromium-1440-light-note.png) | [PNG](screens/chromium-1440-dark-note.png) |
| Ответ и задание | [PNG](screens/chromium-393-light-reply.png) | [PNG](screens/chromium-393-dark-reply.png) | [PNG](screens/chromium-1440-light-reply.png) | [PNG](screens/chromium-1440-dark-reply.png) |
| Предпросмотр | [PNG](screens/chromium-393-light-preview.png) | [PNG](screens/chromium-393-dark-preview.png) | [PNG](screens/chromium-1440-light-preview.png) | [PNG](screens/chromium-1440-dark-preview.png) |
| Результат и далее | [PNG](screens/chromium-393-light-sent.png) | [PNG](screens/chromium-393-dark-sent.png) | [PNG](screens/chromium-1440-light-sent.png) | [PNG](screens/chromium-1440-dark-sent.png) |
| История | [PNG](screens/chromium-393-light-history.png) | [PNG](screens/chromium-393-dark-history.png) | [PNG](screens/chromium-1440-light-history.png) | [PNG](screens/chromium-1440-dark-history.png) |
| Пусто | [PNG](screens/chromium-393-light-empty.png) | [PNG](screens/chromium-393-dark-empty.png) | [PNG](screens/chromium-1440-light-empty.png) | [PNG](screens/chromium-1440-dark-empty.png) |
| Одна | [PNG](screens/chromium-393-light-single.png) | [PNG](screens/chromium-393-dark-single.png) | [PNG](screens/chromium-1440-light-single.png) | [PNG](screens/chromium-1440-dark-single.png) |
| Длинное имя | [PNG](screens/chromium-393-light-long.png) | [PNG](screens/chromium-393-dark-long.png) | [PNG](screens/chromium-1440-light-long.png) | [PNG](screens/chromium-1440-dark-long.png) |
| Нет данных | [PNG](screens/chromium-393-light-missing.png) | [PNG](screens/chromium-393-dark-missing.png) | [PNG](screens/chromium-1440-light-missing.png) | [PNG](screens/chromium-1440-dark-missing.png) |
| Нет доступа к питанию | [PNG](screens/chromium-393-light-nutrition.png) | [PNG](screens/chromium-393-dark-nutrition.png) | [PNG](screens/chromium-1440-light-nutrition.png) | [PNG](screens/chromium-1440-dark-nutrition.png) |
| Нет доступа к анкете | [PNG](screens/chromium-393-light-denied.png) | [PNG](screens/chromium-393-dark-denied.png) | [PNG](screens/chromium-1440-light-denied.png) | [PNG](screens/chromium-1440-dark-denied.png) |
| Загрузка | [PNG](screens/chromium-393-light-loading.png) | [PNG](screens/chromium-393-dark-loading.png) | [PNG](screens/chromium-1440-light-loading.png) | [PNG](screens/chromium-1440-dark-loading.png) |
| Ошибка | [PNG](screens/chromium-393-light-error.png) | [PNG](screens/chromium-393-dark-error.png) | [PNG](screens/chromium-1440-light-error.png) | [PNG](screens/chromium-1440-dark-error.png) |

Остальные сочетания

| Браузер и ширина | Светлая | Тёмная |
|---|---|---|
| webkit 393 | [Список](screens/webkit-393-light-list.png) · [Анкета](screens/webkit-393-light-selected.png) · [Предпросмотр](screens/webkit-393-light-preview.png) | [Список](screens/webkit-393-dark-list.png) · [Анкета](screens/webkit-393-dark-selected.png) · [Предпросмотр](screens/webkit-393-dark-preview.png) |
| chromium 820 | [Анкета](screens/chromium-820-light-selected.png) | [Анкета](screens/chromium-820-dark-selected.png) |
| webkit 820 | [Анкета](screens/webkit-820-light-selected.png) | [Анкета](screens/webkit-820-dark-selected.png) |
| webkit 1440 | [Список](screens/webkit-1440-light-list.png) · [Анкета](screens/webkit-1440-light-selected.png) · [Предпросмотр](screens/webkit-1440-light-preview.png) | [Список](screens/webkit-1440-dark-list.png) · [Анкета](screens/webkit-1440-dark-selected.png) · [Предпросмотр](screens/webkit-1440-dark-preview.png) |
| chromium 1920 | [Анкета](screens/chromium-1920-light-selected.png) | [Анкета](screens/chromium-1920-dark-selected.png) |
| webkit 1920 | [Анкета](screens/webkit-1920-light-selected.png) | [Анкета](screens/webkit-1920-dark-selected.png) |
