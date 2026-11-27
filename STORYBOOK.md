# Сторибук проекта

Хронология разработки Shopify Analytics для Puremetics: что изменилось, зачем и в каком коммите. Новые записи добавляются сверху. Требования и планы находятся в [SPEC.md](./SPEC.md), инструкции запуска — в [README.md](./README.md).

## Как вести журнал

- Каждому содержательному коммиту соответствует запись, включённая в тот же коммит.
- Для записи указывать дату, уникальный ID, результат, проверку и ограничения.
- Добавлять ID записи в сообщение коммита: `[STORY-002] ...`. Это позволяет найти точный коммит, не записывая его собственный, ещё не существующий SHA внутрь него.
- Поиск коммита: `git log --all --fixed-strings --grep='[STORY-002]'`.
- SHA и GitHub-ссылку можно дополнить в следующем коммите. Не переписывать историю только ради добавления SHA.
- Различать дату реализации и дату коммита. Не приписывать прошлым изменениям отдельные коммиты, если они вошли в один первоначальный снимок.
- Записывать только фактически сделанное. Планы оставлять в спеке, секреты и учётные данные не включать.
- Перед push проверять, что журнал отражает отправляемые изменения. Статус отправки проверяется через Git, не хранится как обещание в журнале.

## 2026-11-27 · STORY-007 · Модель дашборда и контракт данных

**Результат:** в SPEC.md записана модель Страница → Секция → Виджет. Утверждены: секции на одной странице, независимые копии виджетов, перетаскивание между секциями с наследованием настроек секции, часовой пояс магазина, Zustand для конфигурации дашборда. Наследование настроек, универсальные типы виджетов, серверный слой показателей и кеш по дням записаны как предложения. Добавлены риски и новые открытые вопросы.

**Контракт данных:** `docs/data-sources/` с чеклистом аналитика, правилами именования, шаблоном карточки и черновой карточкой `puremetics_entry_customer_mix_daily.yaml`. Вопросы аналитику (22 пункта с полями и примерами строк) вынесены в `docs/analyst-questions.md`.

**Коммит:** `[STORY-007] Define dashboard model and data source contract`.

**Проверка:** структура источника проверена на локальном кеше за 2026-10-28..2026-11-26 (484 строки): уникальность ключа, значения разрезов, итоги, строки возвратов, расхождение `aov_weighted_basis` и `net_sales`. YAML-файлы разбираются парсером. Изменения только в документации.

**Ограничения:** карточка источника не подтверждена аналитиком. Код не менялся: период по умолчанию и день кеша ещё не переведены на часовой пояс магазина.

## 2026-11-27 - STORY-006 - Daily report cache

**Result:** configurable daily server cache by selected period. Settings in config/report-cache.js and .env, enabled by default, Europe/Bucharest calendar days. Disk cache survives restarts and is excluded from Git. Page visits use cached GET; Get data forces POST refresh and bypasses BigQuery result cache. Page/JSON report cache metadata and original fetched_at.

**Reliability:** atomic writes, coalesced concurrent loads, separate period keys, successful cache preserved on refresh failure. Disk write errors return the source result with a server warning.

**Commit:** `[STORY-006] Cache BigQuery reports daily with explicit refresh`.

**Validation:** npm test covers cache hits, restart persistence, periods, explicit refresh, failure, timezone midnight rollover, disabled cache, concurrency and config validation. TypeScript and production build passed. Tests use no paid BigQuery queries.

**Limits:** shared local cache; add user/company scope before multi-tenant hosting. No background polling or automatic stale fallback. Settings changes require restart; cache requires writable storage.

## 2026-11-27 · STORY-005 · Общий хедер React-страниц

**Результат:** навигация выделена в AppHeader.tsx и показана над BigQuery JSON и Analytics Preview. Активный пункт определяется по адресу. Внутренняя панель Analytics остаётся частью макета, а основной хедер общий для обеих страниц.

**Коммит:** `[STORY-005] Share application header across React pages`.

**Проверка:** TypeScript и production build. Один общий компонент исключает расхождение меню; ссылки и активное состояние проверены по исходному коду.

**Ограничения:** общая навигация относится к текущим React-страницам, исторические Shopify-страницы отдельного сервера не менялись.

## 2026-11-27 · STORY-004 · Макет аналитики по референсу Shopify

**Результат:** отдельная React-страница `/analytics-preview`, ссылка из BigQuery JSON. Изучены верхняя, средняя и нижняя части Shopify Analytics. Созданы 24 демонстрационных блока: KPI, линии, кольца, столбцы, воронка, таблица когорт и списки. Реальные данные магазина не копировались в проект.

**Настройка:** дизайн-токены в `client/src/analytics/tokens.css`, переиспользуемые компоненты, отдельные демоданные и scoped CSS. Переключатель ширины боковой панели работает. Фильтры демонстрируют оформление без расчётов; это явно указано на странице.

**Коммит:** `[STORY-004] Add tokenized Shopify-inspired analytics preview`.

**Проверка:** TypeScript и production build; визуальная проверка в браузере, 24 карточки, сворачивание панели, ширина 390px без горизонтального переполнения.

**Ограничения:** это вёрстка, без BigQuery, drag-and-drop, персональных раскладок и переходов в Shopify-отчёты. Реальные фильтры, всплывающие подсказки и редактирование блоков будут отдельной работой.

## 2026-11-27 · STORY-003 · React-основа BigQuery JSON

**Результат:** React + TypeScript + Vite в feature/react. Интерфейс в client/src, Express API и Vite на одном порту через server.js. npm start запускает только BigQuery-страницу без Shopify OAuth. Добавлены production build, typecheck, hot reload и start:legacy.

Сохранены период в URL, JSON, аккордеон и прямой API; добавлены загрузка, ошибка, пустое состояние и отмена предыдущего клиентского запроса. Доступ Vite к файлам ограничен клиентом и node_modules.

**Коммит:** `[STORY-003] Set up React TypeScript Vite for BigQuery JSON`.

**Проверка:** TypeScript и production build прошли. HTTP: React HTML и модуль — 200, неверные даты — 400, неизвестный API и .env — 404.

**Ограничения:** визуальные отчёты, UI-библиотеки, авторизация клиентов и сохранение раскладок ещё не реализованы. Для реальных данных требуется прежняя Google ADC авторизация. Live BigQuery проверен на предыдущем этапе; этот этап проверяет перенос интерфейса.

## 2026-11-27 · STORY-002 · Журнал разработки

**Результат:** создан этот сторибук; добавлены ссылки из README и спека. В AGENTS.md закреплено правило обновлять журнал вместе с коммитами.

**Зачем:** сохранять понятную историю развития проекта и связывать результаты с Git.

**Коммит:** сообщение `[STORY-002] Add project storybook and change logging rules`; SHA определяется командой поиска выше.

**Проверка:** проверены относительные ссылки, содержание записей сопоставлено с Git и текущими файлами. Изменения только в документации.

## 2026-11-27 · STORY-001 · Первый снимок проекта в Git

**Коммит:** [6687061](https://github.com/AleksEcommerce/ai-data-analysis/commit/6687061) — `Initial Shopify analytics prototype with BigQuery JSON reports`.

**Результат:** создан локальный репозиторий в `shopify-analytics`, подключён GitHub `AleksEcommerce/ai-data-analysis`, опубликована ветка `main`. Для проекта настроен автор AleksEcommerce и доступ по личному SSH-ключу. `.env`, зависимости и файлы ключей исключены из Git.

Первый коммит содержит ранее выполненную разработку, включая работу 26 ноября:
- Node.js / Express сервер, Shopify OAuth, страницы заказов и продаж.
- Локальный месячный JSON-отчёт и его HTML-представление.
- Подключение к подготовленным представлениям BigQuery.
- `/api/bigquery-report` и `/bigquery-report`: выбор дат, JSON текстом, навигация и сворачиваемый блок.
- Рабочая спецификация: только Puremetics, охват отчётов Looker Studio, будущие перемещаемые блоки и персональные раскладки, сначала сайт, затем Shopify-приложение.

**Проверка:** реальное получение 403 строк BigQuery за 1–25 ноября; проверки дат, HTML-экранирования и маршрутов. Первый push подтверждён GitHub.

**Ограничения:** JSON содержит один источник, остальные разделы ещё не подключены. Авторизация клиентов, визуальный дашборд и сохранение раскладок пока не реализованы. Расписание обновления исходных данных не установлено. Месячный отчёт из локального файла остаётся статическим.
