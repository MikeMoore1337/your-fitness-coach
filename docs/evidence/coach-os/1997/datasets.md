# Данные и повторение

02.01.2027, Europe/Moscow. Отдельная PostgreSQL 16, исходные пользователи DEV 1001, 2001 и 2002. Тренеры 19970000 + ключ набора, eligibility synthetic. Фиксированный порядок создания вместо случайных чисел. ID последовательностей могут отличаться при откате. Между базами сравнивать имена, названия, относительные недели и назначение, внутри одной базы также номера.

| Ключ | В работе | На паузе | Архив | Приглашён | Ждут проверки | Открытые задачи |
|---|---:|---:|---:|---:|---:|---:|
| 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| 3 | 3 | 0 | 0 | 0 | 60 | 60 |
| 10 | 7 | 1 | 1 | 1 | 60 | 60 |
| 30 | 27 | 1 | 1 | 1 | 60 | 60 |
| 100 | 97 | 1 | 1 | 1 | 60 | 60 |
| 22 (исторический контроль) | 3 | 0 | 0 | 0 | 22 | 9 |

Размер означает число людей с учётом приглашения. Растёт список клиентов, число активных программ и нагрузка очереди намеренно постоянны. Рост числа активных клиентов со своими программами этим опытом не измерен. На 10+ добавлены длинное имя, пауза, архив, приглашение, отсутствие доступа к питанию у одного клиента. У него 21 дополнительная анкета вне доступной очереди. У обоих клиентов с именем Илья Мирный нет программ. У Веры Север два назначения из базового каталога (шаблоны 1 и 2), жим (упражнение 1), тренировка завтра. Проверить каталог перед переносом.

У трёх основных клиентов по 21 завершённой неделе, вторая по давности проверена. В контроле 9, 8 и 8 недель. Предыдущий ответ содержит задание. Один связан с подходом, другой отмечен без записи, третий без отметки. Питание 0/7 означает отсутствие записей. У каждого тренера с клиентами три просрочки, встречи сегодня, завтра и через неделю, два пакета, две исходные записи списания, два разных статуса оплаты. Только у контроля два периода с напоминанием. Время встречи сегодня фиксировано на полдень, после полудня она уже прошла. Для сопоставления запускать после 12:00 МСК в пределах одной даты.

Задача без срока **BLOCKED**. В PostgreSQL поле coach_tasks.due_at_utc обязательно. Ограничение ck_feedback_deadline требует срок при наличии заголовка поручения. Обе попытки вставки отклонены и откачены.

## Команды PowerShell 7 из корня

Использовать отдельное чистое рабочее дерево с инструментами PR. В этой серии повторно использован образ работающего DEV с ID sha256:8e9e6cd2949f3d549cd046554caae7a668c74ffd953bb2a37d8bf3705c7de57e. Журнал dev-update, HEAD каталога и образ контейнера сверены. Сам образ не содержит метки git revision. Для пересборки нужен чистый каталог приложения на указанном SHA. Нужны Docker Desktop, Node, зависимости frontend по lock-файлу, Chromium и WebKit Playwright 1.62.1, Python проекта. Пример для свежей БД, без уже запущенного проекта yfc1997. Не использовать .env основного DEV.

~~~powershell
$ErrorActionPreference='Stop'
$env:BASELINE_SHA='28235d757cb14a72797ddd99faa7b827c62fcfd7'
$dir='.artifacts/tasks/1997/temporary'
if (docker ps -a -q --filter label=com.docker.compose.project=yfc1997) { throw 'project exists' }
if (docker volume ls -q --filter label=com.docker.compose.project=yfc1997) { throw 'volume exists' }
if (Test-Path $dir) { throw 'choose fresh output' }
New-Item -ItemType Directory $dir,"$dir/main","$dir/warm"
(Get-Content .env.dev.example) -replace '18080','18551' | ForEach-Object {
  $_ -replace '__GENERATE_\w+__',([guid]::NewGuid().ToString('N')+[guid]::NewGuid().ToString('N'))
} | Set-Content "$dir/env" -Encoding ascii
@"
services:
  backend:
    image: yfc1997-local:baseline
    environment:
      DEV_AUTH_FIXED_ACCOUNTS_ONLY: 'false'
  setup:
    image: yfc1997-local:baseline
    environment:
      DEV_AUTH_FIXED_ACCOUNTS_ONLY: 'false'
"@ | Set-Content "$dir/override.yml"
$args1997=@('-p','yfc1997','--env-file',"$dir/env",'-f','compose.dev.yml','-f',"$dir/override.yml")
$src='D:/Pet-projects/yfc1997-source'
if ((git -C $src rev-parse HEAD) -ne $env:BASELINE_SHA) { throw 'revision' }
docker build --build-arg VITE_PWA_ENABLED=false -f "$src/backend/Dockerfile" -t yfc1997-local:baseline $src
if ($LASTEXITCODE) { throw 'build' }
docker compose @args1997 up -d --no-build --wait
if ($LASTEXITCODE) { throw 'stack' }
$OutputEncoding=[Text.UTF8Encoding]::new($false)
Get-Content backend/tests/seed_coach_baseline.py -Raw -Encoding utf8 | docker exec -i yfc1997-backend-1 python -
if ($LASTEXITCODE) { throw 'seed' }
$e='docs/evidence/coach-os/1997'
Get-Content "$e/control.sql" -Raw | docker exec -i yfc1997-db-1 psql -X -q --csv -v ON_ERROR_STOP=1 -U yfc_dev
node frontend/tests/integration/coach-baseline.cjs "$dir/main"
node frontend/tests/integration/coach-baseline.cjs "$dir/warm" --cache-pair
node frontend/tests/integration/coach-baseline-controls.cjs $dir > "$dir/controls.jsonl"
python -X utf8 scripts/coach_baseline_report.py "$dir/main/baseline.jsonl" > "$dir/matrix.md"
~~~

В конце повторить control.sql и сравнить с [контролем](control.csv). Основные маршруты не требуют сброса между попытками. Для полной пересборки после выхода всех потребителей и проверки имени проекта и томов выполнить только для созданного стенда `docker compose @args1997 down -v`. Сохранить отчёты отдельно. Не переносить env, cookies или дампы. Следующий запуск — с пустыми томами и новым каталогом.
