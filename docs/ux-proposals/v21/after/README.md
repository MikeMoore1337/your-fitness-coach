# Питание V21 · проверка реализации

[Задача #1742](https://github.com/MikeMoore1337/your-fitness-coach/issues/1742) · [Согласованный макет](../README.md) · [Открыть галерею после скачивания](index.html)

Снимки сделаны в локальной сборке React с тестовыми ответами API. Это отдельные примеры с вымышленными данными. Для проверки навигации откройте первую строку. На снимках отдельных блоков нижнее меню скрыто на время захвата, чтобы не перекрывать содержимое. Узкую ширину 320 пикселей проверили дополнительно. Настоящий iPhone, Telegram на устройстве и Windows DEV требуют отдельной проверки.

### Снимки

В каждой ячейке первая ссылка открывает тёмную тему, вторая — светлую. Мобильное окно 393 × 852, настольное 1280 × 960.

| Сценарий | Chromium · 393 | Chromium · 1280 | WebKit · 393 | WebKit · 1280 |
| --- | --- | --- | --- | --- |
| Дневник и быстрые действия | [Тёмная](chromium-dark-393-navigation.png) · [Светлая](chromium-light-393-navigation.png) | [Тёмная](chromium-dark-1280-navigation.png) · [Светлая](chromium-light-1280-navigation.png) | [Тёмная](webkit-dark-393-navigation.png) · [Светлая](webkit-light-393-navigation.png) | [Тёмная](webkit-dark-1280-navigation.png) · [Светлая](webkit-light-1280-navigation.png) |
| Дневной план | [Тёмная](chromium-dark-393-plan.png) · [Светлая](chromium-light-393-plan.png) | [Тёмная](chromium-dark-1280-plan.png) · [Светлая](chromium-light-1280-plan.png) | [Тёмная](webkit-dark-393-plan.png) · [Светлая](webkit-light-393-plan.png) | [Тёмная](webkit-dark-1280-plan.png) · [Светлая](webkit-light-1280-plan.png) |
| Будущий день | [Тёмная](chromium-dark-393-future.png) · [Светлая](chromium-light-393-future.png) | [Тёмная](chromium-dark-1280-future.png) · [Светлая](chromium-light-1280-future.png) | [Тёмная](webkit-dark-393-future.png) · [Светлая](webkit-light-393-future.png) | [Тёмная](webkit-dark-1280-future.png) · [Светлая](webkit-light-1280-future.png) |
| Порция перед подтверждением | [Тёмная](chromium-dark-393-amount.png) · [Светлая](chromium-light-393-amount.png) | [Тёмная](chromium-dark-1280-amount.png) · [Светлая](chromium-light-1280-amount.png) | [Тёмная](webkit-dark-393-amount.png) · [Светлая](webkit-light-393-amount.png) | [Тёмная](webkit-dark-1280-amount.png) · [Светлая](webkit-light-1280-amount.png) |
| Часть завтрака съедена | [Тёмная](chromium-dark-393-partial.png) · [Светлая](chromium-light-393-partial.png) | [Тёмная](chromium-dark-1280-partial.png) · [Светлая](chromium-light-1280-partial.png) | [Тёмная](webkit-dark-393-partial.png) · [Светлая](webkit-light-393-partial.png) | [Тёмная](webkit-dark-1280-partial.png) · [Светлая](webkit-light-1280-partial.png) |
| План и факт в дневнике | [Тёмная](chromium-dark-393-diary.png) · [Светлая](chromium-light-393-diary.png) | [Тёмная](chromium-dark-1280-diary.png) · [Светлая](chromium-light-1280-diary.png) | [Тёмная](webkit-dark-393-diary.png) · [Светлая](webkit-light-393-diary.png) | [Тёмная](webkit-dark-1280-diary.png) · [Светлая](webkit-light-1280-diary.png) |
| Неделя и выбранные приёмы | [Тёмная](chromium-dark-393-week.png) · [Светлая](chromium-light-393-week.png) | [Тёмная](chromium-dark-1280-week.png) · [Светлая](chromium-light-1280-week.png) | [Тёмная](webkit-dark-393-week.png) · [Светлая](webkit-light-393-week.png) | [Тёмная](webkit-dark-1280-week.png) · [Светлая](webkit-light-1280-week.png) |
| Предпросмотр совпадений | [Тёмная](chromium-dark-393-copy.png) · [Светлая](chromium-light-393-copy.png) | [Тёмная](chromium-dark-1280-copy.png) · [Светлая](chromium-light-1280-copy.png) | [Тёмная](webkit-dark-393-copy.png) · [Светлая](webkit-light-393-copy.png) | [Тёмная](webkit-dark-1280-copy.png) · [Светлая](webkit-light-1280-copy.png) |
| Создание партии | [Тёмная](chromium-dark-393-batch.png) · [Светлая](chromium-light-393-batch.png) | [Тёмная](chromium-dark-1280-batch.png) · [Светлая](chromium-light-1280-batch.png) | [Тёмная](webkit-dark-393-batch.png) · [Светлая](webkit-light-393-batch.png) | [Тёмная](webkit-dark-1280-batch.png) · [Светлая](webkit-light-1280-batch.png) |
| Выход и остаток блюда | [Тёмная](chromium-dark-393-recipe.png) · [Светлая](chromium-light-393-recipe.png) | [Тёмная](chromium-dark-1280-recipe.png) · [Светлая](chromium-light-1280-recipe.png) | [Тёмная](webkit-dark-393-recipe.png) · [Светлая](webkit-light-393-recipe.png) | [Тёмная](webkit-dark-1280-recipe.png) · [Светлая](webkit-light-1280-recipe.png) |
| Порция готового блюда | [Тёмная](chromium-dark-393-portion.png) · [Светлая](chromium-light-393-portion.png) | [Тёмная](chromium-dark-1280-portion.png) · [Светлая](chromium-light-1280-portion.png) | [Тёмная](webkit-dark-393-portion.png) · [Светлая](webkit-light-393-portion.png) | [Тёмная](webkit-dark-1280-portion.png) · [Светлая](webkit-light-1280-portion.png) |
| Покупки на несколько дней | [Тёмная](chromium-dark-393-shopping.png) · [Светлая](chromium-light-393-shopping.png) | [Тёмная](chromium-dark-1280-shopping.png) · [Светлая](chromium-light-1280-shopping.png) | [Тёмная](webkit-dark-393-shopping.png) · [Светлая](webkit-light-393-shopping.png) | [Тёмная](webkit-dark-1280-shopping.png) · [Светлая](webkit-light-1280-shopping.png) |
| Подбор по факту дня | [Тёмная](chromium-dark-393-macro.png) · [Светлая](chromium-light-393-macro.png) | [Тёмная](chromium-dark-1280-macro.png) · [Светлая](chromium-light-1280-macro.png) | [Тёмная](webkit-dark-393-macro.png) · [Светлая](webkit-light-393-macro.png) | [Тёмная](webkit-dark-1280-macro.png) · [Светлая](webkit-light-1280-macro.png) |
| Назначение тренером | [Тёмная](chromium-dark-393-coach.png) · [Светлая](chromium-light-393-coach.png) | [Тёмная](chromium-dark-1280-coach.png) · [Светлая](chromium-light-1280-coach.png) | [Тёмная](webkit-dark-393-coach.png) · [Светлая](webkit-light-393-coach.png) | [Тёмная](webkit-dark-1280-coach.png) · [Светлая](webkit-light-1280-coach.png) |
| Решение клиента | [Тёмная](chromium-dark-393-client.png) · [Светлая](chromium-light-393-client.png) | [Тёмная](chromium-dark-1280-client.png) · [Светлая](chromium-light-1280-client.png) | [Тёмная](webkit-dark-393-client.png) · [Светлая](webkit-light-393-client.png) | [Тёмная](webkit-dark-1280-client.png) · [Светлая](webkit-light-1280-client.png) |

### Что проверить на iPhone и компьютере

| Задача и PR | Действия | Ожидаемый результат |
| --- | --- | --- |
| #1743 · #1791 и #1795 | Откройте «Питание», проверьте быстрый ввод. Запланируйте 200 г, запишите 150 г, повторите после обрыва связи. | В плане 200 г, в дневнике одна порция 150 г. Отмена требует подтверждения. |
| #1744 · #1796 | Скопируйте два приёма за неделю с переходом между месяцами. На занятой дате сначала отмените, затем пропустите совпадения. | До подтверждения записей нет. Личные позиции и факт сохраняются. |
| #1745 · #1793 | Создайте партию из 300 г сухого продукта с выходом 840 г. Выберите 210 г. | Порция соответствует 75 г исходного продукта. После записи останется 630 г. |
| #1746 · #1797 | Запланируйте 80, 100 и 70 г риса на три дня. Отметьте покупку и обновите список. | Всего 250 г. Неизменившаяся позиция остаётся отмеченной. Факт не меняется. |
| #1747 · #1794 | Подберите пару, исключите один ингредиент и повторите. Выберите добавление в план. | Исключённый продукт не входит в предложения. Проверка не записывает еду в дневник. |
| #1748 · #1798 | Назначьте будущий день, замените ожидающую версию, проверьте отзыв и ответ клиента. | Решение принимает клиент. Отозванную версию применить нельзя. Факт остаётся за клиентом. |

Проверьте обе темы, нижнее меню, прокрутку с открытой клавиатурой, увеличение текста и возврат из карточки без потери даты. Отметьте экран, браузер и действие, если что-то мешает.

### Границы проверки

В приложении сохранены существующие формы дневника, рецептов и предложений тренера. Сравните их с макетом, особенно расположение кнопок, ввод другой порции и выбор дня тренером. Подбор сравнивает исходные порции и пары. Количество можно изменить перед записью. Тренер передаёт продукты общего каталога из своего плана, включая состав доступных рецептов. Отозвать можно предложение до ответа клиента.

Локальная сборка `1c5da20dfe7a84581d01c4eebec0537d6257ebfc` собрана из рабочих веток на базе `7527d21482185ee70f29c957eab51d70fcbd3ced`. Код этой сборки не установлен в DEV или production. Снимки подтверждают отображение интерфейса. Запись и расчёты проверены отдельно тестами API с PostgreSQL.

| PR | Версия для снимков |
| --- | --- |
| [#1795](https://github.com/MikeMoore1337/your-fitness-coach/pull/1795) | [5f3d8d4f89ced7561cd48bb30a9bc5fd7c0203fb](https://github.com/MikeMoore1337/your-fitness-coach/commit/5f3d8d4f89ced7561cd48bb30a9bc5fd7c0203fb) |
| [#1796](https://github.com/MikeMoore1337/your-fitness-coach/pull/1796) | [4867ee815e6ae99ba9ee421b3d12cbe497b5cecc](https://github.com/MikeMoore1337/your-fitness-coach/commit/4867ee815e6ae99ba9ee421b3d12cbe497b5cecc) |
| [#1793](https://github.com/MikeMoore1337/your-fitness-coach/pull/1793) | [586bc32d9f4558ff50eb15afa4efc79bacc55ca5](https://github.com/MikeMoore1337/your-fitness-coach/commit/586bc32d9f4558ff50eb15afa4efc79bacc55ca5) |
| [#1797](https://github.com/MikeMoore1337/your-fitness-coach/pull/1797) | [00751e7808d79c63a9d25b670b477e2e0c735bd7](https://github.com/MikeMoore1337/your-fitness-coach/commit/00751e7808d79c63a9d25b670b477e2e0c735bd7) |
| [#1794](https://github.com/MikeMoore1337/your-fitness-coach/pull/1794) | [6b181d5a541c394c3eeed9d7991f02f0174ccad6](https://github.com/MikeMoore1337/your-fitness-coach/commit/6b181d5a541c394c3eeed9d7991f02f0174ccad6) |
| [#1798](https://github.com/MikeMoore1337/your-fitness-coach/pull/1798) | [143c246b6865cf53e39777824bd7f31dacca8ed3](https://github.com/MikeMoore1337/your-fitness-coach/commit/143c246b6865cf53e39777824bd7f31dacca8ed3) |
