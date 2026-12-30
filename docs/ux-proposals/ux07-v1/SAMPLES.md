# 07.2 · Из скольких дней получено среднее

[Задача #1873](https://github.com/MikeMoore1337/your-fitness-coach/issues/1873) · [PR #1912](https://github.com/MikeMoore1337/your-fitness-coach/pull/1912) · [Код a61c9622](https://github.com/MikeMoore1337/your-fitness-coach/commit/a61c9622a1ae1306cbb024b550ef1b78d76c2346) · [Итоговая проверка](https://github.com/MikeMoore1337/your-fitness-coach/actions/runs/52601284016/job/162774034325) · [Назад к макету 07.1](README.md)

В подписи видны число дней, вошедших в расчёт конкретного показателя, и длительность его периода. Дни с подтверждённым питанием и дни достижения цели показаны отдельно. Уже достаточная подпись в выводах сохранена.

## Сверка с ответом API

За 21–27 декабря 2026 года в период А вошло семь календарных дней. В Б за 24–28 декабря вошло пять. В обе выборки попали 24–27 декабря. Числа ниже получены на изолированной PostgreSQL 16 с миграциями через приложение и API. Запись с 0 г жиров учтена. По углеводам в Б записей нет.

| Показатель | А · среднее | Дней в А | Б · среднее | Дней в Б |
|---|---:|---:|---:|---:|
| Калории | 1 945 ккал | 6 из 7 | 1 922,5 ккал | 4 из 5 |
| Белок | 90,6 г | 5 из 7 | 61,5 г | 2 из 5 |
| Жиры | 45,333 г | 3 из 7 | 0 г | 1 из 5 |
| Углеводы | 212 г | 1 из 7 | — | 0 из 5 |

| Windows DEV · до | Локальная сборка · с подписями |
|---|---|
| ![До, Chromium 393](before/food-chromium-393-dark.png) | ![Проверка перекрывающихся периодов, Chromium 393](samples/food-chromium-393-dark.png) |
| ![До, WebKit 1440](before/food-webkit-1440-light.png) | ![Проверка перекрывающихся периодов, WebKit 1440](samples/food-webkit-1440-light.png) |

Данные и периоды различаются. На общем стенде показан действующий экран за 90 дней. В локальной сборке намеренно созданы разные выборки. Проверка охватывает значения и подписи А и Б для каждой строки по ответу API. [Запись измерений](measurements/samples.json) содержит текст строк и геометрию восьми представлений.

## Источники данных

- В сравнении используются собственные `previous` и `current`. Для каждого показателя питания берутся `nutrition_samples[metric]` и `days` той же стороны. Для веса и обхватов используются `measurement_days[metric]` и `days`.
- В сводке раньше отсутствовало число дней с белком. Сервер отдаёт длины уже отобранных списков в `nutrition.sample_days`. Доступ к данным по-прежнему проверяет сервер.
- Подробный отчёт использует размер выборки показателя и число дней отчёта. Подписи также есть на странице отчёта и в PDF. Правила отбора и формулы остаются серверными.
- Здесь рассматривается личный прогресс. Исторический снимок недельного отчёта тренера без этих счётчиков и изменения дневника из пакета 08 в PR не входят.

## Снимки

**Локальная сборка a61c9622.** Последняя строка показывает страницу отчёта в браузере. Серверный PDF проверяется отдельно тестами.

| Экран | Chromium 393 | WebKit 393 | Chromium 1440 | WebKit 1440 | Chromium 200% |
|---|---|---|---|---|---|
| Сравнение питания | [тёмная](samples/food-chromium-393-dark.png) · [светлая](samples/food-chromium-393-light.png) | [тёмная](samples/food-webkit-393-dark.png) · [светлая](samples/food-webkit-393-light.png) | [тёмная](samples/food-chromium-1440-dark.png) · [светлая](samples/food-chromium-1440-light.png) | [тёмная](samples/food-webkit-1440-dark.png) · [светлая](samples/food-webkit-1440-light.png) | [тёмная](samples/food-chromium-zoom-dark.png) · [светлая](samples/food-chromium-zoom-light.png) |
| Обзор | [тёмная](samples/summary-chromium-393-dark.png) · [светлая](samples/summary-chromium-393-light.png) | [тёмная](samples/summary-webkit-393-dark.png) · [светлая](samples/summary-webkit-393-light.png) | [тёмная](samples/summary-chromium-1440-dark.png) · [светлая](samples/summary-chromium-1440-light.png) | [тёмная](samples/summary-webkit-1440-dark.png) · [светлая](samples/summary-webkit-1440-light.png) | [тёмная](samples/summary-chromium-zoom-dark.png) · [светлая](samples/summary-chromium-zoom-light.png) |
| Итог недели | [тёмная](samples/week-chromium-393-dark.png) · [светлая](samples/week-chromium-393-light.png) | [тёмная](samples/week-webkit-393-dark.png) · [светлая](samples/week-webkit-393-light.png) | [тёмная](samples/week-chromium-1440-dark.png) · [светлая](samples/week-chromium-1440-light.png) | [тёмная](samples/week-webkit-1440-dark.png) · [светлая](samples/week-webkit-1440-light.png) | [тёмная](samples/week-chromium-zoom-dark.png) · [светлая](samples/week-chromium-zoom-light.png) |
| Подробный отчёт | [тёмная](samples/report-chromium-393-dark.png) · [светлая](samples/report-chromium-393-light.png) | [тёмная](samples/report-webkit-393-dark.png) · [светлая](samples/report-webkit-393-light.png) | [тёмная](samples/report-chromium-1440-dark.png) · [светлая](samples/report-chromium-1440-light.png) | [тёмная](samples/report-webkit-1440-dark.png) · [светлая](samples/report-webkit-1440-light.png) | [тёмная](samples/report-chromium-zoom-dark.png) · [светлая](samples/report-chromium-zoom-light.png) |
| Что изменилось | [тёмная](samples/insights-chromium-393-dark.png) · [светлая](samples/insights-chromium-393-light.png) | [тёмная](samples/insights-webkit-393-dark.png) · [светлая](samples/insights-webkit-393-light.png) | [тёмная](samples/insights-chromium-1440-dark.png) · [светлая](samples/insights-chromium-1440-light.png) | [тёмная](samples/insights-webkit-1440-dark.png) · [светлая](samples/insights-webkit-1440-light.png) | [тёмная](samples/insights-chromium-zoom-dark.png) · [светлая](samples/insights-chromium-zoom-light.png) |
| Сводка питания | [тёмная](samples/nutrition-chromium-393-dark.png) · [светлая](samples/nutrition-chromium-393-light.png) | [тёмная](samples/nutrition-webkit-393-dark.png) · [светлая](samples/nutrition-webkit-393-light.png) | [тёмная](samples/nutrition-chromium-1440-dark.png) · [светлая](samples/nutrition-chromium-1440-light.png) | [тёмная](samples/nutrition-webkit-1440-dark.png) · [светлая](samples/nutrition-webkit-1440-light.png) | [тёмная](samples/nutrition-chromium-zoom-dark.png) · [светлая](samples/nutrition-chromium-zoom-light.png) |
| Показатели питания | [тёмная](samples/nutrients-chromium-393-dark.png) · [светлая](samples/nutrients-chromium-393-light.png) | [тёмная](samples/nutrients-webkit-393-dark.png) · [светлая](samples/nutrients-webkit-393-light.png) | [тёмная](samples/nutrients-chromium-1440-dark.png) · [светлая](samples/nutrients-chromium-1440-light.png) | [тёмная](samples/nutrients-webkit-1440-dark.png) · [светлая](samples/nutrients-webkit-1440-light.png) | [тёмная](samples/nutrients-chromium-zoom-dark.png) · [светлая](samples/nutrients-chromium-zoom-light.png) |
| Страница отчёта | [тёмная](samples/print-chromium-393-dark.png) · [светлая](samples/print-chromium-393-light.png) | [тёмная](samples/print-webkit-393-dark.png) · [светлая](samples/print-webkit-393-light.png) | [тёмная](samples/print-chromium-1440-dark.png) · [светлая](samples/print-chromium-1440-light.png) | [тёмная](samples/print-webkit-1440-dark.png) · [светлая](samples/print-webkit-1440-light.png) | [тёмная](samples/print-chromium-zoom-dark.png) · [светлая](samples/print-chromium-zoom-light.png) |

**Исходный Windows DEV d45bad85.**

| Экран | Chromium 393 | WebKit 393 | Chromium 1440 | WebKit 1440 | Chromium 200% |
|---|---|---|---|---|---|
| Сравнение питания | [тёмная](before/food-chromium-393-dark.png) · [светлая](before/food-chromium-393-light.png) | [тёмная](before/food-webkit-393-dark.png) · [светлая](before/food-webkit-393-light.png) | [тёмная](before/food-chromium-1440-dark.png) · [светлая](before/food-chromium-1440-light.png) | [тёмная](before/food-webkit-1440-dark.png) · [светлая](before/food-webkit-1440-light.png) | — |
| Обзор | [тёмная](before/summary-chromium-393-dark.png) · [светлая](before/summary-chromium-393-light.png) | [тёмная](before/summary-webkit-393-dark.png) · [светлая](before/summary-webkit-393-light.png) | [тёмная](before/summary-chromium-1440-dark.png) · [светлая](before/summary-chromium-1440-light.png) | [тёмная](before/summary-webkit-1440-dark.png) · [светлая](before/summary-webkit-1440-light.png) | — |
| Подробный отчёт | [тёмная](before/report-chromium-393-dark.png) · [светлая](before/report-chromium-393-light.png) | [тёмная](before/report-webkit-393-dark.png) · [светлая](before/report-webkit-393-light.png) | [тёмная](before/report-chromium-1440-dark.png) · [светлая](before/report-chromium-1440-light.png) | [тёмная](before/report-webkit-1440-dark.png) · [светлая](before/report-webkit-1440-light.png) | — |

Общий Windows DEV пока не обновлялся. Повторить на принятой ревизии DEV и отдельно подтвердить результат на обеих ширинах предстоит после разрешения на интеграцию. Для работы по #1873 утверждение макета #1872 не требуется.
