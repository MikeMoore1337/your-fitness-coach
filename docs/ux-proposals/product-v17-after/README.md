# Product V17 · кабинет тренера

[Эпик #1657](https://github.com/MikeMoore1337/your-fitness-coach/issues/1657) · [Принятые макеты](https://github.com/MikeMoore1337/your-fitness-coach/tree/50a7c8c67898fc0c97cfd5f458d0b9d9a377d244/docs/ux-proposals/product-v17) · [Решения о приватности](https://github.com/MikeMoore1337/your-fitness-coach/issues/1657#issuecomment-7889394419)

Снимки собраны в локальном приложении из пяти веток на базе `55fe88c39`. Playwright открывал сборку Vite с синтетическими ответами API. Все имена и записи вымышлены. Указаны размеры окна в CSS-пикселях. Снимки показывают экран на нужном шаге прокрутки. Проверка на физическом устройстве и установка в Windows DEV остаются отдельными этапами.

## Что проверить

- #1669 · Можно ли понять, кому требуется ответ, и сверить нагрузку до решения? Оба действия сохраняют вес в плане.
- #1670 · Видно ли, для кого можно применить изменения, а кому нужна ручная проверка?
- #1671 · Понятно ли, что останется личным и что получит клиент? Виден ли статус задания после выполнения?
- #1672 · Различимы ли время встречи, статус и личная заметка? Сравните расписание с экраном клиента.
- #1673 · Проверьте имя тренера в отчёте. По умолчанию подписи нет.

## Chromium

|Экран|390 × 844|1440 × 1000|
|---|---|---|
|Центр внимания|[Тёмная](chromium-390-dark-today.jpg) · [Светлая](chromium-390-light-today.jpg)|[Тёмная](chromium-1440-dark-today.jpg) · [Светлая](chromium-1440-light-today.jpg)|
|Пустой фильтр|[Тёмная](chromium-390-dark-empty.jpg) · [Светлая](chromium-390-light-empty.jpg)|[Тёмная](chromium-1440-dark-empty.jpg) · [Светлая](chromium-1440-light-empty.jpg)|
|Загрузка предложений|[Тёмная](chromium-390-dark-loading.jpg) · [Светлая](chromium-390-light-loading.jpg)|[Тёмная](chromium-1440-dark-loading.jpg) · [Светлая](chromium-1440-light-loading.jpg)|
|Отказ в доступе и повтор|[Тёмная](chromium-390-dark-access.jpg) · [Светлая](chromium-390-light-access.jpg)|[Тёмная](chromium-1440-dark-access.jpg) · [Светлая](chromium-1440-light-access.jpg)|
|Прогрессия и рабочие подходы|[Тёмная](chromium-390-dark-progression.jpg) · [Светлая](chromium-390-light-progression.jpg)|[Тёмная](chromium-1440-dark-progression.jpg) · [Светлая](chromium-1440-light-progression.jpg)|
|Предпросмотр для группы|[Тёмная](chromium-390-dark-assignment.jpg) · [Светлая](chromium-390-light-assignment.jpg)|[Тёмная](chromium-1440-dark-assignment.jpg) · [Светлая](chromium-1440-light-assignment.jpg)|
|Личная запись тренера|[Тёмная](chromium-390-dark-private.jpg) · [Светлая](chromium-390-light-private.jpg)|[Тёмная](chromium-1440-dark-private.jpg) · [Светлая](chromium-1440-light-private.jpg)|
|Ответ клиенту, отправка недоступна без текста|[Тёмная](chromium-390-dark-feedback.jpg) · [Светлая](chromium-390-light-feedback.jpg)|[Тёмная](chromium-1440-dark-feedback.jpg) · [Светлая](chromium-1440-light-feedback.jpg)|
|Задание и встреча у клиента|[Тёмная](chromium-390-dark-client.jpg) · [Светлая](chromium-390-light-client.jpg)|[Тёмная](chromium-1440-dark-client.jpg) · [Светлая](chromium-1440-light-client.jpg)|
|Задание выполнено|[Тёмная](chromium-390-dark-done.jpg) · [Светлая](chromium-390-light-done.jpg)|[Тёмная](chromium-1440-dark-done.jpg) · [Светлая](chromium-1440-light-done.jpg)|
|Расписание тренера|[Тёмная](chromium-390-dark-calendar.jpg) · [Светлая](chromium-390-light-calendar.jpg)|[Тёмная](chromium-1440-dark-calendar.jpg) · [Светлая](chromium-1440-light-calendar.jpg)|
|Перенос и личная заметка|[Тёмная](chromium-390-dark-notes.jpg) · [Светлая](chromium-390-light-notes.jpg)|[Тёмная](chromium-1440-dark-notes.jpg) · [Светлая](chromium-1440-light-notes.jpg)|
|Отчёт с подписью|[Тёмная](chromium-390-dark-report.jpg) · [Светлая](chromium-390-light-report.jpg)|[Тёмная](chromium-1440-dark-report.jpg) · [Светлая](chromium-1440-light-report.jpg)|

## WebKit

|Экран|390 × 844|1440 × 1000|
|---|---|---|
|Центр внимания|[Тёмная](webkit-390-dark-today.jpg) · [Светлая](webkit-390-light-today.jpg)|[Тёмная](webkit-1440-dark-today.jpg) · [Светлая](webkit-1440-light-today.jpg)|
|Пустой фильтр|[Тёмная](webkit-390-dark-empty.jpg) · [Светлая](webkit-390-light-empty.jpg)|[Тёмная](webkit-1440-dark-empty.jpg) · [Светлая](webkit-1440-light-empty.jpg)|
|Загрузка предложений|[Тёмная](webkit-390-dark-loading.jpg) · [Светлая](webkit-390-light-loading.jpg)|[Тёмная](webkit-1440-dark-loading.jpg) · [Светлая](webkit-1440-light-loading.jpg)|
|Отказ в доступе и повтор|[Тёмная](webkit-390-dark-access.jpg) · [Светлая](webkit-390-light-access.jpg)|[Тёмная](webkit-1440-dark-access.jpg) · [Светлая](webkit-1440-light-access.jpg)|
|Прогрессия и рабочие подходы|[Тёмная](webkit-390-dark-progression.jpg) · [Светлая](webkit-390-light-progression.jpg)|[Тёмная](webkit-1440-dark-progression.jpg) · [Светлая](webkit-1440-light-progression.jpg)|
|Предпросмотр для группы|[Тёмная](webkit-390-dark-assignment.jpg) · [Светлая](webkit-390-light-assignment.jpg)|[Тёмная](webkit-1440-dark-assignment.jpg) · [Светлая](webkit-1440-light-assignment.jpg)|
|Личная запись тренера|[Тёмная](webkit-390-dark-private.jpg) · [Светлая](webkit-390-light-private.jpg)|[Тёмная](webkit-1440-dark-private.jpg) · [Светлая](webkit-1440-light-private.jpg)|
|Ответ клиенту, отправка недоступна без текста|[Тёмная](webkit-390-dark-feedback.jpg) · [Светлая](webkit-390-light-feedback.jpg)|[Тёмная](webkit-1440-dark-feedback.jpg) · [Светлая](webkit-1440-light-feedback.jpg)|
|Задание и встреча у клиента|[Тёмная](webkit-390-dark-client.jpg) · [Светлая](webkit-390-light-client.jpg)|[Тёмная](webkit-1440-dark-client.jpg) · [Светлая](webkit-1440-light-client.jpg)|
|Задание выполнено|[Тёмная](webkit-390-dark-done.jpg) · [Светлая](webkit-390-light-done.jpg)|[Тёмная](webkit-1440-dark-done.jpg) · [Светлая](webkit-1440-light-done.jpg)|
|Расписание тренера|[Тёмная](webkit-390-dark-calendar.jpg) · [Светлая](webkit-390-light-calendar.jpg)|[Тёмная](webkit-1440-dark-calendar.jpg) · [Светлая](webkit-1440-light-calendar.jpg)|
|Перенос и личная заметка|[Тёмная](webkit-390-dark-notes.jpg) · [Светлая](webkit-390-light-notes.jpg)|[Тёмная](webkit-1440-dark-notes.jpg) · [Светлая](webkit-1440-light-notes.jpg)|
|Отчёт с подписью|[Тёмная](webkit-390-dark-report.jpg) · [Светлая](webkit-390-light-report.jpg)|[Тёмная](webkit-1440-dark-report.jpg) · [Светлая](webkit-1440-light-report.jpg)|

## Проверка реализации

[Общая сборка](https://github.com/MikeMoore1337/your-fitness-coach/commit/7191caa49317d05fe55bc886008f68ab4520d9ad) объединяет пять веток только для проверки. Фронтенд совпадает с [ревизией съёмки](https://github.com/MikeMoore1337/your-fitness-coach/commit/4f4e8320bc90d33e633ac6e5a09a5e08f9224160). Последние серверные изменения ограничивают доступ к старым ответам и выгрузке. При объединении сохранены оба раздела профиля клиента, обе проверки приватности и тесты отзыва доступа. Типы клиента сверены с OpenAPI.

|Задача и PR|Что проверено|Где воспроизвести|
|---|---|---|
|#1669 · [PR #1713](https://github.com/MikeMoore1337/your-fitness-coach/pull/1713) · [CI](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/50638032157)|Фильтры, переходы, причины сигналов, решение по весу без автоматического изменения, отказ постороннему тренеру. Прогрессия загружается по выбранной активной программе.|[Сигналы](../../../backend/tests/test_coach_attention.py), [прогрессия](../../../backend/tests/test_progression_guidance.py), [интерфейс](../../../frontend/tests/unit/features/coach/CoachInbox.test.tsx)|
|#1670 · [PR #1714](https://github.com/MikeMoore1337/your-fitness-coach/pull/1714) · [CI](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/50637756823)|Выбор клиентов, предпросмотр, несовместимость, частичный результат, повтор с тем же ключом и конфликт при подмене параметров. Изменения относятся к будущим тренировкам.|[Назначения и ревизии](../../../backend/tests/test_coach_program_rollout.py), [группа](../../../frontend/tests/unit/features/coach/CoachProgramOperations.test.tsx)|
|#1671 · [PR #1715](https://github.com/MikeMoore1337/your-fitness-coach/pull/1715) · [CI](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/50648874739)|Итог, приватная запись, явная отправка, отметка выполнения и повтор. После отзыва согласия скрываются ответы, после новой привязки старая история не возвращается. Проверены выгрузка и запрет доставки. Физическая доставка уведомлений не проверялась.|[Доступ и повтор](../../../backend/tests/test_coach_reviews.py), [настройки уведомлений](../../../backend/tests/test_notification_orchestration.py), [профиль](../../../frontend/tests/unit/features/profile/CoachNutritionAccess.test.tsx)|
|#1672 · [PR #1716](https://github.com/MikeMoore1337/your-fitness-coach/pull/1716) · [CI](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/50646770799)|Встречи, перенос, отмена, переходы времени, отвязка, повтор запроса, удаление аккаунта. Клиенту возвращаются идентификатор, время, длительность, формат и статус. Текст личной заметки не включён в эту проекцию, PDF или выгрузку.|[Календарь](../../../backend/tests/test_coach_crm.py), [экспорт](../../../backend/tests/test_account_export.py)|
|#1673 · [PR #1717](https://github.com/MikeMoore1337/your-fitness-coach/pull/1717) · [CI](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/50646034488)|Период, цифры, печать, подпись по выбору, повторная авторизация при скачивании. Имя берётся из профиля тренера. Отзыв связи делает недействительными обе ссылки.|[Сервер](../../../backend/tests/test_progress_reports.py), [браузер и эмуляция Telegram](../../../frontend/tests/e2e/progress-report.spec.ts), [пример PDF без подписи за 30 дней](server-progress-report-days-30.pdf)|

[Сквозной тест API](../../../backend/tests/test_product_v17_flow.py) выполняет приглашение, подтверждение, назначение программы, запись и завершение тренировки, отправку недельного итога, ответ тренера, выполнение задачи и скачивание PDF. Тест использует изолированную базу и локальный клиент FastAPI. Он хранится в ветке проверки, поскольку требует сразу нескольких PR.

На объединённом коде прошли 133 теста SQLite, 58 тестов PostgreSQL 16 после миграций до `0160_client_feedback`, 38 тестов интерфейса, проверка типов, линтер, сборка и проверка размера. Наборы серверных тестов частично совпадают. В браузерах прошли восемь сценариев съёмки и шесть проверок центра внимания и экспорта. Результаты CI отдельных веток приведены в ссылках на запуски. Общая локальная сборка не является установленной версией DEV или production.
