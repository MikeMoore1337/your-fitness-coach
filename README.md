<p align="center">
  <a href="https://your-fitness-coach.ru/"><img src="docs/branding/yfc.svg" width="100%" alt="Your Fitness Coach - тренировки и питание"></a>
</p>

<div align="center">

**Your Fitness Coach** объединяет план тренировок, дневник питания и историю результатов. Занимайтесь самостоятельно или вместе с тренером. В браузере и Telegram Mini App доступны одни и те же записи.

[**Открыть приложение**](https://app.your-fitness-coach.ru/) · [Для тренеров](https://your-fitness-coach.ru/for-trainers) · [Упражнения](https://your-fitness-coach.ru/exercises) · [Запуск через Docker](#быстрый-запуск-через-docker)

[![Проверки master](https://github.com/MikeMoore1337/your-fitness-coach/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/MikeMoore1337/your-fitness-coach/actions/workflows/ci.yml)

</div>

## Как проходит тренировка

1. **До занятия** откройте «Сегодня». Проверьте план на день или подберите программу под оборудование и расписание.
2. **В зале** откройте упражнение. В «Технике» можно посмотреть движение и прочитать подсказки. Сравните вес с предыдущим подходом или тренировкой, укажите повторы и запас.
3. **После занятия** посмотрите историю подходов и динамику рабочих весов. В дневнике можно сопоставить результаты с питанием и замерами.

[![Экран «Сегодня» с недельным планом, тренировкой и дневником питания](docs/ux/issue-1930/after-dark-Web-chromium.png)](docs/ux/issue-1930/after-dark-Web-chromium.png)

<details>
<summary>Посмотреть технику и запись подхода на телефоне</summary>

<p align="center">
  <img src="docs/ux/issue-1977/guide-dark-390.png" width="30%" alt="Жим штанги лёжа - демонстрация движения и описание техники">
  <img src="docs/ux/issue-1977/v6/pair-app-dark-390.png" width="59%" alt="Сравнение макета слева и реализации справа при вводе второго подхода">
</p>

На первом снимке открыта техника упражнения. На парном снимке слева макет, справа тестовая сборка. [Все состояния в двух темах](docs/ux/issue-1977/README.md)

</details>

Снимки сделаны в рамках проверок интерфейса на тестовых данных. [Светлая тема на компьютере](docs/ux/issue-1930/after-light-Web-chromium.png)

## Продукт

| Раздел | Что можно сделать |
| --- | --- |
| [Тренировки](https://your-fitness-coach.ru/training) | Выбрать готовую программу, собрать свою, скорректировать занятие и записать фактические подходы. |
| [Питание](https://your-fitness-coach.ru/nutrition) | Рассчитать стартовые ориентиры по калориям и БЖУ, вести дневник и сравнивать его с целью. |
| [Прогресс](https://your-fitness-coach.ru/progress) | Сравнить историю тренировок, веса, повторы и замеры за разные периоды. |
| [Кабинет тренера](https://your-fitness-coach.ru/for-trainers) | Назначать программы связанным клиентам и разбирать доступные тренеру результаты. |
| [База знаний](https://your-fitness-coach.ru/knowledge) | Найти материалы о тренировках и питании и перейти к источникам. |

Калькулятор питания даёт стартовую оценку. Она зависит от исходных данных и не заменяет индивидуальное медицинское назначение.

## Для разработчиков

[Архитектура](#архитектура-репозитория) · [Настройка](#безопасная-локальная-настройка) · [Разработка](#разработка-с-hot-reload) · [Проверки](#проверки) · [Документация](#документация)

### Архитектура репозитория

Браузер и Telegram Mini App используют общий API и одну базу данных. Сервер проверяет права доступа и принадлежность записей.

| Каталог | Назначение |
| --- | --- |
| [frontend](frontend/) | React 19, TypeScript, Vite, TanStack Query, Vitest и Playwright |
| [backend](backend/) | FastAPI, SQLAlchemy, Alembic и фоновые задачи |
| [bot](bot/) | Бот на aiogram, внутренний API и уведомления Telegram |
| [deploy](deploy/) · [scripts](scripts/) | Caddy, проверки, генераторы, резервирование и выпуск |
| [tests](tests/) · [docs](docs/) | Интеграционные тесты и техническая документация |

## Быстрый запуск через Docker

### Требования

Для запуска из чистой копии нужны Git и Docker Engine или Docker Desktop с Compose v2. Контейнеры включают PostgreSQL 16 и приложение. Для разработки вне контейнеров используйте Python 3.14, `uv`, Node.js 24 и npm.

### Безопасная локальная настройка

В Bash из каталога, куда хотите клонировать проект, выполните следующие команды.

```bash
git clone https://github.com/MikeMoore1337/your-fitness-coach.git
cd your-fitness-coach
cp .env.example .env
docker compose config --quiet
docker compose up -d --build backend worker
docker compose ps
```

В PowerShell замените `cp .env.example .env` на `Copy-Item .env.example .env`. Если локальный `.env` уже есть, пропустите копирование. Команда `config --quiet` проверяет настройки без вывода секретов.

После запуска откройте [приложение](http://127.0.0.1:8000/) или [документацию API](http://127.0.0.1:8000/docs). Для диагностики предусмотрены `/health/live` и `/health/ready`. Команда `docker compose down` останавливает сервисы, сохраняя том PostgreSQL.

> [!IMPORTANT]
> Шаблон рассчитан на локальную разработку. В нём включён вход разработчика и выключен опрос Telegram. Перед совместным использованием замените пароли и `SECRET_KEY`. Для бота используйте отдельный тестовый токен и `BOT_POLLING_ENABLED=true`. Не добавляйте `.env`, ключи и дампы в Git.

## Разработка с hot reload

Установите зависимости и запустите только базу данных. Если уже запущена сборка из предыдущего раздела, сначала остановите её, чтобы освободить порт 8000.

```bash
uv sync --locked --extra backend --extra bot --group dev
npm --prefix frontend ci
docker compose up -d db
```

Для сервера на компьютере в `DATABASE_URL` замените имя хоста базы на `127.0.0.1`. Пример соответствует локальному шаблону. Если вы меняли пароль, используйте своё значение в текущем сеансе.

```bash
export DATABASE_URL='postgresql+psycopg://fitminiapp:local-dev-password-change-before-sharing@127.0.0.1:5432/fitminiapp'
(cd backend && ../.venv/bin/python -m alembic upgrade head)
.venv/bin/python -m uvicorn fitminiapp_api.main:app \
  --app-dir backend \
  --reload \
  --host 127.0.0.1 \
  --port 8000
```

В другом терминале запустите `npm --prefix frontend run dev`. Откройте <http://127.0.0.1:5173/>. Vite направляет запросы `/api`, `/health` и запросы материалов упражнений на локальный сервер.

### Локальная разработка на Windows

Для команд в PowerShell используйте `py -3.14`, `.venv\Scripts\python.exe` и `$env:DATABASE_URL = '...'`. Команды Docker Compose и npm те же. В WSL подходят команды Bash.

### Миграции и API types

<details>
<summary>Проверить схему и обновить типы после изменения API</summary>

В Docker примените миграции командой `docker compose run --rm setup`. В локальном окружении проверьте соответствие моделей схеме и при изменении контракта обновите снимок OpenAPI и типы TypeScript.

```bash
(cd backend && ../.venv/bin/python -m alembic check)
npm --prefix frontend run api:types
git diff -- frontend/openapi.json frontend/src/shared/api/schema.d.ts
```

Оба файла хранятся в Git. Изменяйте их вместе с соответствующим контрактом API.

</details>

## Проверки

После установки зависимостей запустите `.venv/bin/python scripts/local_checks.py`. В PowerShell используйте `.\.venv\Scripts\python.exe scripts\local_checks.py`. Скрипт выбирает проверки по изменённым файлам и готовит изолированное окружение. Если задан `TEST_DATABASE_URL`, он должен вести в отдельную тестовую базу.

<details>
<summary>Команды для отдельных компонентов и Telegram Mini App</summary>

```bash
.venv/bin/python scripts/run_pytest.py backend/tests/test_account_lifecycle.py -q
.venv/bin/python scripts/run_pytest.py bot/tests -q
npm --prefix frontend run check
(cd frontend && npx playwright install chromium && npm run e2e:tma-smoke)
.venv/bin/python -m pre_commit run --all-files
docker compose config --quiet
git diff --check
```

Параметр `--full` у `scripts/local_checks.py` расширяет локальную проверку. Обязательный результат `checks` формирует [GitHub Actions](.github/workflows/ci.yml). [Регулярные проверки и отчёты Allure](docs/scheduled-regression-allure.md)

</details>

### Mobile Web и Telegram Mini App

Браузерные тесты проверяют вёрстку, темы, безопасные отступы и работу клавиатуры. Эмуляция адаптера Telegram проверяет обработку событий, включая кнопку возврата. Проверка на Android или iOS требует реального клиента Telegram. [Условия приёмки](docs/mobile-tma-quality-gate.md)

## Документация

- **Предметная область** · [Упражнения](docs/exercise-domain.md) · [Продукты питания](docs/food-domain.md) · [Аналитика тренировок](docs/training-analytics.md)
- **Интерфейс** · [Дизайн приложения](docs/design/design-direction-v2.1.md) · [Публичные материалы и SEO](docs/seo/public-content.md)
- **Участие в проекте** · [Правила репозитория](AGENTS.md) · [Задачи и PR](docs/ISSUE_GOVERNANCE.md) · [Доска разработки](https://github.com/users/MikeMoore1337/projects/1)
- **Эксплуатация** · [Артефакты разработки](docs/artifacts-lifecycle.md) · [Порядок выпуска](docs/deployment.md)

## Production и deployment

Изменения проходят через PR в `dev`. После применимой приёмки отдельный PR переносит их в `master`. [Процесс выпуска](.github/workflows/deploy.yml) определяет, требуется ли обновлять приложение. Изменения только в документации не требуют развёртывания приложения.

Для выпуска приложения используются проверенная ревизия, зафиксированные образы, резервирование, миграции, проверка после обновления и возможность отката. Ручной выпуск и откат требуют решения владельца. Секреты и рабочие резервные копии хранятся за пределами репозитория.
