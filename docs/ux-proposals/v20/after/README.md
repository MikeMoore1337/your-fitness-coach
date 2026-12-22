# Product V20 · AFTER

[Силовые сценарии #1787](https://github.com/MikeMoore1337/your-fitness-coach/pull/1787) · [Кардио #1788](https://github.com/MikeMoore1337/your-fitness-coach/pull/1788) · [Макеты #1782](https://github.com/MikeMoore1337/your-fitness-coach/pull/1782) · [Этап #1735](https://github.com/MikeMoore1337/your-fitness-coach/issues/1735)

Совместная локальная сборка 659e93d3fe05305f64eaf0ebfe38357beda41a37 из 3cff4db3bb18feb10a49ebdc00321f3e8d7b095e и 2790ab8ba2167d23f6181ea17b1bf129e3459bcd. База dev 18fe7c76dab0edca68c0136ead3c2cebf677fdbd.

Для просмотра скачайте каталог вместе с index.html. В таблице каждый снимок открывается отдельно. Снимки показывают реальные компоненты React на синтетических данных Playwright. В стартовом виде видна вся область браузера, остальные снимки показывают соответствующий компонент. Системные часы, имя упражнения и длительность зависят от сценария. Для проверки записи короткий интервал остановлен вручную. Включено уменьшение движения.

Мобильный WebKit 26.5 с имитацией Telegram — 393 × 852 для силовой тренировки и 393 × 844 для кардио. Настольный Chromium 151.0.7922.34 — 1440 × 900. Нет проверки на физическом устройстве, в настоящем Telegram или в DEV. Сигналы зависят от возможностей браузера. Настройки прогрессии действуют для текущей подсказки, рабочие подходы сверяются с планом. Для сравнения и записи использованы тестовые ответы API.

Проверьте читаемость рекомендации и сравнения, доступность паузы и сохранения, управление шаблонами в обеих темах. Решение о внешнем виде принимается отдельно от выпуска.

| Сценарий | WebKit · тёмная | WebKit · светлая | Chromium · тёмная | Chromium · светлая |
|---|---|---|---|---|
| Силовая тренировка на сегодня | [Снимок](plan-webkit-dark.png) | [Снимок](plan-webkit-light.png) | [Снимок](plan-chromium-dark.png) | [Снимок](plan-chromium-light.png) |
| Рабочий вес и основание рекомендации | [Снимок](guidance-webkit-dark.png) | [Снимок](guidance-webkit-light.png) | [Снимок](guidance-chromium-dark.png) | [Снимок](guidance-chromium-light.png) |
| Способ прогрессии и шаг веса | [Снимок](settings-webkit-dark.png) | [Снимок](settings-webkit-light.png) | [Снимок](settings-chromium-dark.png) | [Снимок](settings-chromium-light.png) |
| Подбор замены | [Снимок](replacement-webkit-dark.png) | [Снимок](replacement-webkit-light.png) | [Снимок](replacement-chromium-dark.png) | [Снимок](replacement-chromium-light.png) |
| Загрузка вариантов | [Снимок](loading-webkit-dark.png) | [Снимок](loading-webkit-light.png) | [Снимок](loading-chromium-dark.png) | [Снимок](loading-chromium-light.png) |
| Нет подходящих замен | [Снимок](empty-webkit-dark.png) | [Снимок](empty-webkit-light.png) | [Снимок](empty-chromium-dark.png) | [Снимок](empty-chromium-light.png) |
| Лимит времени | [Снимок](time-webkit-dark.png) | [Снимок](time-webkit-light.png) | [Снимок](time-chromium-dark.png) | [Снимок](time-chromium-light.png) |
| Недостаточно времени | [Снимок](limit-webkit-dark.png) | [Снимок](limit-webkit-light.png) | [Снимок](limit-chromium-dark.png) | [Снимок](limit-chromium-light.png) |
| Место занятия | [Снимок](place-webkit-dark.png) | [Снимок](place-webkit-light.png) | [Снимок](place-chromium-dark.png) | [Снимок](place-chromium-light.png) |
| Снижение объёма | [Снимок](light-day-webkit-dark.png) | [Снимок](light-day-webkit-light.png) | [Снимок](light-day-chromium-dark.png) | [Снимок](light-day-chromium-light.png) |
| Сравнение с планом | [Снимок](compare-webkit-dark.png) | [Снимок](compare-webkit-light.png) | [Снимок](compare-chromium-dark.png) | [Снимок](compare-chromium-light.png) |
| Возврат к плану | [Снимок](applied-webkit-dark.png) | [Снимок](applied-webkit-light.png) | [Снимок](applied-chromium-dark.png) | [Снимок](applied-chromium-light.png) |
| Настройка интервалов | [Снимок](setup-webkit-dark.png) | [Снимок](setup-webkit-light.png) | [Снимок](setup-chromium-dark.png) | [Снимок](setup-chromium-light.png) |
| Разминка | [Снимок](warmup-webkit-dark.png) | [Снимок](warmup-webkit-light.png) | [Снимок](warmup-chromium-dark.png) | [Снимок](warmup-chromium-light.png) |
| Рабочий отрезок | [Снимок](work-webkit-dark.png) | [Снимок](work-webkit-light.png) | [Снимок](work-chromium-dark.png) | [Снимок](work-chromium-light.png) |
| Отдых | [Снимок](rest-webkit-dark.png) | [Снимок](rest-webkit-light.png) | [Снимок](rest-chromium-dark.png) | [Снимок](rest-chromium-light.png) |
| Пауза | [Снимок](paused-webkit-dark.png) | [Снимок](paused-webkit-light.png) | [Снимок](paused-chromium-dark.png) | [Снимок](paused-chromium-light.png) |
| Восстановление черновика | [Снимок](restored-webkit-dark.png) | [Снимок](restored-webkit-light.png) | [Снимок](restored-chromium-dark.png) | [Снимок](restored-chromium-light.png) |
| Итог до сохранения | [Снимок](summary-webkit-dark.png) | [Снимок](summary-webkit-light.png) | [Снимок](summary-chromium-dark.png) | [Снимок](summary-chromium-light.png) |
| Ошибка записи и повтор | [Снимок](retry-webkit-dark.png) | [Снимок](retry-webkit-light.png) | [Снимок](retry-chromium-dark.png) | [Снимок](retry-chromium-light.png) |
| Запись в истории | [Снимок](logged-webkit-dark.png) | [Снимок](logged-webkit-light.png) | [Снимок](logged-chromium-dark.png) | [Снимок](logged-chromium-light.png) |
| Мои шаблоны | [Снимок](library-webkit-dark.png) | [Снимок](library-webkit-light.png) | [Снимок](library-chromium-dark.png) | [Снимок](library-chromium-light.png) |
| Новый шаблон | [Снимок](create-webkit-dark.png) | [Снимок](create-webkit-light.png) | [Снимок](create-chromium-dark.png) | [Снимок](create-chromium-light.png) |
| Изменение шаблона | [Снимок](edit-webkit-dark.png) | [Снимок](edit-webkit-light.png) | [Снимок](edit-chromium-dark.png) | [Снимок](edit-chromium-light.png) |
| Подтверждение удаления | [Снимок](delete-webkit-dark.png) | [Снимок](delete-webkit-light.png) | [Снимок](delete-chromium-dark.png) | [Снимок](delete-chromium-light.png) |
| Быстрый старт из избранного | [Снимок](favorite-webkit-dark.png) | [Снимок](favorite-webkit-light.png) | [Снимок](favorite-chromium-dark.png) | [Снимок](favorite-chromium-light.png) |
