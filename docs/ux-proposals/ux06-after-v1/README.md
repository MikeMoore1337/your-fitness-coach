# Первый план и поиск · Реализация макета 06.1

**На визуальную приёмку владельцу** · 29 декабря 2026 · [Пакет 06 в эпике #1854](https://github.com/MikeMoore1337/your-fitness-coach/issues/1854)

[Принятый макет 06.1](https://github.com/MikeMoore1337/your-fitness-coach/blob/2ad6b89d8c75d697c44ed7616c4e688e0ecaa67e/docs/ux-proposals/ux06-v1/README.md) · [Интерактивный прототип](https://github.com/MikeMoore1337/your-fitness-coach/blob/2ad6b89d8c75d697c44ed7616c4e688e0ecaa67e/docs/ux-proposals/ux06-v1/index.html?raw=1) · [Архив с медиа](https://github.com/MikeMoore1337/your-fitness-coach/blob/2ad6b89d8c75d697c44ed7616c4e688e0ecaa67e/docs/ux-proposals/ux06-v1/UX06.zip?raw=1) · [Результаты A–F и ограничения](QA.md) · [Измерения](measurements.json)

Это работающий React-интерфейс из трёх открытых Draft PR. Проверяли их вместе локально с настоящим API, PostgreSQL 16 и тестовыми учётными записями. Windows DEV по-прежнему на исходной ревизии. Макет принят для разработки. Предстоит отдельное решение о внешнем виде реализации.

| Задача | Изменение | Ветка и проверки |
| --- | --- | --- |
| [#1869](https://github.com/MikeMoore1337/your-fitness-coach/issues/1869) | Первая программа · [Draft PR #1910](https://github.com/MikeMoore1337/your-fitness-coach/pull/1910) | [3ec0dd65](https://github.com/MikeMoore1337/your-fitness-coach/commit/3ec0dd65cd056f05cb55affed784e21bd387ab81) → dev · [checks PASS](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/52561948174/job/162636266941) |
| [#1870](https://github.com/MikeMoore1337/your-fitness-coach/issues/1870) | Поиск и фильтры · [Draft PR #1908](https://github.com/MikeMoore1337/your-fitness-coach/pull/1908) | [45457b25](https://github.com/MikeMoore1337/your-fitness-coach/commit/45457b258dabab090e7344e1877310c4e4f628da) → dev · [checks PASS](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/52569232331/job/162662788493) |
| [#1871](https://github.com/MikeMoore1337/your-fitness-coach/issues/1871) | Миниатюры, техника, прогресс и замены · [Draft PR #1909](https://github.com/MikeMoore1337/your-fitness-coach/pull/1909) | [b9c16752](https://github.com/MikeMoore1337/your-fitness-coach/commit/b9c1675219cd43267b0cb309ada37546dc36ed56) → dev · [checks PASS](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/52569306443/job/162663540012) |

## Что оценить

1. **Первый план.** Понятно ли, почему предложена BWF, какое оборудование нужно и когда начнётся первое занятие? Сопоставьте [выбор цели](pairs/chromium-393-dark-goals.png), [состав](pairs/chromium-393-dark-preview.png), [подтверждение](pairs/chromium-393-dark-confirm.png) и [кнопку начала тренировки](pairs/chromium-393-light-start.png).
2. **Поиск.** Удобно ли увидеть активные условия и снять одно из них? Сравните [результаты по фразе](pairs/webkit-393-light-natural.png), [нулевую выдачу](pairs/chromium-393-light-empty.png) и [возврат в черновик](pairs/webkit-1440-light-draft.png).
3. **Упражнение.** Устраивают ли размер иллюстрации, положение вкладок, даты и рабочие подходы? Откройте [технику на телефоне](pairs/chromium-393-dark-bench.png), [историю на ПК](pairs/chromium-1440-dark-history.png) и [варианты замены](pairs/chromium-393-light-alternatives.png).

Решение касается всех трёх задач вместе. Для принятия достаточно фразы **«Принимаю реализацию пакета 06»**. Для корректировок укажите экран, тему и что изменить. Разрешение на слияние, обновление DEV или выпуск этим решением не выдаётся.

## Все экраны

В каждой паре слева показан макет, справа — приложение. Снимки открываются в исходном размере. Отдельные состояния, у которых нет парного кадра макета, показаны самостоятельно. В 06.1 некоторые состояния сохранены только в Chromium. Там, где их сопоставляем с WebKit, указан движок обеих сторон. Серые прямоугольники скрывают лицензированное изображение на опубликованном снимке. В самом приложении оно остаётся видимым. Штатный вариант при отсутствии картинки обозначен «Нет фото».

| Браузер | Телефон, 393 × 852 | ПК, 1440 × 900 | Дополнительные размеры |
| --- | --- | --- | --- |
| Chromium 151.0.7922.34 | [Тёмная](chromium-393-dark.md) · [Светлая](chromium-393-light.md) | [Тёмная](chromium-1440-dark.md) · [Светлая](chromium-1440-light.md) | [360 × 900, светлая](chromium-360-light.md) · [430 × 900, тёмная](chromium-430-dark.md) |
| WebKit 26.5 | [Тёмная](webkit-393-dark.md) · [Светлая](webkit-393-light.md) | [Тёмная](webkit-1440-dark.md) · [Светлая](webkit-1440-light.md) | [360 × 900, светлая](webkit-360-light.md) · [430 × 900, тёмная](webkit-430-dark.md) |

[Масштаб 200% и крупный текст](accessibility.md) · [Исходное приложение и макет](https://github.com/MikeMoore1337/your-fitness-coach/blob/2ad6b89d8c75d697c44ed7616c4e688e0ecaa67e/docs/ux-proposals/ux06-v1/QA.md) · [Ограничения и различия](QA.md#differences)

## Сравнение ключевых экранов

### Совпадение из библиотеки · Chromium, 393 × 852, тёмная тема

![Макет и приложение при подборе программы](pairs/chromium-393-dark-complete.png)

### Вариант на широком экране · WebKit, 1440 × 900, тёмная тема

![Выбор программы на ПК](pairs/webkit-1440-dark-complete.png)

### Обычный поисковый запрос · WebKit, 393 × 852, светлая тема

![Поиск по мышцам и инвентарю](pairs/webkit-393-light-natural.png)

### Техника жима · Chromium, 1440 × 900, светлая тема

![Результаты и карточка упражнения на ПК](pairs/chromium-1440-light-bench.png)

### Рабочие веса и повторы · Chromium, 393 × 852, тёмная тема

![Сравнение истории жима](pairs/chromium-393-dark-history.png)
