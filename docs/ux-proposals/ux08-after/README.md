# Пакет 08 · Дневник и недельный обзор на DEV

[Все 432 кадров](GALLERY.md) · [Проверки, определения и ограничения](QA.md) · [Принятый макет 08.1](https://github.com/MikeMoore1337/your-fitness-coach/blob/84b81ee83eafc9fd01c0052dea03a86cea4385d5/docs/ux-proposals/ux08-v1/README.md) · [Принятый вывод по форме](https://github.com/MikeMoore1337/your-fitness-coach/blob/a757aa7eb67e3913398a9b270b31411ed17aa8fe/docs/ux-proposals/ux08-research/README.md)

[Реализация #1917](https://github.com/MikeMoore1337/your-fitness-coach/pull/1917) вошла в [dev e48a21edb](https://github.com/MikeMoore1337/your-fitness-coach/commit/e48a21edb0ea1472d2dcc5ec55b4a39e68554e88). Проверены [CI ветки PR](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/52727035142) и [CI после слияния в dev](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/52728983771). [Установленная версия](data/version.json) сверена с локальной веткой Windows DEV, запущенным контейнером и результатом обновления. Переход в master и выпуск в production не выполнялись.

## Что оценить

1. [#1874](https://github.com/MikeMoore1337/your-fitness-coach/issues/1874). В дневнике рядом с КБЖУ видно, каких данных не хватает и какие значения попадут в средние. Проверьте переход от подсказки к перекусу, возврат к статусу и выбор отметки дня. «Добавить еду» осталось перед сводкой.
2. [#1876](https://github.com/MikeMoore1337/your-fitness-coach/issues/1876). Сравните результат раннего завершения у клиента и тренера. Видно одно завершённое занятие из одного, два выполненных подхода из 21 и 15 повторений. Откройте [подходы клиента](frames/client-detail-chromium-393-dark.png) и [подходы у тренера](frames/coach-sets-webkit-393-light.png) и проверьте, понятно ли пояснение про остальные 19 подходов. Отдельно показан случай без плана.
3. Оцените читаемость в обеих темах на телефоне и ПК, включая пустые состояния, ошибки и недоступную ссылку. Нужна единая визуальная приёмка реализации для двух задач. Решение о выпуске остаётся отдельным.

### Дневник · Chromium, 393×852

| До подтверждения | Переход к перекусу | После подтверждения |
|---|---|---|
| ![Частичные данные](frames/diary-partial-chromium-393-dark.png) | ![Выбранная запись](frames/diary-entry-chromium-393-dark.png) | ![В средних только известные показатели](frames/diary-confirmed-chromium-393-dark.png) |

### Неделя · WebKit, 393×852

| Клиент | Тренер | Нет доступа |
|---|---|---|
| ![Завершено досрочно](frames/client-early-webkit-393-light.png) | ![Те же подходы у тренера](frames/coach-early-webkit-393-light.png) | ![Недоступная ссылка](frames/coach-denied-webkit-393-light.png) |

## До и после

Полные кадры сняты в браузерах на двух версиях образа Windows DEV с изолированной базой. На общем стенде данные пользователей не меняли. Для него опубликованы только фрагменты статуса и [замеры трёх экранов](data/installed.json). В таблице показан дневник с неполным перекусом и одна и та же тренировка у клиента и его тренера. Для дневника исходный кадр дан на всю высоту страницы.

| Экран | Размер | Браузер | До | После |
|---|---|---|---|---|
| Дневник | 393×852 | Chromium | [Тёмная](../ux08-v1/before/nutrition-chromium-393-dark-full.png) · [Светлая](../ux08-v1/before/nutrition-chromium-393-light-full.png) | [Тёмная](frames/diary-partial-chromium-393-dark.png) · [Светлая](frames/diary-partial-chromium-393-light.png) |
| Дневник | 1440×900 | Chromium | [Тёмная](../ux08-v1/before/nutrition-chromium-1440-dark-full.png) · [Светлая](../ux08-v1/before/nutrition-chromium-1440-light-full.png) | [Тёмная](frames/diary-partial-chromium-1440-dark.png) · [Светлая](frames/diary-partial-chromium-1440-light.png) |
| Дневник | 393×852 | WebKit | [Тёмная](../ux08-v1/before/nutrition-webkit-393-dark-full.png) · [Светлая](../ux08-v1/before/nutrition-webkit-393-light-full.png) | [Тёмная](frames/diary-partial-webkit-393-dark.png) · [Светлая](frames/diary-partial-webkit-393-light.png) |
| Дневник | 1440×900 | WebKit | [Тёмная](../ux08-v1/before/nutrition-webkit-1440-dark-full.png) · [Светлая](../ux08-v1/before/nutrition-webkit-1440-light-full.png) | [Тёмная](frames/diary-partial-webkit-1440-dark.png) · [Светлая](frames/diary-partial-webkit-1440-light.png) |
| Клиент | 393×852 | Chromium | [Тёмная](../ux08-v1/before/client-chromium-393-dark.png) · [Светлая](../ux08-v1/before/client-chromium-393-light.png) | [Тёмная](frames/client-early-chromium-393-dark.png) · [Светлая](frames/client-early-chromium-393-light.png) |
| Клиент | 1440×900 | Chromium | [Тёмная](../ux08-v1/before/client-chromium-1440-dark.png) · [Светлая](../ux08-v1/before/client-chromium-1440-light.png) | [Тёмная](frames/client-early-chromium-1440-dark.png) · [Светлая](frames/client-early-chromium-1440-light.png) |
| Клиент | 393×852 | WebKit | [Тёмная](../ux08-v1/before/client-webkit-393-dark.png) · [Светлая](../ux08-v1/before/client-webkit-393-light.png) | [Тёмная](frames/client-early-webkit-393-dark.png) · [Светлая](frames/client-early-webkit-393-light.png) |
| Клиент | 1440×900 | WebKit | [Тёмная](../ux08-v1/before/client-webkit-1440-dark.png) · [Светлая](../ux08-v1/before/client-webkit-1440-light.png) | [Тёмная](frames/client-early-webkit-1440-dark.png) · [Светлая](frames/client-early-webkit-1440-light.png) |
| Тренер | 393×852 | Chromium | [Тёмная](../ux08-v1/before/coach-chromium-393-dark.png) · [Светлая](../ux08-v1/before/coach-chromium-393-light.png) | [Тёмная](frames/coach-early-chromium-393-dark.png) · [Светлая](frames/coach-early-chromium-393-light.png) |
| Тренер | 1440×900 | Chromium | [Тёмная](../ux08-v1/before/coach-chromium-1440-dark.png) · [Светлая](../ux08-v1/before/coach-chromium-1440-light.png) | [Тёмная](frames/coach-early-chromium-1440-dark.png) · [Светлая](frames/coach-early-chromium-1440-light.png) |
| Тренер | 393×852 | WebKit | [Тёмная](../ux08-v1/before/coach-webkit-393-dark.png) · [Светлая](../ux08-v1/before/coach-webkit-393-light.png) | [Тёмная](frames/coach-early-webkit-393-dark.png) · [Светлая](frames/coach-early-webkit-393-light.png) |
| Тренер | 1440×900 | WebKit | [Тёмная](../ux08-v1/before/coach-webkit-1440-dark.png) · [Светлая](../ux08-v1/before/coach-webkit-1440-light.png) | [Тёмная](frames/coach-early-webkit-1440-dark.png) · [Светлая](frames/coach-early-webkit-1440-light.png) |

## Насколько ближе стал статус

Координата верхней границы текста в пикселях CSS от начала документа после загрузки шрифтов. Сравнение в тёмной теме, [исходные замеры](https://github.com/MikeMoore1337/your-fitness-coach/blob/84b81ee83eafc9fd01c0052dea03a86cea4385d5/docs/ux-proposals/ux08-v1/before/before.json), [после на копии](data/matrix.json). Общий стенд и отдельный набор данных сопоставлены каждый со своей исходной точкой. Показания исходного аудита не подставлялись.

| Среда | Браузер | Размер | Статус до → после | КБЖУ после | «Добавить еду» до → после |
|---|---|---|---|---|---|
| Копия, перекус | Chromium | 393×852 | 1725 → **495** | 436 | 319 → 319 |
| Копия, перекус | Chromium | 1440×900 | 1662 → **497** | 438 | 172 → 172 |
| Копия, перекус | WebKit | 393×852 | 1725 → **495** | 436 | 319 → 319 |
| Копия, перекус | WebKit | 1440×900 | 1662 → **497** | 438 | 172 → 172 |
| Общий DEV | Chromium | 393×852 | 1748 → **495** | 436 | 319 → 319 |
| Общий DEV | Chromium | 1440×900 | 1655 → **497** | 438 | 172 → 172 |

## Принятое исследование

По [#1875](https://github.com/MikeMoore1337/your-fitness-coach/issues/1875#issuecomment-8216436845) сохранена форма А с семью полями и начальным фокусом на калориях. 64 из 64 автоматизированных попыток завершились сохранением. Для быстрого перекуса преимущество Б не установлено. Для подробной записи в Б каждый раз понадобилось дополнительное раскрытие. Наблюдений людей нет. Исследование из [#1915](https://github.com/MikeMoore1337/your-fitness-coach/pull/1915) не требует выпуска.
