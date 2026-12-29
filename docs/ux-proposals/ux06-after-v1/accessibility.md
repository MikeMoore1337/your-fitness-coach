# Доступность на ключевых шагах

[К обзору](README.md) · [Результаты A–F](QA.md) · [Размеры и результаты проверок](measurements.json)

Масштаб вкладки Chromium подтверждён через `chrome.tabs.getZoom() = 2`. Размер видимой области составил 712 × 402 CSS px. Увеличение корневого шрифта до 24 px проверено отдельно в обоих движках при 393 × 852. Это разные условия.

| Экран | Chromium, 200% | Chromium, текст 150% | WebKit, текст 150% |
| --- | --- | --- | --- |
| Подбор | [Снимок](access/access-zoom-match.png) | [Снимок](access/access-chromium-large-match.png) | [Снимок](access/access-webkit-large-match.png) |
| Состав программы | [Снимок](access/access-zoom-preview.png) | [Снимок](access/access-chromium-large-preview.png) | [Снимок](access/access-webkit-large-preview.png) |
| Каталог | [Снимок](access/access-zoom-catalog.png) | [Снимок](access/access-chromium-large-catalog.png) | [Снимок](access/access-webkit-large-catalog.png) |
| Поиск | [Снимок](access/access-zoom-natural.png) | [Снимок](access/access-chromium-large-natural.png) | [Снимок](access/access-webkit-large-natural.png) |
| Техника жима | [Снимок](access/access-zoom-bench.png) | [Снимок](access/access-chromium-large-bench.png) | [Снимок](access/access-webkit-large-bench.png) |
| Прогресс | [Снимок](access/access-zoom-history.png) | [Снимок](access/access-chromium-large-history.png) | [Снимок](access/access-webkit-large-history.png) |

В 18 сочетаниях не обнаружили горизонтальной прокрутки документа или обрезанных проверяемых кнопок. Вертикальная прокрутка на маленьком экране допустима. В автоматизированной проверке установили фокус на поле поиска, ввели текст, дошли до результата через Tab и открыли упражнение через Enter. Проверили переключение вкладок с клавиатуры и закрытие по Escape с возвратом фокуса. Узкие экраны основной матрицы проверялись через эмуляцию касания.

Контраст текстовых действий в фильтрах после исправления составил 6,76:1 в светлой теме и 14,16:1 в тёмной. Эти замеры не охватывают все пары цветов. Полного аудита на соответствие WCAG, проверки с VoiceOver, TalkBack, аппаратной клавиатурой телефона или реальным Telegram не проводили.
