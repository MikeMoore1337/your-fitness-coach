# Пакет 04 · Текущий подход в приложении

[Задача #1864](https://github.com/MikeMoore1337/your-fitness-coach/issues/1864) · [Эпик #1854](https://github.com/MikeMoore1337/your-fitness-coach/issues/1854) · [PR #1894](https://github.com/MikeMoore1337/your-fitness-coach/pull/1894) · [Реализация 80db2a939](https://github.com/MikeMoore1337/your-fitness-coach/commit/80db2a939002ed3f837d046a6c50c99b636d374a) · [Проверки](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/52389919814/job/162056104122)

**Этап C. Нужна визуальная приёмка приложения.** Владелец принял [макет 04.1](https://github.com/MikeMoore1337/your-fitness-coach/tree/dd7362c20f390b6d67b4daf614c0b69a7cbc02a6/docs/ux/issue-1864) в [отдельном решении](https://github.com/MikeMoore1337/your-fitness-coach/issues/1864#issuecomment-8162998405). [Интерактивный макет ZIP](https://github.com/user-attachments/files/36941881/UX04-1864-v1.zip) открывается локально через index.html. В PR нет материалов макета и снимков для приёмки. Они находятся в отдельной ветке.

Начните со второго подхода. В первой колонке каждой пары показан принятый макет, во второй — работающий интерфейс. У снимков исходное разрешение. Полная таблица под сравнением содержит 150 снимков. Для локального просмотра скачайте каталог after вместе с подпапками и откройте [галерею](gallery.html).

| Экран | Телефон · тёмная | Телефон · светлая | ПК · тёмная | ПК · светлая |
|---|---|---|---|---|
| Старт | [393 · тёмная](comparisons/393-dark-start.png) | [393 · светлая](comparisons/393-light-start.png) | [1440 · тёмная](comparisons/1440-dark-start.png) | [1440 · светлая](comparisons/1440-light-start.png) |
| Второй подход с таймером | [393 · тёмная](comparisons/393-dark-active.png) | [393 · светлая](comparisons/393-light-active.png) | [1440 · тёмная](comparisons/1440-dark-active.png) | [1440 · светлая](comparisons/1440-light-active.png) |
| Правка результата | [393 · тёмная](comparisons/393-dark-edit.png) | [393 · светлая](comparisons/393-light-edit.png) | [1440 · тёмная](comparisons/1440-dark-edit.png) | [1440 · светлая](comparisons/1440-light-edit.png) |
| Пропуск оставшихся подходов | [393 · тёмная](comparisons/393-dark-finish.png) | [393 · светлая](comparisons/393-light-finish.png) | [1440 · тёмная](comparisons/1440-dark-finish.png) | [1440 · светлая](comparisons/1440-light-finish.png) |
| Итог занятия | [393 · тёмная](comparisons/393-dark-end.png) | [393 · светлая](comparisons/393-light-end.png) | [1440 · тёмная](comparisons/1440-dark-end.png) | [1440 · светлая](comparisons/1440-light-end.png) |

Пары сняты в Chromium на Windows. Для пары с таймером на стороне приложения в реальную тренировку записано 80 кг × 10. Только при следующем чтении тест подставил план 80 кг × 8 и прошлый результат 80 кг × 7. Так можно проверить различие трёх значений и пустой ввод при сопоставимых данных. Остальные пары и основной сквозной сценарий используют результаты настоящего API. Время, числа и этап правки в кадрах могут отличаться.

## Что стало доступно сразу

Текущий подход находится перед подробностями занятия. В одной карточке видны план, предыдущий результат, поля веса и повторов, запас повторов и завершение. Введённые значения не подменяются. Для быстрого повтора кнопка называет результат последнего записанного подхода. На ПК справа расположены техника и обзор. Номера подходов и упражнений в данных остаются прежними.

[Измерения приложения](measurements.json) · [Исходные измерения DEV и макета](https://github.com/MikeMoore1337/your-fitness-coach/blob/dd7362c20f390b6d67b4daf614c0b69a7cbc02a6/docs/ux/issue-1864/measurements.json)

В ячейках приведены верх поля веса, верх кнопки завершения и дополнительная прокрутка до полного показа кнопки в CSS-пикселях. Координаты отсчитываются от верхнего края окна. Базовые значения сняты на [dev 7a5fd3bd3](https://github.com/MikeMoore1337/your-fitness-coach/commit/7a5fd3bd34a3aea219a4c372c11d6d4fa9d64f4f), актуальные — в Chromium. Возврат на телефоне проверен с черновиком и длинным названием второго упражнения. На ПК показано открытие уже начатой сессии из другого контекста.

| Сценарий | До | Макет 04.1 | В приложении |
|---|---:|---:|---:|
| 393 × 852 · старт | 1289 / 1459 / 737 | 364 / 498 / 0 | 369 / 503 / 0 |
| 393 × 852 · возврат | 1397 / 1567 / 845 | 432 / 566 / 0 | 459 / 593 / 0 |
| 393 × 852 · следующий подход без открытой клавиатуры | 347 / 511 / 0 | 432 / 566 / 0 | 425 / 559 / 0 |
| 393 × 852 · следующее упражнение | 289 / 459 / 0 | 466 / 600 / 0 | 455 / 589 / 0 |
| 1440 × 900 · старт | 1156 / 1349 / 505 | 449 / 595 / 0 | 479 / 621 / 0 |
| 1440 × 900 · возврат | 1225 / 1418 / 574 | 515 / 661 / 0 | 479 / 621 / 0 |
| 1440 × 900 · смена упражнения | 86 / 279 / 0 | 515 / 661 / 0 | 551 / 693 / 0 |

- На 393 × 852 нижняя навигация начинается на y = 778. После кнопки высотой 52 px при старте остаётся 223 px, на ПК до нижнего края окна остаётся 227 px. Начальное смещение самой страницы сохранилось на уровне 74 и 12 px. Ручная прокрутка при входе не требуется.
- На 360 и 430 × 852 поле и кнопка находятся на 383 / 537 и 369 / 503 соответственно. После перехода через обзор на телефоне — 403 / 537. На ПК при работающем таймере — 551 / 693. После закрытия клавиатуры в сквозном сценарии на телефоне — 344 / 478 в Chromium и 345 / 479 в WebKit.
- Для записи по-прежнему нужно заполнить два поля и нажать одну кнопку. Повтор занимает одно нажатие. Исчезла необходимость предварительно прокручивать страницу или открывать подсказку и переходить к полям. Клавиатура не открывается сама. После записи фокус покидает ввод. Для ручного выбора фокус переходит к заголовку упражнения.
- При имитации клавиатуры на 393 × 482 нижний край кнопки был на y = 482. Теперь он на 474 в Chromium и 475 в WebKit. Ввод и основное действие доступны. Во всех 150 кадрах горизонтальное переполнение равно нулю. При намеренной прокрутке, правке и открытом диалоге координаты фоновых полей в JSON не описывают доступность диалога.
- Конфликт версий требует решения. В этом состоянии сравнение записей занимает первое место, до обычной кнопки нужно прокрутить 201 px. Это исключение видно на снимках конфликта.

## Критерии и результаты

| Проверка | Статус | Подтверждение |
|---|---|---|
| Старт, возврат, смена упражнения, переход к следующему подходу | PASS | Замеры выше. Старт и основной сквозной путь в двух движках и двух темах. Отдельная проверка черновика и перехода после дроп-сета в Chromium |
| Действия спортсмена и тренера | PASS | Изолированные API и PostgreSQL 16, синтетическая связка. 7 упражнений, 21 подход. На телефоне 12,5 кг × 7, повтор одним нажатием, отдых 90 с. На ПК первая запись исправлена до 8. При отмене завершения сессия осталась активной. После подтверждения пропущены 19, выполнены 2, итого 15 повторений |
| Оценка и заметка | PASS | После перезагрузки двух клиентов и тренера в API остались 21 уникальный идентификатор подхода, два результата и одна запись в ленте связанного тренера. Оценка «Тяжелее ожидаемого» и заметка совпали |
| Ошибка и возврат | PASS | 12,345 не записан. Описание ошибки связано с полем, фокус вернулся к весу, 7 повторений сохранились. Запятая и точка приняты. Черновик 14,5 × 9 и таймер восстановлены |
| Сеть и версии | PASS | В Chromium в обеих темах одна запись в очереди без сети, после подключения ноль, на сервере один завершённый подход. В двух параллельных вкладках получен 409, версия изменилась с 1 на 2, осталось 40 × 8 без тихой перезаписи на 25 × 6 |
| Дополнительные способы | PASS | В API проверены разминка 10 × 8, рабочий 12,5 × 7 с запасом 2, дроп-сет 10 × 7. Проверены открытие текстового ввода, собственный вес, техника и история. Регрессии охватывают отказ, заметки, замену, расчёт блинов, управление отдыхом и блокировку сна |
| Граничные случаи | PASS | Chromium, обе темы. Уменьшение движения, отступы 59 / 34 px, текст 20 / 24 px, принудительные цвета. Только в ответах чтения отдельно имитированы четырёхчасовая тренировка с длинным названием, отсутствие медиа, суперсет и запрет замены за вчера |
| Клавиатура и фокус | PASS | При входе поля не получают фокус. Проверены переходы по полям, выбор запаса, удержание фокуса в истории, выход по Escape и возврат к кнопке. После открытия свободного ввода Tab приводит в текстовое поле |
| iPhone с настоящей клавиатурой, VoiceOver и Telegram на устройстве | NOT_RUN | Браузерная имитация и тесты Telegram WebView не заменяют эти проверки |

## Проверки и разбор замечаний

- [GitHub CI](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/52389919814) на `80db2a939002ed3f837d046a6c50c99b636d374a` завершился успешно. 18 заданий прошли, включая агрегат `checks`, восемь групп frontend smoke, мобильную регрессию Chromium и WebKit, CodeQL и аудит зависимостей. Девять условных заданий пропущены по конфигурации, включая полный Python и расширенный еженедельный прогон.
- На этом коммите локально прошли 1 742 теста в 202 файлах, 28 мобильных и 33 целевых браузерных проверки. TypeScript, ESLint, русские подписи, проверка акцентных границ, Prettier по содержимому Git, сборка и бюджеты прошли. Входной JS занимает 263 371 байт и 83 289 байт gzip, CSS — 64 516 и 13 222. Пороги не менялись. Полная локальная подборка Chromium до последней правки перехода дала 544 успешных проверки и 7 пропусков. Отдельный полный pytest локально не запускался. API, миграции, зависимости и конфигурация не изменены.
- При повторном разборе исправлены потеря типа недели, кадрирование широких фото и видео, сдвиг на 62 px при выборе запаса, зазор у клавиатуры и пересечение таймера с шапкой ПК. Новый тест воспроизвёл частично скрытый заголовок следующего упражнения на 393 px и прошёл после правки на 393 и 1440 px. Обновлены четыре эталона активного занятия на Windows и Linux без изменения допусков.
- Проверки дизайна и кода выполнены отдельными проходами одной модели. Независимого внешнего рецензента не было. Impeccable detect не нашёл замечаний в проверенных файлах композиции. Taste на статической копии DOM дал **5 FAIL и 2 WARN**. Он отметил мелкие подписи свёрнутых упражнений, пиктограмму велосипеда, эффекты кнопок, отсутствие h1 во вложенном экране и возможное перекрытие заголовков при прокрутке. Предупреждения касаются повторяющихся иконок и отступов от края. Общие стили YFC и иерархия приложения сохранены. На реальном экране видимость названия и попадание в поля проверены отдельно. Статическая копия ПК не воспроизводит смену React-компонентов при переходе на телефон. Проверка всех промежуточных положений прокрутки не заявляется.
- В итоговой выборке нет необъяснённых ошибок JavaScript. Зафиксированы ожидаемые 404 для тренера без собственной тренировки, два тестовых 409 и отмены запросов при переходах. В промежуточном длинном прогоне фоновый запрос статуса ИИ-тренера получил 429 по лимиту 60 в час. Проверка на чистом экземпляре тестового сервера с исходными лимитами прошла. В итоговых замерах 429 нет.

## Что отличается от макета

В приложении сохранены общая шапка и навигация, на телефоне таймер закреплён выше шапки ради устойчивого положения при прокрутке. На ПК он остаётся под прогрессом и учитывает верхнюю панель. При отсутствии данных API под названием показано задание «3 × 8», оборудование доступно в технике. Время и предыдущая нагрузка берутся из текущего занятия и истории. Контекст известной недели, пояснения, заметки и параметры остаются доступны. Из-за них записанные строки и завершение могут быть ниже, чем в макете. Отмена завершённого подхода отделена от правки и требует явного действия. Визуального совпадения пиксель в пиксель нет.

**Решение владельца требуется только по виду и поведению приложения на этих снимках.** Принятие макета уже состоялось. Интеграция в dev, приёмка общей Windows DEV и выпуск остаются отдельными этапами. На момент проверки Windows DEV работает на 7a5fd3bd3, совпали образ и контрольные суммы JS и CSS, оба запроса проверки состояния вернули 200.

## Снимки Chromium

Т — тёмная тема, С — светлая. Прочерк означает отсутствие отдельного кадра. Для клавиатуры высота уменьшена до 482 px. На телефоне возврат показан с восстановленным черновиком, на ПК — с двумя сохранёнными подходами.

| Состояние | 393 × 852 | 1440 × 900 | 360 × 852 | 430 × 852 |
|---|---|---|---|---|
| Первый подход | [Т](screens/chromium-393-dark-start.png) · [С](screens/chromium-393-light-start.png) | [Т](screens/chromium-1440-dark-start.png) · [С](screens/chromium-1440-light-start.png) | [Т](screens/chromium-360-dark-start.png) · [С](screens/chromium-360-light-start.png) | [Т](screens/chromium-430-dark-start.png) · [С](screens/chromium-430-light-start.png) |
| После первого подхода без клавиатуры | [Т](screens/chromium-393-dark-normal.png) · [С](screens/chromium-393-light-normal.png) | [Т](screens/chromium-1440-dark-normal.png) · [С](screens/chromium-1440-light-normal.png) | — | — |
| План, история и повтор с разными значениями | [Т](screens/chromium-393-dark-matched.png) · [С](screens/chromium-393-light-matched.png) | [Т](screens/chromium-1440-dark-matched.png) · [С](screens/chromium-1440-light-matched.png) | — | — |
| Второй подход после ввода | [Т](screens/chromium-393-dark-active.png) · [С](screens/chromium-393-light-active.png) | [Т](screens/chromium-1440-dark-active.png) · [С](screens/chromium-1440-light-active.png) | — | — |
| После быстрого повтора | [Т](screens/chromium-393-dark-multiple.png) · [С](screens/chromium-393-light-multiple.png) | [Т](screens/chromium-1440-dark-multiple.png) · [С](screens/chromium-1440-light-multiple.png) | — | — |
| Следующее упражнение | [Т](screens/chromium-393-dark-next.png) · [С](screens/chromium-393-light-next.png) | [Т](screens/chromium-1440-dark-next.png) · [С](screens/chromium-1440-light-next.png) | — | — |
| Переход из списка | [Т](screens/chromium-393-dark-manual.png) · [С](screens/chromium-393-light-manual.png) | — | — | — |
| Возврат к занятию | [Т](screens/chromium-393-dark-resume.png) · [С](screens/chromium-393-light-resume.png) | [Т](screens/chromium-1440-dark-resume.png) · [С](screens/chromium-1440-light-resume.png) | — | — |
| Ошибка точности веса | [Т](screens/chromium-393-dark-invalid.png) · [С](screens/chromium-393-light-invalid.png) | — | — | — |
| Клавиатура 393 × 482 | [Т](screens/chromium-393-dark-keyboard.png) · [С](screens/chromium-393-light-keyboard.png) | — | — | — |
| Обзор упражнений | [Т](screens/chromium-393-dark-list.png) · [С](screens/chromium-393-light-list.png) | [Т](screens/chromium-1440-dark-list.png) · [С](screens/chromium-1440-light-list.png) | — | — |
| Ещё | [Т](screens/chromium-393-dark-menu.png) · [С](screens/chromium-393-light-menu.png) | — | — | — |
| История подхода | [Т](screens/chromium-393-dark-past.png) · [С](screens/chromium-393-light-past.png) | — | — | — |
| Карточка упражнения | [Т](screens/chromium-393-dark-technique.png) · [С](screens/chromium-393-light-technique.png) | — | — | — |
| Управление отдыхом | [Т](screens/chromium-393-dark-timer.png) · [С](screens/chromium-393-light-timer.png) | — | — | — |
| Записанные результаты | [Т](screens/chromium-393-dark-rows.png) · [С](screens/chromium-393-light-rows.png) | — | — | — |
| Изменение результата | [Т](screens/chromium-393-dark-edit.png) · [С](screens/chromium-393-light-edit.png) | [Т](screens/chromium-1440-dark-edit.png) · [С](screens/chromium-1440-light-edit.png) | — | — |
| Подтверждение пропуска 19 подходов | [Т](screens/chromium-393-dark-finish.png) · [С](screens/chromium-393-light-finish.png) | [Т](screens/chromium-1440-dark-finish.png) · [С](screens/chromium-1440-light-finish.png) | — | — |
| Итог занятия | [Т](screens/chromium-393-dark-end.png) · [С](screens/chromium-393-light-end.png) | [Т](screens/chromium-1440-dark-end.png) · [С](screens/chromium-1440-light-end.png) | — | — |
| Сохранённая обратная связь | [Т](screens/chromium-393-dark-feedback.png) · [С](screens/chromium-393-light-feedback.png) | [Т](screens/chromium-1440-dark-feedback.png) · [С](screens/chromium-1440-light-feedback.png) | — | — |
| Разминка и параметры подхода | [Т](screens/chromium-393-dark-advanced.png) · [С](screens/chromium-393-light-advanced.png) | — | — | — |
| Собственный вес | [Т](screens/chromium-393-dark-body.png) · [С](screens/chromium-393-light-body.png) | — | — | — |
| Ввод текстом | [Т](screens/chromium-393-dark-text.png) · [С](screens/chromium-393-light-text.png) | — | — | — |
| Сохранение на устройстве | [Т](screens/chromium-393-dark-offline.png) · [С](screens/chromium-393-light-offline.png) | — | — | — |
| После синхронизации | [Т](screens/chromium-393-dark-reconnected.png) · [С](screens/chromium-393-light-reconnected.png) | — | — | — |
| Сравнение версий при конфликте | [Т](screens/chromium-393-dark-conflict.png) · [С](screens/chromium-393-light-conflict.png) | — | — | — |
| Безопасные отступы 59 и 34 px | [Т](screens/chromium-393-dark-safe.png) · [С](screens/chromium-393-light-safe.png) | — | — | — |
| Размер текста 20 px | [Т](screens/chromium-393-dark-large.png) · [С](screens/chromium-393-light-large.png) | — | — | — |
| Размер текста 24 px | [Т](screens/chromium-393-dark-larger.png) · [С](screens/chromium-393-light-larger.png) | — | — | — |
| Принудительные системные цвета | [Т](screens/chromium-393-dark-forced.png) · [С](screens/chromium-393-light-forced.png) | — | — | — |
| Длинное название и четыре часа | [Т](screens/chromium-393-dark-long.png) · [С](screens/chromium-393-light-long.png) | — | — | — |
| Недоступная иллюстрация | [Т](screens/chromium-393-dark-no-media.png) · [С](screens/chromium-393-light-no-media.png) | — | — | — |
| Суперсет | [Т](screens/chromium-393-dark-superset.png) · [С](screens/chromium-393-light-superset.png) | — | — | — |
| Ограничение замены за вчера | [Т](screens/chromium-393-dark-yesterday.png) · [С](screens/chromium-393-light-yesterday.png) | — | — | — |

## Снимки WebKit

| Состояние | 393 × 852 | 1440 × 900 | 360 × 852 | 430 × 852 |
|---|---|---|---|---|
| Первый подход | [Т](screens/webkit-393-dark-start.png) · [С](screens/webkit-393-light-start.png) | [Т](screens/webkit-1440-dark-start.png) · [С](screens/webkit-1440-light-start.png) | [Т](screens/webkit-360-dark-start.png) · [С](screens/webkit-360-light-start.png) | [Т](screens/webkit-430-dark-start.png) · [С](screens/webkit-430-light-start.png) |
| Второй подход после ввода | [Т](screens/webkit-393-dark-active.png) · [С](screens/webkit-393-light-active.png) | [Т](screens/webkit-1440-dark-active.png) · [С](screens/webkit-1440-light-active.png) | — | — |
| После быстрого повтора | [Т](screens/webkit-393-dark-multiple.png) · [С](screens/webkit-393-light-multiple.png) | [Т](screens/webkit-1440-dark-multiple.png) · [С](screens/webkit-1440-light-multiple.png) | — | — |
| Следующее упражнение | — | [Т](screens/webkit-1440-dark-next.png) · [С](screens/webkit-1440-light-next.png) | — | — |
| Возврат к занятию | — | [Т](screens/webkit-1440-dark-resume.png) · [С](screens/webkit-1440-light-resume.png) | — | — |
| Ошибка точности веса | [Т](screens/webkit-393-dark-invalid.png) · [С](screens/webkit-393-light-invalid.png) | — | — | — |
| Клавиатура 393 × 482 | [Т](screens/webkit-393-dark-keyboard.png) · [С](screens/webkit-393-light-keyboard.png) | — | — | — |
| Обзор упражнений | [Т](screens/webkit-393-dark-list.png) · [С](screens/webkit-393-light-list.png) | [Т](screens/webkit-1440-dark-list.png) · [С](screens/webkit-1440-light-list.png) | — | — |
| Ещё | [Т](screens/webkit-393-dark-menu.png) · [С](screens/webkit-393-light-menu.png) | — | — | — |
| История подхода | [Т](screens/webkit-393-dark-past.png) · [С](screens/webkit-393-light-past.png) | — | — | — |
| Карточка упражнения | [Т](screens/webkit-393-dark-technique.png) · [С](screens/webkit-393-light-technique.png) | — | — | — |
| Управление отдыхом | [Т](screens/webkit-393-dark-timer.png) · [С](screens/webkit-393-light-timer.png) | — | — | — |
| Записанные результаты | [Т](screens/webkit-393-dark-rows.png) · [С](screens/webkit-393-light-rows.png) | — | — | — |
| Изменение результата | [Т](screens/webkit-393-dark-edit.png) · [С](screens/webkit-393-light-edit.png) | [Т](screens/webkit-1440-dark-edit.png) · [С](screens/webkit-1440-light-edit.png) | — | — |
| Подтверждение пропуска 19 подходов | [Т](screens/webkit-393-dark-finish.png) · [С](screens/webkit-393-light-finish.png) | [Т](screens/webkit-1440-dark-finish.png) · [С](screens/webkit-1440-light-finish.png) | — | — |
| Итог занятия | [Т](screens/webkit-393-dark-end.png) · [С](screens/webkit-393-light-end.png) | [Т](screens/webkit-1440-dark-end.png) · [С](screens/webkit-1440-light-end.png) | — | — |
| Сохранённая обратная связь | [Т](screens/webkit-393-dark-feedback.png) · [С](screens/webkit-393-light-feedback.png) | [Т](screens/webkit-1440-dark-feedback.png) · [С](screens/webkit-1440-light-feedback.png) | — | — |
