# Дневник, который можно дополнить

Пакет 10 · [#1919](https://github.com/MikeMoore1337/your-fitness-coach/issues/1919) · 30 декабря 2026 года

## Что проверить на экранах

В дневнике сохранилась прежняя компоновка. У ручной записи появился карандаш. Он открывает четыре поля прямо под записью. Владелец оценивает видимость действия, читаемость неизвестных значений и поведение формы при ошибке. Решение о выпуске принимается отдельно.

| Задача и PR | До | После |
| --- | --- | --- |
| [#1924](https://github.com/MikeMoore1337/your-fitness-coach/issues/1924) · [#1960](https://github.com/MikeMoore1337/your-fitness-coach/pull/1960) | [У перекуса только повтор и удаление](./before-1924.png) · [ПК](./before-1924-desktop.png) | [Карандаш](./chromium-393-dark-partial.png) · [Ввод белка](./chromium-393-dark-editor.png) · [После перезагрузки](./chromium-393-dark-saved.png) |
| [#1925](https://github.com/MikeMoore1337/your-fitness-coach/issues/1925) · [#1959](https://github.com/MikeMoore1337/your-fitness-coach/pull/1959) | [Вперёд с 27 декабря нельзя](./before-1925.png) | [Воскресенье 27-го](./chromium-393-dark-sunday.png) · [Среда 30-го](./chromium-393-dark-return.png) |
| [#1926](https://github.com/MikeMoore1337/your-fitness-coach/issues/1926) · [#1961](https://github.com/MikeMoore1337/your-fitness-coach/pull/1961) | [Ссылка без даты](./before-1926.png) | [Один пропуск](./chromium-1440-light-target.png) · [Выбор дня](./chromium-393-light-target.png) |
| [#1927](https://github.com/MikeMoore1337/your-fitness-coach/issues/1927) · [#1962](https://github.com/MikeMoore1337/your-fitness-coach/pull/1962) | [Сегодня](./before-1927-today-wide.png) · [Дневник](./before-1927-diary.png) · [Кнопка «+»](./before-1927-plus.png) | [Сегодня](./chromium-1440-light-today.png) · [Дневник](./chromium-393-dark-marked.png) · [Смена отметки](./chromium-1440-light-remove.png) |

Сравнение с [исходной версией](https://github.com/MikeMoore1337/your-fitness-coach/commit/bb88fa8c4cb71ed0124af0369c2eed62a88e8c86). Перед исправлением недельного шага старая версия засчитала четверг другой недели. Экран исходной карточки снят после локального исправления навигации по неделям, до исправления недельного шага. Снимки после изменений получены на общей локальной сборке четырёх PR с настоящими FastAPI и PostgreSQL 16. Все аккаунты, названия блюд и числа тестовые. В сборке использованы изменения [дневника](https://github.com/MikeMoore1337/your-fitness-coach/commit/d46eb7d40a30f6887298aa19093da17a94d4ea45), [навигации](https://github.com/MikeMoore1337/your-fitness-coach/commit/68d2aadf98545d22df27f753ba3c0950f1ac592a), [недельного шага](https://github.com/MikeMoore1337/your-fitness-coach/commit/c5ab6de363341a12f3da2516c52f0552a6c344ad) и [отметки дня](https://github.com/MikeMoore1337/your-fitness-coach/commit/e42f9d674fbd4965152a20ccf445c90503a2c802). Состояние общего Windows DEV и проверки GitHub привязаны к ревизиям в обсуждениях задач.

## Перекус и редактор

Из «Сегодня» до первой записи четыре действия в обеих версиях. Открыть «+», выбрать «Еда», ввести 320, сохранить. Ввод числа считается одним действием. Видны семь полей, включая время и источник. Курсор сразу в поле калорий. [До в Chromium](./before-initial-chromium.png) · [До в WebKit](./before-initial-webkit.png). Это автоматизированная проверка пути. Замеров времени с людьми нет.

| Браузер и размер | Тема | Быстрый ввод | Неполная запись | Редактор | Обрыв связи | Конфликт | Сохранено |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Chromium 393 × 852 | Светлая | [320 ккал](./chromium-393-light-quick.png) | [Действия](./chromium-393-light-partial.png) | [24 г](./chromium-393-light-editor.png) | [Повтор](./chromium-393-light-error.png) | [Новая версия](./chromium-393-light-conflict.png) | [Итог](./chromium-393-light-saved.png) |
| Chromium 393 × 852 | Тёмная | [320 ккал](./chromium-393-dark-quick.png) | [Действия](./chromium-393-dark-partial.png) | [24 г](./chromium-393-dark-editor.png) | [Повтор](./chromium-393-dark-error.png) | [Новая версия](./chromium-393-dark-conflict.png) | [Итог](./chromium-393-dark-saved.png) |
| Chromium 1440 × 900 | Светлая | [320 ккал](./chromium-1440-light-quick.png) | [Действия](./chromium-1440-light-partial.png) | [24 г](./chromium-1440-light-editor.png) | [Повтор](./chromium-1440-light-error.png) | [Новая версия](./chromium-1440-light-conflict.png) | [Итог](./chromium-1440-light-saved.png) |
| Chromium 1440 × 900 | Тёмная | [320 ккал](./chromium-1440-dark-quick.png) | [Действия](./chromium-1440-dark-partial.png) | [24 г](./chromium-1440-dark-editor.png) | [Повтор](./chromium-1440-dark-error.png) | [Новая версия](./chromium-1440-dark-conflict.png) | [Итог](./chromium-1440-dark-saved.png) |
| WebKit 393 × 852 | Светлая | [320 ккал](./webkit-393-light-quick.png) | [Действия](./webkit-393-light-partial.png) | [24 г](./webkit-393-light-editor.png) | [Повтор](./webkit-393-light-error.png) | [Новая версия](./webkit-393-light-conflict.png) | [Итог](./webkit-393-light-saved.png) |
| WebKit 393 × 852 | Тёмная | [320 ккал](./webkit-393-dark-quick.png) | [Действия](./webkit-393-dark-partial.png) | [24 г](./webkit-393-dark-editor.png) | [Повтор](./webkit-393-dark-error.png) | [Новая версия](./webkit-393-dark-conflict.png) | [Итог](./webkit-393-dark-saved.png) |
| WebKit 1440 × 900 | Светлая | [320 ккал](./webkit-1440-light-quick.png) | [Действия](./webkit-1440-light-partial.png) | [24 г](./webkit-1440-light-editor.png) | [Повтор](./webkit-1440-light-error.png) | [Новая версия](./webkit-1440-light-conflict.png) | [Итог](./webkit-1440-light-saved.png) |
| WebKit 1440 × 900 | Тёмная | [320 ккал](./webkit-1440-dark-quick.png) | [Действия](./webkit-1440-dark-partial.png) | [24 г](./webkit-1440-dark-editor.png) | [Повтор](./webkit-1440-dark-error.png) | [Новая версия](./webkit-1440-dark-conflict.png) | [Итог](./webkit-1440-dark-saved.png) |

## Даты и отметки

| Браузер и размер | Тема | Прошлая неделя | Возврат | Шаг недели | Пустой день | Сегодня | Дневник | Форма |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Chromium 393 × 852 | Светлая | [27.12](./chromium-393-light-sunday.png) | [30.12](./chromium-393-light-return.png) | [Выбор](./chromium-393-light-target.png) | [Нет еды](./chromium-393-light-empty.png) | [Сегодня](./chromium-393-light-today.png) | [Отметка](./chromium-393-light-marked.png) | [Снятие](./chromium-393-light-remove.png) |
| Chromium 393 × 852 | Тёмная | [27.12](./chromium-393-dark-sunday.png) | [30.12](./chromium-393-dark-return.png) | [Выбор](./chromium-393-dark-target.png) | [Нет еды](./chromium-393-dark-empty.png) | [Сегодня](./chromium-393-dark-today.png) | [Отметка](./chromium-393-dark-marked.png) | [Снятие](./chromium-393-dark-remove.png) |
| Chromium 1440 × 900 | Светлая | [27.12](./chromium-1440-light-sunday.png) | [30.12](./chromium-1440-light-return.png) | [Дата](./chromium-1440-light-target.png) | [Нет еды](./chromium-1440-light-empty.png) | [Сегодня](./chromium-1440-light-today.png) | [Отметка](./chromium-1440-light-marked.png) | [Снятие](./chromium-1440-light-remove.png) |
| Chromium 1440 × 900 | Тёмная | [27.12](./chromium-1440-dark-sunday.png) | [30.12](./chromium-1440-dark-return.png) | [Дата](./chromium-1440-dark-target.png) | [Нет еды](./chromium-1440-dark-empty.png) | [Сегодня](./chromium-1440-dark-today.png) | [Отметка](./chromium-1440-dark-marked.png) | [Снятие](./chromium-1440-dark-remove.png) |
| WebKit 393 × 852 | Светлая | [27.12](./webkit-393-light-sunday.png) | [30.12](./webkit-393-light-return.png) | [Выбор](./webkit-393-light-target.png) | [Нет еды](./webkit-393-light-empty.png) | [Сегодня](./webkit-393-light-today.png) | [Отметка](./webkit-393-light-marked.png) | [Снятие](./webkit-393-light-remove.png) |
| WebKit 393 × 852 | Тёмная | [27.12](./webkit-393-dark-sunday.png) | [30.12](./webkit-393-dark-return.png) | [Выбор](./webkit-393-dark-target.png) | [Нет еды](./webkit-393-dark-empty.png) | [Сегодня](./webkit-393-dark-today.png) | [Отметка](./webkit-393-dark-marked.png) | [Снятие](./webkit-393-dark-remove.png) |
| WebKit 1440 × 900 | Светлая | [27.12](./webkit-1440-light-sunday.png) | [30.12](./webkit-1440-light-return.png) | [Дата](./webkit-1440-light-target.png) | [Нет еды](./webkit-1440-light-empty.png) | [Сегодня](./webkit-1440-light-today.png) | [Отметка](./webkit-1440-light-marked.png) | [Снятие](./webkit-1440-light-remove.png) |
| WebKit 1440 × 900 | Тёмная | [27.12](./webkit-1440-dark-sunday.png) | [30.12](./webkit-1440-dark-return.png) | [Дата](./webkit-1440-dark-target.png) | [Нет еды](./webkit-1440-dark-empty.png) | [Сегодня](./webkit-1440-dark-today.png) | [Отметка](./webkit-1440-dark-marked.png) | [Снятие](./webkit-1440-dark-remove.png) |

## Дополнительные размеры

| Условие | Светлая тема | Тёмная тема |
| --- | --- | --- |
| Chromium 320 × 640 | [Редактор](./chromium-320-light-editor.png) · [Итог](./chromium-320-light-saved.png) | [Редактор](./chromium-320-dark-editor.png) · [Итог](./chromium-320-dark-saved.png) |
| Chromium 1920 × 1080 | [Редактор](./chromium-1920-light-editor.png) · [Итог](./chromium-1920-light-saved.png) | [Редактор](./chromium-1920-dark-editor.png) · [Итог](./chromium-1920-dark-saved.png) |
| WebKit 320 × 640 | [Редактор](./webkit-320-light-editor.png) · [Итог](./webkit-320-light-saved.png) | [Редактор](./webkit-320-dark-editor.png) · [Итог](./webkit-320-dark-saved.png) |
| WebKit 1920 × 1080 | [Редактор](./webkit-1920-light-editor.png) · [Итог](./webkit-1920-light-saved.png) | [Редактор](./webkit-1920-dark-editor.png) · [Итог](./webkit-1920-dark-saved.png) |
| Chromium, масштаб браузера 200%, окно 1440 × 900 | [Редактор](./zoom-200-light.png) | [Редактор](./zoom-200-dark.png) |

## Что сохранилось

- Все 16 сочетаний движка, размера и темы прошли сквозной сценарий с перезагрузкой. При ширине 320 и 393 пикселя эмулировались касания. В Chromium при масштабе 200% ширина области составила 720 CSS-пикселей. Проверки физического устройства и настоящей экранной клавиатуры не проводились.
- В каждом проходе после обрыва связи повтор изменил одну исходную запись. В 16 из 16 случаев сохранился ID, дубликатов не было. Перекус остался на 320 ккал с 24 г белка, жиры и углеводы неизвестны. Вторая запись на 115 ккал содержала 0 г белка. После подтверждения средние за один учтённый день составили 435 ккал и 24 г белка. По жирам и углеводам выборка пустая.
- В восьми дополнительных проверках сохранились время 15:45 и вторая неполная запись. При конфликте приложение сохранило новую версию записи и предупредило об устаревшей правке. Ранее сохранённый ноль остался нулём. Показатели получены на синтетических данных. Данных о частоте исправлений в реальном использовании нет.
- Пропуск привязан к дате. Изменение другой записи и вода его не закрыли. Явная отметка за выбранный день завершила шаг. Снимок обзора не изменился. При отмене отметка осталась. После снятия открылись перекусы за ту же дату, сохранились 350 мл воды и запись соседнего дня.
