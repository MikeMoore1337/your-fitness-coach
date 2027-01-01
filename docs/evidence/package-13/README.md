# Пакет 13. Очередь тренера и недельные отчёты

[Эпик #1919](https://github.com/MikeMoore1337/your-fitness-coach/issues/1919) · [Доска разработки](https://github.com/users/MikeMoore1337/projects/1)

Все снимки сделаны на локальном стенде с тестовыми данными, изолированной PostgreSQL 16 и входом через API. Имена вымышлены. Мобильные размеры эмулируют браузер. Проверки на Windows DEV, физическом iPhone, в Telegram и в production требуют отдельного подтверждения.

|Задача|Изменение|Проверенная версия PR|
|---|---|---|
|[#1936](https://github.com/MikeMoore1337/your-fitness-coach/issues/1936)|Переход к конкретной операции|[#1992](https://github.com/MikeMoore1337/your-fitness-coach/pull/1992) · [`9f81d0eef81593f883e14d0e89f2160a99b23428`](https://github.com/MikeMoore1337/your-fitness-coach/commit/9f81d0eef81593f883e14d0e89f2160a99b23428)|
|[#1937](https://github.com/MikeMoore1337/your-fitness-coach/issues/1937)|Число анкет и клиентов|[#1993](https://github.com/MikeMoore1337/your-fitness-coach/pull/1993) · [`246ade24875fa03f90c2af7dd2fd746ef39d2b5d`](https://github.com/MikeMoore1337/your-fitness-coach/commit/246ade24875fa03f90c2af7dd2fd746ef39d2b5d)|
|[#1938](https://github.com/MikeMoore1337/your-fitness-coach/issues/1938)|События и права доступа|[#1994](https://github.com/MikeMoore1337/your-fitness-coach/pull/1994) · [`215382248f632b1f9838588eec00ecad325c168c`](https://github.com/MikeMoore1337/your-fitness-coach/commit/215382248f632b1f9838588eec00ecad325c168c)|
|[#1939](https://github.com/MikeMoore1337/your-fitness-coach/issues/1939)|Сохранённые факты недели|[#1995](https://github.com/MikeMoore1337/your-fitness-coach/pull/1995) · [`1281e3b2ff5998d2527e27184bc017ee868e590d`](https://github.com/MikeMoore1337/your-fitness-coach/commit/1281e3b2ff5998d2527e27184bc017ee868e590d)|

Общая сборка использует `dev` [`f89aac8765a3c06559286042ed7533459f9f5a8d`](https://github.com/MikeMoore1337/your-fitness-coach/commit/f89aac8765a3c06559286042ed7533459f9f5a8d) и четыре указанных изменения. Локальный коммит `bb478b2304e4bc0fe7824bc42bf6b550ef7e622b`, дерево Git `9ff0c26f0c092fdbe1ad0763d1ed5d8534ea06b3`. Это локальная интеграция. Разрешение на слияние или выпуск не предполагается.

## Что оценить

1. Видно ли в очереди, к кому относится запись и что требует проверки. При возврате фокус возвращается к исходной строке.
2. Различимы ли количество анкет и количество клиентов в реестре. После одной проверки осталось 107 анкет у 54 клиентов.
3. Понятно ли, когда можно повторить загрузку, а когда данных нет или доступ закрыт.
4. Видны ли неделя и основное действие. За 30 ноября — 6 декабря выполнено одно занятие из одного, два подхода из 21. Калории указаны за 4 дня, белки за 2, жиры за 3, углеводы за 1 из 7. За 7–13 декабря выполнены 4 подхода из 6, белки указаны за 3 дня из 7. У старого отчёта отсутствующий план обозначен прочерком.

## До изменений

Исходный `dev`. Для сравнения старого отчёта используйте также колонку «Архив» в дополнительных состояниях. Счётчики и набор анкет менялись при подготовке тестовых данных.

|Браузер|Тема|Очередь|Переход к платежу|Старый отчёт|
|---|---|---|---|---|
|Chromium 393×852|Тёмная|[Очередь](before-chromium-393-dark-inbox.png)|[Платёж](before-chromium-393-dark-payment.png)|[Отчёт](before-chromium-393-dark-review.png)|
|Chromium 1440×900|Светлая|[Очередь](before-chromium-1440-light-inbox.png)|[Платёж](before-chromium-1440-light-payment.png)|[Отчёт](before-chromium-1440-light-review.png)|

## После изменений

|Размер|Браузер|Тема|Очередь|Операция|Неделя А|События|
|---|---|---|---|---|---|---|
|375×812|Chromium|Тёмная|[Очередь](final-dark-inbox-chromium-375.png)|[Платёж](final-dark-payment-chromium-375.png)|[Отчёт](final-dark-review-chromium-375.png)|[Лента](final-dark-timeline-chromium-375.png)|
|375×812|Chromium|Светлая|[Очередь](final-light-inbox-chromium-375.png)|[Платёж](final-light-payment-chromium-375.png)|[Отчёт](final-light-review-chromium-375.png)|[Лента](final-light-timeline-chromium-375.png)|
|375×812|WebKit|Тёмная|[Очередь](final-dark-inbox-webkit-375.png)|[Платёж](final-dark-payment-webkit-375.png)|[Отчёт](final-dark-review-webkit-375.png)|[Лента](final-dark-timeline-webkit-375.png)|
|375×812|WebKit|Светлая|[Очередь](final-light-inbox-webkit-375.png)|[Платёж](final-light-payment-webkit-375.png)|[Отчёт](final-light-review-webkit-375.png)|[Лента](final-light-timeline-webkit-375.png)|
|393×852|Chromium|Тёмная|[Очередь](final-dark-inbox-chromium-393.png)|[Платёж](final-dark-payment-chromium-393.png)|[Отчёт](final-dark-review-chromium-393.png)|[Лента](final-dark-timeline-chromium-393.png)|
|393×852|Chromium|Светлая|[Очередь](final-light-inbox-chromium-393.png)|[Платёж](final-light-payment-chromium-393.png)|[Отчёт](final-light-review-chromium-393.png)|[Лента](final-light-timeline-chromium-393.png)|
|393×852|WebKit|Тёмная|[Очередь](final-dark-inbox-webkit-393.png)|[Платёж](final-dark-payment-webkit-393.png)|[Отчёт](final-dark-review-webkit-393.png)|[Лента](final-dark-timeline-webkit-393.png)|
|393×852|WebKit|Светлая|[Очередь](final-light-inbox-webkit-393.png)|[Платёж](final-light-payment-webkit-393.png)|[Отчёт](final-light-review-webkit-393.png)|[Лента](final-light-timeline-webkit-393.png)|
|1440×900|Chromium|Тёмная|[Очередь](final-dark-inbox-chromium-1440.png)|[Платёж](final-dark-payment-chromium-1440.png)|[Отчёт](final-dark-review-chromium-1440.png)|[Лента](final-dark-timeline-chromium-1440.png)|
|1440×900|Chromium|Светлая|[Очередь](final-light-inbox-chromium-1440.png)|[Платёж](final-light-payment-chromium-1440.png)|[Отчёт](final-light-review-chromium-1440.png)|[Лента](final-light-timeline-chromium-1440.png)|
|1440×900|WebKit|Тёмная|[Очередь](final-dark-inbox-webkit-1440.png)|[Платёж](final-dark-payment-webkit-1440.png)|[Отчёт](final-dark-review-webkit-1440.png)|[Лента](final-dark-timeline-webkit-1440.png)|
|1440×900|WebKit|Светлая|[Очередь](final-light-inbox-webkit-1440.png)|[Платёж](final-light-payment-webkit-1440.png)|[Отчёт](final-light-review-webkit-1440.png)|[Лента](final-light-timeline-webkit-1440.png)|
|1920×1080|Chromium|Тёмная|[Очередь](final-dark-inbox-chromium-1920.png)|[Платёж](final-dark-payment-chromium-1920.png)|[Отчёт](final-dark-review-chromium-1920.png)|[Лента](final-dark-timeline-chromium-1920.png)|
|1920×1080|Chromium|Светлая|[Очередь](final-light-inbox-chromium-1920.png)|[Платёж](final-light-payment-chromium-1920.png)|[Отчёт](final-light-review-chromium-1920.png)|[Лента](final-light-timeline-chromium-1920.png)|
|1920×1080|WebKit|Тёмная|[Очередь](final-dark-inbox-webkit-1920.png)|[Платёж](final-dark-payment-webkit-1920.png)|[Отчёт](final-dark-review-webkit-1920.png)|[Лента](final-dark-timeline-webkit-1920.png)|
|1920×1080|WebKit|Светлая|[Очередь](final-light-inbox-webkit-1920.png)|[Платёж](final-light-payment-webkit-1920.png)|[Отчёт](final-light-review-webkit-1920.png)|[Лента](final-light-timeline-webkit-1920.png)|

## Дополнительные состояния

|Браузер|Тема|Счётчики|Ждёт проверки|Старые данные|Нет доступа|Повтор|Недоступная ссылка|
|---|---|---|---|---|---|---|---|
|WebKit 393×852|Тёмная|[Реестр](more-dark-roster-webkit-393.png)|[Неделя Б](more-dark-pending-webkit-393.png)|[Архив](more-dark-legacy-webkit-393.png)|[Нет прав](more-dark-denied-webkit-393.png)|[Сбой](more-dark-retry-webkit-393.png)|[Нет записи](more-dark-unavailable-webkit-393.png)|
|WebKit 393×852|Светлая|[Реестр](more-light-roster-webkit-393.png)|[Неделя Б](more-light-pending-webkit-393.png)|[Архив](more-light-legacy-webkit-393.png)|[Нет прав](more-light-denied-webkit-393.png)|[Сбой](more-light-retry-webkit-393.png)|[Нет записи](more-light-unavailable-webkit-393.png)|
|Chromium 1440×900|Тёмная|[Реестр](more-dark-roster-chromium-1440.png)|[Неделя Б](more-dark-pending-chromium-1440.png)|[Архив](more-dark-legacy-chromium-1440.png)|[Нет прав](more-dark-denied-chromium-1440.png)|[Сбой](more-dark-retry-chromium-1440.png)|[Нет записи](more-dark-unavailable-chromium-1440.png)|
|Chromium 1440×900|Светлая|[Реестр](more-light-roster-chromium-1440.png)|[Неделя Б](more-light-pending-chromium-1440.png)|[Архив](more-light-legacy-chromium-1440.png)|[Нет прав](more-light-denied-chromium-1440.png)|[Сбой](more-light-retry-chromium-1440.png)|[Нет записи](more-light-unavailable-chromium-1440.png)|

## Четыре типа операций

|Браузер|Тема|Задача|Встреча|Пакет|Платёж|
|---|---|---|---|---|---|
|Chromium 393×852|Тёмная|[Задача](operation-chromium-393-task.png)|[Встреча](operation-chromium-393-session.png)|[Пакет](operation-chromium-393-package.png)|[Платёж](operation-chromium-393-payment.png)|
|WebKit 393×852|Тёмная|[Задача](operation-webkit-393-task.png)|[Встреча](operation-webkit-393-session.png)|[Пакет](operation-webkit-393-package.png)|[Платёж](operation-webkit-393-payment.png)|
|Chromium 1440×900|Светлая|[Задача](operation-chromium-1440-task.png)|[Встреча](operation-chromium-1440-session.png)|[Пакет](operation-chromium-1440-package.png)|[Платёж](operation-chromium-1440-payment.png)|
|WebKit 1440×900|Светлая|[Задача](operation-webkit-1440-task.png)|[Встреча](operation-webkit-1440-session.png)|[Пакет](operation-webkit-1440-package.png)|[Платёж](operation-webkit-1440-payment.png)|

## Масштаб браузера 200 %

Chromium, 1440×900. При увеличении ширина области страницы составила 720 CSS-пикселей. Страница прокручивается по вертикали. Фокус доступен с клавиатуры.

|Тема|Очередь|Операция|Неделя|Действие после прокрутки|
|---|---|---|---|---|
|Тёмная|[Очередь](zoom-inbox-dark-chromium-1440.png)|[Платёж](zoom-payment-dark-chromium-1440.png)|[Отчёт](zoom-review-dark-chromium-1440.png)|[Кнопка](zoom-action-dark-chromium-1440.png)|
|Светлая|[Очередь](zoom-inbox-light-chromium-1440.png)|[Платёж](zoom-payment-light-chromium-1440.png)|[Отчёт](zoom-review-light-chromium-1440.png)|[Кнопка](zoom-action-light-chromium-1440.png)|

## Связанные сценарии

При полном отзыве связи [карточка закрывается](relationship-ended-webkit-393.png). В упражнении v6 [сохранены три подхода](v6-saved-chromium-393.png) в двух экземплярах упражнения. [Тренировка завершена](v6-completed-chromium-393.png). [Отчёт тренера](v6-facts-64-chromium-393.png) показывает сохранённые факты периода. Эти дополнительные снимки получены в ходе проверки до заключительных исправлений демо и текста о закрытом доступе.

Для проверки использовались Chromium и WebKit, касания, клавиатура и уменьшение движения. Владельцу предстоит оценить экраны единым комплектом. Согласование безопасности, приёмка на DEV и выпуск остаются отдельными этапами.
