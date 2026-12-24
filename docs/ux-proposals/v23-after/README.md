# Кабинет тренера V23 · проверка интерфейса

[Рабочий PR #1814](https://github.com/MikeMoore1337/your-fitness-coach/pull/1814) · [Этап #1756](https://github.com/MikeMoore1337/your-fitness-coach/issues/1756) · [Согласованный макет](../v23/README.md)

Снимки сделаны в работающем приложении на локальном стенде FastAPI и PostgreSQL 16 с вымышленными клиентами. Окна 393 × 852 и 1440 × 1000. Для проверки частичного результата Playwright заменил ответ второго получателя на HTTP 409. В остальных запросах использовался тестовый сервер. Снимки показывают видимую область после прокрутки к нужному разделу. Проверка на физическом iPhone, приёмка владельцем и выпуск проводятся отдельно.

| Экран | Chromium 393 | Chromium 1440 | WebKit 393 | WebKit 1440 |
| --- | --- | --- | --- | --- |
| Сегодня | [Светлая](chromium-393-light-01-today.png) · [Тёмная](chromium-393-dark-01-today.png) | [Светлая](chromium-1440-light-01-today.png) · [Тёмная](chromium-1440-dark-01-today.png) | [Светлая](webkit-393-light-01-today.png) · [Тёмная](webkit-393-dark-01-today.png) | [Светлая](webkit-1440-light-01-today.png) · [Тёмная](webkit-1440-dark-01-today.png) |
| Центр внимания | [Светлая](chromium-393-light-02-inbox.png) · [Тёмная](chromium-393-dark-02-inbox.png) | [Светлая](chromium-1440-light-02-inbox.png) · [Тёмная](chromium-1440-dark-02-inbox.png) | [Светлая](webkit-393-light-02-inbox.png) · [Тёмная](webkit-393-dark-02-inbox.png) | [Светлая](webkit-1440-light-02-inbox.png) · [Тёмная](webkit-1440-dark-02-inbox.png) |
| Группы и клиенты | [Светлая](chromium-393-light-03-roster.png) · [Тёмная](chromium-393-dark-03-roster.png) | [Светлая](chromium-1440-light-03-roster.png) · [Тёмная](chromium-1440-dark-03-roster.png) | [Светлая](webkit-393-light-03-roster.png) · [Тёмная](webkit-393-dark-03-roster.png) | [Светлая](webkit-1440-light-03-roster.png) · [Тёмная](webkit-1440-dark-03-roster.png) |
| Карточка клиента | [Светлая](chromium-393-light-04-client.png) · [Тёмная](chromium-393-dark-04-client.png) | [Светлая](chromium-1440-light-04-client.png) · [Тёмная](chromium-1440-dark-04-client.png) | [Светлая](webkit-393-light-04-client.png) · [Тёмная](webkit-393-dark-04-client.png) | [Светлая](webkit-1440-light-04-client.png) · [Тёмная](webkit-1440-dark-04-client.png) |
| Состав группы | [Светлая](chromium-393-light-05-edit.png) · [Тёмная](chromium-393-dark-05-edit.png) | [Светлая](chromium-1440-light-05-edit.png) · [Тёмная](chromium-1440-dark-05-edit.png) | [Светлая](webkit-393-light-05-edit.png) · [Тёмная](webkit-393-dark-05-edit.png) | [Светлая](webkit-1440-light-05-edit.png) · [Тёмная](webkit-1440-dark-05-edit.png) |
| Выбор получателей | [Светлая](chromium-393-light-06-selection.png) · [Тёмная](chromium-393-dark-06-selection.png) | [Светлая](chromium-1440-light-06-selection.png) · [Тёмная](chromium-1440-dark-06-selection.png) | [Светлая](webkit-393-light-06-selection.png) · [Тёмная](webkit-393-dark-06-selection.png) | [Светлая](webkit-1440-light-06-selection.png) · [Тёмная](webkit-1440-dark-06-selection.png) |
| Проверка получателей | [Светлая](chromium-393-light-07-preview.png) · [Тёмная](chromium-393-dark-07-preview.png) | [Светлая](chromium-1440-light-07-preview.png) · [Тёмная](chromium-1440-dark-07-preview.png) | [Светлая](webkit-393-light-07-preview.png) · [Тёмная](webkit-393-dark-07-preview.png) | [Светлая](webkit-1440-light-07-preview.png) · [Тёмная](webkit-1440-dark-07-preview.png) |
| Частичный результат | [Светлая](chromium-393-light-08-partial.png) · [Тёмная](chromium-393-dark-08-partial.png) | [Светлая](chromium-1440-light-08-partial.png) · [Тёмная](chromium-1440-dark-08-partial.png) | [Светлая](webkit-393-light-08-partial.png) · [Тёмная](webkit-393-dark-08-partial.png) | [Светлая](webkit-1440-light-08-partial.png) · [Тёмная](webkit-1440-dark-08-partial.png) |
| Шаблоны | [Светлая](chromium-393-light-09-templates.png) · [Тёмная](chromium-393-dark-09-templates.png) | [Светлая](chromium-1440-light-09-templates.png) · [Тёмная](chromium-1440-dark-09-templates.png) | [Светлая](webkit-393-light-09-templates.png) · [Тёмная](webkit-393-dark-09-templates.png) | [Светлая](webkit-1440-light-09-templates.png) · [Тёмная](webkit-1440-dark-09-templates.png) |
| Редактор сообщения | [Светлая](chromium-393-light-10-editor.png) · [Тёмная](chromium-393-dark-10-editor.png) | [Светлая](chromium-1440-light-10-editor.png) · [Тёмная](chromium-1440-dark-10-editor.png) | [Светлая](webkit-393-light-10-editor.png) · [Тёмная](webkit-393-dark-10-editor.png) | [Светлая](webkit-1440-light-10-editor.png) · [Тёмная](webkit-1440-dark-10-editor.png) |
| Календарь | [Светлая](chromium-393-light-11-calendar.png) · [Тёмная](chromium-393-dark-11-calendar.png) | [Светлая](chromium-1440-light-11-calendar.png) · [Тёмная](chromium-1440-dark-11-calendar.png) | [Светлая](webkit-393-light-11-calendar.png) · [Тёмная](webkit-393-dark-11-calendar.png) | [Светлая](webkit-1440-light-11-calendar.png) · [Тёмная](webkit-1440-dark-11-calendar.png) |
| Новый период | [Светлая](chromium-393-light-12-period.png) · [Тёмная](chromium-393-dark-12-period.png) | [Светлая](chromium-1440-light-12-period.png) · [Тёмная](chromium-1440-dark-12-period.png) | [Светлая](webkit-393-light-12-period.png) · [Тёмная](webkit-393-dark-12-period.png) | [Светлая](webkit-1440-light-12-period.png) · [Тёмная](webkit-1440-dark-12-period.png) |
| Оплата | [Светлая](chromium-393-light-13-payment.png) · [Тёмная](chromium-393-dark-13-payment.png) | [Светлая](chromium-1440-light-13-payment.png) · [Тёмная](chromium-1440-dark-13-payment.png) | [Светлая](webkit-393-light-13-payment.png) · [Тёмная](webkit-393-dark-13-payment.png) | [Светлая](webkit-1440-light-13-payment.png) · [Тёмная](webkit-1440-dark-13-payment.png) |
| История оплаты | [Светлая](chromium-393-light-14-history.png) · [Тёмная](chromium-393-dark-14-history.png) | [Светлая](chromium-1440-light-14-history.png) · [Тёмная](chromium-1440-dark-14-history.png) | [Светлая](webkit-393-light-14-history.png) · [Тёмная](webkit-393-dark-14-history.png) | [Светлая](webkit-1440-light-14-history.png) · [Тёмная](webkit-1440-dark-14-history.png) |
| Новый пакет | [Светлая](chromium-393-light-15-package.png) · [Тёмная](chromium-393-dark-15-package.png) | [Светлая](chromium-1440-light-15-package.png) · [Тёмная](chromium-1440-dark-15-package.png) | [Светлая](webkit-393-light-15-package.png) · [Тёмная](webkit-393-dark-15-package.png) | [Светлая](webkit-1440-light-15-package.png) · [Тёмная](webkit-1440-dark-15-package.png) |
| История списаний | [Светлая](chromium-393-light-16-ledger.png) · [Тёмная](chromium-393-dark-16-ledger.png) | [Светлая](chromium-1440-light-16-ledger.png) · [Тёмная](chromium-1440-dark-16-ledger.png) | [Светлая](webkit-393-light-16-ledger.png) · [Тёмная](webkit-393-dark-16-ledger.png) | [Светлая](webkit-1440-light-16-ledger.png) · [Тёмная](webkit-1440-dark-16-ledger.png) |
| Остаток | [Светлая](chromium-393-light-17-balance.png) · [Тёмная](chromium-393-dark-17-balance.png) | [Светлая](chromium-1440-light-17-balance.png) · [Тёмная](chromium-1440-dark-17-balance.png) | [Светлая](webkit-393-light-17-balance.png) · [Тёмная](webkit-393-dark-17-balance.png) | [Светлая](webkit-1440-light-17-balance.png) · [Тёмная](webkit-1440-dark-17-balance.png) |
| Практика | [Светлая](chromium-393-light-18-analytics.png) · [Тёмная](chromium-393-dark-18-analytics.png) | [Светлая](chromium-1440-light-18-analytics.png) · [Тёмная](chromium-1440-dark-18-analytics.png) | [Светлая](webkit-393-light-18-analytics.png) · [Тёмная](webkit-393-dark-18-analytics.png) | [Светлая](webkit-1440-light-18-analytics.png) · [Тёмная](webkit-1440-dark-18-analytics.png) |
| Поступления | [Светлая](chromium-393-light-19-cash.png) · [Тёмная](chromium-393-dark-19-cash.png) | [Светлая](chromium-1440-light-19-cash.png) · [Тёмная](chromium-1440-dark-19-cash.png) | [Светлая](webkit-393-light-19-cash.png) · [Тёмная](webkit-393-dark-19-cash.png) | [Светлая](webkit-1440-light-19-cash.png) · [Тёмная](webkit-1440-dark-19-cash.png) |
| Напоминание | [Светлая](chromium-393-light-20-reminder.png) · [Тёмная](chromium-393-dark-20-reminder.png) | [Светлая](chromium-1440-light-20-reminder.png) · [Тёмная](chromium-1440-dark-20-reminder.png) | [Светлая](webkit-393-light-20-reminder.png) · [Тёмная](webkit-393-dark-20-reminder.png) | [Светлая](webkit-1440-light-20-reminder.png) · [Тёмная](webkit-1440-dark-20-reminder.png) |
| Продление | [Светлая](chromium-393-light-21-renew.png) · [Тёмная](chromium-393-dark-21-renew.png) | [Светлая](chromium-1440-light-21-renew.png) · [Тёмная](chromium-1440-dark-21-renew.png) | [Светлая](webkit-393-light-21-renew.png) · [Тёмная](webkit-393-dark-21-renew.png) | [Светлая](webkit-1440-light-21-renew.png) · [Тёмная](webkit-1440-dark-21-renew.png) |

## Что проверить на iPhone и компьютере

1. Откройте «Сегодня» и центр внимания. Проверьте встречи и сроки. Отметьте сигнал обработанным и обновите страницу.
2. Добавьте клиента в две группы. Выберите обе, проверьте список получателей и создайте задание. У клиента должна быть одна запись.
3. Подготовьте по одному черновику для двух клиентов из шаблона с подстановкой `{Имя}`. Проверьте имя и текст перед подтверждением. Отмените отправку.
4. Оформите сопровождение за 15 000 ₽ и запишите оплату 10 000 ₽. Проверьте остаток 5 000 ₽. Продлите период по новой цене и сверьте исходную запись.
5. Создайте пакет на 12 занятий. Перенос встречи сохраняет остаток. Завершение уменьшает его до 11. Отмена ошибочного завершения возвращает одно занятие.
6. Проверьте поступления за два соседних месяца и отдельно по каждой валюте. Смените аккаунт и убедитесь, что данные предыдущего тренера не видны.

## Как читать суммы

Суммы хранятся в минимальных денежных единицах RUB, EUR и USD. Допустимо от 0,01 до 21 474 836,47 за запись. Лишние десятичные знаки отклоняются. Поступление относится к дате оплаты. Возврат и исправление уменьшают полученную сумму отдельными записями с причиной. Старые оплаты без даты вынесены за пределы итогов диапазона.

Оба дня периода входят в срок. Продление той же услуги начинается на следующий день. Стоимость завершённого периода учитывается по последнему дню, будущие периоды показаны отдельно. Завершение встречи меняет остаток занятий и не создаёт поступления. Списание при неявке требует явного выбора тренера.

## Локальные измерения

На одного клиента создан один период с одной частичной оплатой. Время API приведено в миллисекундах как медиана трёх прогретых запросов. Загрузка кабинета измерена отдельно в Chromium до появления сводки и доступности списка клиентов, с одним периодом у тренера. Время массовой операции включает последовательное создание задания для каждого получателя на локальном сервере.

| Клиенты | Кабинет, мс | Аналитика, мс | Ответ аналитики, байт | Предпросмотр, мс | Задания, с |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 10 | 800 | 22,4 | 4 134 | 12,8 | 0,21 |
| 50 | 781 | 19,5 | 19 329 | 12,9 | 0,99 |
| 100 | 797 | 22,7 | 38 533 | 12,5 | 1,94 |
| 500 | 910 | 49,7 | 191 884 | 18,6 | 10,01 |

Количество SQL-запросов оставалось постоянным для чтения групп (4), клиентов (6), предпросмотра (5) и аналитики (12). Запись заданий выполнялась отдельными транзакциями по 11 запросов на клиента. Это синтетические измерения в ходе разработки. Производительность production не измерялась.
