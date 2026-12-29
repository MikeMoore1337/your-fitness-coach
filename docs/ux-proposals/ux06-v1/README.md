# Первый план и поиск · Макет 06.1

[Пакет 06 в эпике #1854](https://github.com/MikeMoore1337/your-fitness-coach/issues/1854) · [Первый план #1869](https://github.com/MikeMoore1337/your-fitness-coach/issues/1869) · [Поиск #1870](https://github.com/MikeMoore1337/your-fitness-coach/issues/1870) · [Карточка упражнения #1871](https://github.com/MikeMoore1337/your-fitness-coach/issues/1871)

**Этап A, 29 декабря 2026 года.** Одна версия для согласования. Приложение на DEV остаётся прежним. Действия в макете имитируются и не меняют профиль или тренировки в сервисе.

[Макет в дереве Git](index.html) · [Галерея сравнения](review.html) · [Проверки и ограничения](QA.md) · [Данные замеров](measurements.json)

В переданном владельцу архиве **UX06.zip** откройте **review.html**. Для самостоятельного запуска без сети достаточно переданного файла **index.html**. Код, данные и отрисовка у двух способов запуска одни и те же.

В этой ветке **index.html** читает шрифты и медиа по относительным путям в той же ревизии репозитория. Откройте **review.html** или **index.html** в локальной копии дерева этой ревизии. На сайте GitHub удобнее пользоваться таблицей снимков ниже. Архив и переносимый HTML превышают лимит 500 КиБ для нового файла в Git. Контрольные суммы SHA-256 автономных материалов приведены в конце страницы.

## Что предлагается согласовать

1. **Первый план.** «Сегодня» и «План» ведут к одному подбору. Уточняем только недостающие цель, опыт и частоту. Отдельно сохраняем ответы, показываем состав, просим подтвердить запуск и только затем предлагаем начать занятие. Создание вручную, библиотека, генератор и импорт доступны без обязательного опроса.
2. **Объяснение подбора.** Выше других показываем совпадение из библиотеки с явной недельной частотой. Рядом сохраняем полученную от сервиса альтернативу и поясняем разницу в цели. Не обещаем доступность инвентаря без проверки. Если совпадения нет, параметры можно изменить или открыть все программы.
3. **Поиск и фильтры.** Один поиск в справочнике и выборе для программы. Видны применённые ограничения. При нуле предлагаем убрать конкретный фильтр, только когда проверили, что это вернёт результаты. Решение принимает клиент.
4. **Карточка упражнения.** На телефоне открываем её на месте списка, на большом экране рядом со списком. Техника, личный прогресс и проверенные замены доступны из одного ряда вкладок. Просмотр замены ничего не меняет в программе.

## Как пройти макет

- **Первый запуск.** Выберите «Подобрать программу», затем «Набрать мышечную массу», «Начальный», «3» и «Сохранить и подобрать». Сравните BWF и вариант «Всё тело · 3 дня». Откройте состав, настройте дни, попробуйте отмену. Подтвердите запуск с выбранным вторником и начните тренировку. Дата примера — 29 декабря 2026 года.
- **Прежний профиль.** В меню «Сценарии» выберите «Есть цель и уровень», затем «Профиль заполнен» или «Нет совпадения». Откройте личный и тренерский планы. Проверьте, что при просмотре другой программы текущая остаётся на месте.
- **Каталог.** Сравните «грудь гантели» и «на грудь с гантелями». В сценарии «Три фильтра, нет совпадений» уберите «Начальный». Останутся запрос «грудь» и два фильтра. Введите «жим лёжа», увеличьте фото, откройте видео, прогресс и замену. Вернитесь к исходному упражнению и списку.
- **Черновик.** Из сценария «Черновик программы» измените название и добавьте упражнение через просмотр карточки. Изменённое название и прежнее упражнение сохранятся. Для клавиатуры доступны Tab, Enter, стрелки, Home, End и Escape.
- **Состояния.** В меню есть примеры без фотографии и техники, с одной записью и несколькими, без записанного веса или истории, с неизвестным инвентарём, загрузкой и ошибками. Кнопка темы переключает светлый и тёмный варианты.

Сценарии используют условные данные одной вкладки. При разрешённом хранилище вкладки перезагрузка сохраняет ход работы. Выбор нового сценария сбрасывает учебный черновик. Импорт, полный генератор, ввод собственного упражнения, журналы и смежные разделы показаны как точки входа. В распакованном ZIP ролики проигрываются в Chromium и WebKit. Сохраните папку media рядом с index.html. В отдельном HTML с полностью встроенными ресурсами для просмотра роликов используйте Chromium. В этой упаковке Windows WebKit показывает фото и кнопку повтора.

## DEV и предложение рядом

Слева и справа один запрос «на грудь с гантелями». Chromium, 393 × 852, тёмная тема.

| Текущий DEV | Макет 06.1 |
| --- | --- |
| [![DEV, пустая выдача](data/dev-chromium-393-dark-empty.png)](data/dev-chromium-393-dark-empty.png) | [![Макет, шесть совпадений](data/proposal-chromium-393-dark-natural.png)](data/proposal-chromium-393-dark-natural.png) |

| Показатель | DEV | Макет |
| --- | --- | --- |
| От «Сегодня» до активной программы | 10 действий | 8 действий |
| До начала первой тренировки | 11 действий | 9 действий |
| Цель / сохранение, верх элемента в документе, 393 px | 1 578 / 2 439 | 229 / 419 |
| Первая строка каталога, 393 / 1 440 px | 744 / 627 | 324 / 372 |
| Пустые выдачи в контрольных 14 запросах | 5 | 0 |
| История / замены при заполненной истории, 393 px | Внутри панели на 1 879 / 5 719 px | Обе вкладки на первом экране, одно переключение |

Это наблюдения Chromium на зафиксированных данных. Переход на вкладку добавляет действие, зато нужный раздел можно открыть без длинной прокрутки. [Методика, все запросы и границы доказательств](QA.md).

## Снимки по состояниям

В таблице Chromium, 393 × 852 и 1440 × 900. [Галерея](review.html) включает также WebKit и размеры 360 × 800, 430 × 932 и 820 × 1180. На дополнительных ширинах сохранены ключевые состояния. Снимки подписаны по исходному браузеру и размеру.

| Состояние | Телефон, тёмная | Телефон, светлая | ПК, тёмная | ПК, светлая |
| --- | --- | --- | --- | --- |
| Первый вход | [PNG](data/proposal-chromium-393-dark-new.png) | [PNG](data/proposal-chromium-393-light-new.png) | [PNG](data/proposal-chromium-1440-dark-new.png) | [PNG](data/proposal-chromium-1440-light-new.png) |
| Выбор цели | [PNG](data/proposal-chromium-393-dark-goals.png) | [PNG](data/proposal-chromium-393-light-goals.png) | [PNG](data/proposal-chromium-1440-dark-goals.png) | [PNG](data/proposal-chromium-1440-light-goals.png) |
| Опыт | [PNG](data/proposal-chromium-393-dark-levels.png) | [PNG](data/proposal-chromium-393-light-levels.png) | [PNG](data/proposal-chromium-1440-dark-levels.png) | [PNG](data/proposal-chromium-1440-light-levels.png) |
| Тренировки в неделю | [PNG](data/proposal-chromium-393-dark-frequency.png) | [PNG](data/proposal-chromium-393-light-frequency.png) | [PNG](data/proposal-chromium-1440-dark-frequency.png) | [PNG](data/proposal-chromium-1440-light-frequency.png) |
| Сохранение ответов | [PNG](data/proposal-chromium-393-dark-save.png) | [PNG](data/proposal-chromium-393-light-save.png) | [PNG](data/proposal-chromium-1440-dark-save.png) | [PNG](data/proposal-chromium-1440-light-save.png) |
| Заполнены два поля | [PNG](data/proposal-chromium-393-dark-partial.png) | [PNG](data/proposal-chromium-393-light-partial.png) | [PNG](data/proposal-chromium-1440-dark-partial.png) | [PNG](data/proposal-chromium-1440-light-partial.png) |
| Подбор программы | [PNG](data/proposal-chromium-393-dark-complete.png) | [PNG](data/proposal-chromium-393-light-complete.png) | [PNG](data/proposal-chromium-1440-dark-complete.png) | [PNG](data/proposal-chromium-1440-light-complete.png) |
| Нет точного совпадения | [PNG](data/proposal-chromium-393-dark-miss.png) | [PNG](data/proposal-chromium-393-light-miss.png) | [PNG](data/proposal-chromium-1440-dark-miss.png) | [PNG](data/proposal-chromium-1440-light-miss.png) |
| Состав и первый день | [PNG](data/proposal-chromium-393-dark-preview.png) | [PNG](data/proposal-chromium-393-light-preview.png) | [PNG](data/proposal-chromium-1440-dark-preview.png) | [PNG](data/proposal-chromium-1440-light-preview.png) |
| Подтверждение запуска | [PNG](data/proposal-chromium-393-dark-confirm.png) | [PNG](data/proposal-chromium-393-light-confirm.png) | [PNG](data/proposal-chromium-1440-dark-confirm.png) | [PNG](data/proposal-chromium-1440-light-confirm.png) |
| После запуска | [PNG](data/proposal-chromium-393-dark-active.png) | [PNG](data/proposal-chromium-393-light-active.png) | [PNG](data/proposal-chromium-1440-dark-active.png) | [PNG](data/proposal-chromium-1440-light-active.png) |
| Первое занятие | [PNG](data/proposal-chromium-393-dark-start.png) | [PNG](data/proposal-chromium-393-light-start.png) | [PNG](data/proposal-chromium-1440-dark-start.png) | [PNG](data/proposal-chromium-1440-light-start.png) |
| Личная программа | [PNG](data/proposal-chromium-393-dark-personal.png) | [PNG](data/proposal-chromium-393-light-personal.png) | [PNG](data/proposal-chromium-1440-dark-personal.png) | [PNG](data/proposal-chromium-1440-light-personal.png) |
| Назначение тренера | [PNG](data/proposal-chromium-393-dark-coach.png) | [PNG](data/proposal-chromium-393-light-coach.png) | [PNG](data/proposal-chromium-1440-dark-coach.png) | [PNG](data/proposal-chromium-1440-light-coach.png) |
| Ручное создание | [PNG](data/proposal-chromium-393-dark-builder.png) | [PNG](data/proposal-chromium-393-light-builder.png) | [PNG](data/proposal-chromium-1440-dark-builder.png) | [PNG](data/proposal-chromium-1440-light-builder.png) |
| Выбор для программы | [PNG](data/proposal-chromium-393-dark-picker.png) | [PNG](data/proposal-chromium-393-light-picker.png) | [PNG](data/proposal-chromium-1440-dark-picker.png) | [PNG](data/proposal-chromium-1440-light-picker.png) |
| Возврат к черновику | [PNG](data/proposal-chromium-393-dark-draft.png) | [PNG](data/proposal-chromium-393-light-draft.png) | [PNG](data/proposal-chromium-1440-dark-draft.png) | [PNG](data/proposal-chromium-1440-light-draft.png) |
| Каталог | [PNG](data/proposal-chromium-393-dark-catalog.png) | [PNG](data/proposal-chromium-393-light-catalog.png) | [PNG](data/proposal-chromium-1440-dark-catalog.png) | [PNG](data/proposal-chromium-1440-light-catalog.png) |
| Поиск по фразе | [PNG](data/proposal-chromium-393-dark-natural.png) | [PNG](data/proposal-chromium-393-light-natural.png) | [PNG](data/proposal-chromium-1440-dark-natural.png) | [PNG](data/proposal-chromium-1440-light-natural.png) |
| Три фильтра, нет совпадений | [PNG](data/proposal-chromium-393-dark-empty.png) | [PNG](data/proposal-chromium-393-light-empty.png) | [PNG](data/proposal-chromium-1440-dark-empty.png) | [PNG](data/proposal-chromium-1440-light-empty.png) |
| Сняли один фильтр | [PNG](data/proposal-chromium-393-dark-recovered.png) | [PNG](data/proposal-chromium-393-light-recovered.png) | [PNG](data/proposal-chromium-1440-dark-recovered.png) | [PNG](data/proposal-chromium-1440-light-recovered.png) |
| Инвентарь не уточнён | [PNG](data/proposal-chromium-393-dark-unknown.png) | [PNG](data/proposal-chromium-393-light-unknown.png) | [PNG](data/proposal-chromium-1440-dark-unknown.png) | [PNG](data/proposal-chromium-1440-light-unknown.png) |
| Техника и видео | [PNG](data/proposal-chromium-393-dark-bench.png) | [PNG](data/proposal-chromium-393-light-bench.png) | [PNG](data/proposal-chromium-1440-dark-bench.png) | [PNG](data/proposal-chromium-1440-light-bench.png) |
| Мой прогресс | [PNG](data/proposal-chromium-393-dark-history.png) | [PNG](data/proposal-chromium-393-light-history.png) | [PNG](data/proposal-chromium-1440-dark-history.png) | [PNG](data/proposal-chromium-1440-light-history.png) |
| Одно занятие | [PNG](data/proposal-chromium-393-dark-single.png) | [PNG](data/proposal-chromium-393-light-single.png) | [PNG](data/proposal-chromium-1440-dark-single.png) | [PNG](data/proposal-chromium-1440-light-single.png) |
| Подходы без веса | [PNG](data/proposal-chromium-393-dark-noWeight.png) | [PNG](data/proposal-chromium-393-light-noWeight.png) | [PNG](data/proposal-chromium-1440-dark-noWeight.png) | [PNG](data/proposal-chromium-1440-light-noWeight.png) |
| Пока нет записей | [PNG](data/proposal-chromium-393-dark-nohistory.png) | [PNG](data/proposal-chromium-393-light-nohistory.png) | [PNG](data/proposal-chromium-1440-dark-nohistory.png) | [PNG](data/proposal-chromium-1440-light-nohistory.png) |
| Замены | [PNG](data/proposal-chromium-393-dark-alternatives.png) | [PNG](data/proposal-chromium-393-light-alternatives.png) | [PNG](data/proposal-chromium-1440-dark-alternatives.png) | [PNG](data/proposal-chromium-1440-light-alternatives.png) |
| Упражнение без фото | [PNG](data/proposal-chromium-393-dark-missing.png) | [PNG](data/proposal-chromium-393-light-missing.png) | [PNG](data/proposal-chromium-1440-dark-missing.png) | [PNG](data/proposal-chromium-1440-light-missing.png) |
| Ошибка изображения | [PNG](data/proposal-chromium-393-dark-broken.png) | [PNG](data/proposal-chromium-393-light-broken.png) | [PNG](data/proposal-chromium-1440-dark-broken.png) | [PNG](data/proposal-chromium-1440-light-broken.png) |
| Нет описания | [PNG](data/proposal-chromium-393-dark-noguide.png) | [PNG](data/proposal-chromium-393-light-noguide.png) | [PNG](data/proposal-chromium-1440-dark-noguide.png) | [PNG](data/proposal-chromium-1440-light-noguide.png) |
| Каталог загружается | [PNG](data/proposal-chromium-393-dark-loading.png) | [PNG](data/proposal-chromium-393-light-loading.png) | [PNG](data/proposal-chromium-1440-dark-loading.png) | [PNG](data/proposal-chromium-1440-light-loading.png) |
| Каталог пуст | [PNG](data/proposal-chromium-393-dark-zero.png) | [PNG](data/proposal-chromium-393-light-zero.png) | [PNG](data/proposal-chromium-1440-dark-zero.png) | [PNG](data/proposal-chromium-1440-light-zero.png) |
| Ошибка каталога | [PNG](data/proposal-chromium-393-dark-error.png) | [PNG](data/proposal-chromium-393-light-error.png) | [PNG](data/proposal-chromium-1440-dark-error.png) | [PNG](data/proposal-chromium-1440-light-error.png) |
| История загружается | [PNG](data/proposal-chromium-393-dark-historyLoading.png) | [PNG](data/proposal-chromium-393-light-historyLoading.png) | [PNG](data/proposal-chromium-1440-dark-historyLoading.png) | [PNG](data/proposal-chromium-1440-light-historyLoading.png) |
| Ошибка истории | [PNG](data/proposal-chromium-393-dark-historyError.png) | [PNG](data/proposal-chromium-393-light-historyError.png) | [PNG](data/proposal-chromium-1440-dark-historyError.png) | [PNG](data/proposal-chromium-1440-light-historyError.png) |

### Дополнительные размеры и WebKit

| Браузер и ширина | Цель | Программа | Поиск | Прогресс |
| --- | --- | --- | --- | --- |
| Chromium · 360 | [Тём.](data/proposal-chromium-360-dark-goals.png) / [Св.](data/proposal-chromium-360-light-goals.png) | [Тём.](data/proposal-chromium-360-dark-complete.png) / [Св.](data/proposal-chromium-360-light-complete.png) | [Тём.](data/proposal-chromium-360-dark-natural.png) / [Св.](data/proposal-chromium-360-light-natural.png) | [Тём.](data/proposal-chromium-360-dark-history.png) / [Св.](data/proposal-chromium-360-light-history.png) |
| Chromium · 430 | [Тём.](data/proposal-chromium-430-dark-goals.png) / [Св.](data/proposal-chromium-430-light-goals.png) | [Тём.](data/proposal-chromium-430-dark-complete.png) / [Св.](data/proposal-chromium-430-light-complete.png) | [Тём.](data/proposal-chromium-430-dark-natural.png) / [Св.](data/proposal-chromium-430-light-natural.png) | [Тём.](data/proposal-chromium-430-dark-history.png) / [Св.](data/proposal-chromium-430-light-history.png) |
| Chromium · 820 | [Тём.](data/proposal-chromium-820-dark-goals.png) / [Св.](data/proposal-chromium-820-light-goals.png) | [Тём.](data/proposal-chromium-820-dark-complete.png) / [Св.](data/proposal-chromium-820-light-complete.png) | [Тём.](data/proposal-chromium-820-dark-natural.png) / [Св.](data/proposal-chromium-820-light-natural.png) | [Тём.](data/proposal-chromium-820-dark-history.png) / [Св.](data/proposal-chromium-820-light-history.png) |
| WebKit · 360 | [Тём.](data/proposal-webkit-360-dark-goals.png) / [Св.](data/proposal-webkit-360-light-goals.png) | [Тём.](data/proposal-webkit-360-dark-complete.png) / [Св.](data/proposal-webkit-360-light-complete.png) | [Тём.](data/proposal-webkit-360-dark-natural.png) / [Св.](data/proposal-webkit-360-light-natural.png) | [Тём.](data/proposal-webkit-360-dark-history.png) / [Св.](data/proposal-webkit-360-light-history.png) |
| WebKit · 393 | [Тём.](data/proposal-webkit-393-dark-goals.png) / [Св.](data/proposal-webkit-393-light-goals.png) | [Тём.](data/proposal-webkit-393-dark-complete.png) / [Св.](data/proposal-webkit-393-light-complete.png) | [Тём.](data/proposal-webkit-393-dark-natural.png) / [Св.](data/proposal-webkit-393-light-natural.png) | [Тём.](data/proposal-webkit-393-dark-history.png) / [Св.](data/proposal-webkit-393-light-history.png) |
| WebKit · 430 | [Тём.](data/proposal-webkit-430-dark-goals.png) / [Св.](data/proposal-webkit-430-light-goals.png) | [Тём.](data/proposal-webkit-430-dark-complete.png) / [Св.](data/proposal-webkit-430-light-complete.png) | [Тём.](data/proposal-webkit-430-dark-natural.png) / [Св.](data/proposal-webkit-430-light-natural.png) | [Тём.](data/proposal-webkit-430-dark-history.png) / [Св.](data/proposal-webkit-430-light-history.png) |
| WebKit · 820 | [Тём.](data/proposal-webkit-820-dark-goals.png) / [Св.](data/proposal-webkit-820-light-goals.png) | [Тём.](data/proposal-webkit-820-dark-complete.png) / [Св.](data/proposal-webkit-820-light-complete.png) | [Тём.](data/proposal-webkit-820-dark-natural.png) / [Св.](data/proposal-webkit-820-light-natural.png) | [Тём.](data/proposal-webkit-820-dark-history.png) / [Св.](data/proposal-webkit-820-light-history.png) |
| WebKit · 1440 | [Тём.](data/proposal-webkit-1440-dark-goals.png) / [Св.](data/proposal-webkit-1440-light-goals.png) | [Тём.](data/proposal-webkit-1440-dark-complete.png) / [Св.](data/proposal-webkit-1440-light-complete.png) | [Тём.](data/proposal-webkit-1440-dark-natural.png) / [Св.](data/proposal-webkit-1440-light-natural.png) | [Тём.](data/proposal-webkit-1440-dark-history.png) / [Св.](data/proposal-webkit-1440-light-history.png) |

## Граница решения

Для одобрения всего предложения достаточно ответа **«Принимаю макет 06.1»**. Решение распространяется на согласованную композицию и разрешает перейти к этапу B. После реализации потребуются отдельное сравнение с работающим приложением, визуальная приёмка, разрешения на интеграцию и выпуск. Этот пакет не подтверждает приёмку DEV или готовность производства.

## Автономные файлы

- UX06.zip · `f164d2248eff7ceaf66285c5b024bc6e1c52095b008b5b35f635ccb17ac1b419`
- index.html · `d989209cdaa17734f9157fff46c73993635dbb46ea65a8d18416e7206d63f641`
