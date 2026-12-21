# #1678 · Интервальное кардио после реализации

Снимки компонента из сборки приложения. Тестовые данные и имитация Telegram, без реального устройства. Web — 1440 × 900, Telegram — 390 × 844. Три круга бега. Длительности работы и отдыха задаются до старта. Для проверки повтора тестовый API возвращает ошибку, после чего запрос повторяется с прежним идентификатором и фактическими секундами. Журнал и отдых сняты в разных запусках.

| Браузер | Среда | Тема | Настройка | Работа | Отдых | Пауза | Ошибка | Журнал |
|---|---|---|---|---|---|---|---|---|
| chromium | Web | dark | [PNG](dark-Web-chromium-setup.png) | [PNG](dark-Web-chromium-work.png) | [PNG](dark-Web-chromium-rest.png) | [PNG](dark-Web-chromium-paused.png) | [PNG](dark-Web-chromium-retry.png) | [PNG](dark-Web-chromium-logged.png) |
| chromium | Web | light | [PNG](light-Web-chromium-setup.png) | [PNG](light-Web-chromium-work.png) | [PNG](light-Web-chromium-rest.png) | [PNG](light-Web-chromium-paused.png) | [PNG](light-Web-chromium-retry.png) | [PNG](light-Web-chromium-logged.png) |
| chromium | Telegram | dark | [PNG](dark-Telegram-chromium-setup.png) | [PNG](dark-Telegram-chromium-work.png) | [PNG](dark-Telegram-chromium-rest.png) | [PNG](dark-Telegram-chromium-paused.png) | [PNG](dark-Telegram-chromium-retry.png) | [PNG](dark-Telegram-chromium-logged.png) |
| chromium | Telegram | light | [PNG](light-Telegram-chromium-setup.png) | [PNG](light-Telegram-chromium-work.png) | [PNG](light-Telegram-chromium-rest.png) | [PNG](light-Telegram-chromium-paused.png) | [PNG](light-Telegram-chromium-retry.png) | [PNG](light-Telegram-chromium-logged.png) |
| webkit | Web | dark | [PNG](dark-Web-webkit-setup.png) | [PNG](dark-Web-webkit-work.png) | [PNG](dark-Web-webkit-rest.png) | [PNG](dark-Web-webkit-paused.png) | [PNG](dark-Web-webkit-retry.png) | [PNG](dark-Web-webkit-logged.png) |
| webkit | Web | light | [PNG](light-Web-webkit-setup.png) | [PNG](light-Web-webkit-work.png) | [PNG](light-Web-webkit-rest.png) | [PNG](light-Web-webkit-paused.png) | [PNG](light-Web-webkit-retry.png) | [PNG](light-Web-webkit-logged.png) |
| webkit | Telegram | dark | [PNG](dark-Telegram-webkit-setup.png) | [PNG](dark-Telegram-webkit-work.png) | [PNG](dark-Telegram-webkit-rest.png) | [PNG](dark-Telegram-webkit-paused.png) | [PNG](dark-Telegram-webkit-retry.png) | [PNG](dark-Telegram-webkit-logged.png) |
| webkit | Telegram | light | [PNG](light-Telegram-webkit-setup.png) | [PNG](light-Telegram-webkit-work.png) | [PNG](light-Telegram-webkit-rest.png) | [PNG](light-Telegram-webkit-paused.png) | [PNG](light-Telegram-webkit-retry.png) | [PNG](light-Telegram-webkit-logged.png) |
