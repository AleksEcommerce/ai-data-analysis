# Shopify Analytics POC

## Вход и кабинеты клиентов (этап 1)

С `FIREBASE_PROJECT_ID` в `.env` дашборд и все данные доступны только после входа (Firebase Authentication, email и пароль). Регистрации нет: пользователей создаёт администратор в Firebase Console → Authentication → Users. Админы перечислены в `ADMIN_EMAILS` и видят всех клиентов; остальные пользователи видят только клиентов, к которым им дан доступ. Сервер проверяет токен Firebase и доступ к клиенту на каждом запросе (`accounts/`).

Модель: клиент → магазины; доска у каждого магазина своя и хранится в Firestore проекта продукта, а не в браузере. Клиент и админ видят одну доску; каждое сохранение получает новую версию и запись в истории (кто и когда), устаревшая версия отклоняется (409), и браузер предлагает загрузить актуальную. Доску, настроенную раньше в браузере, можно один раз перенести на сервер (баннер на пустой доске).

Первый запуск:
1. `.env`: `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID` (Firebase → Project settings → Your apps → Config), `ADMIN_EMAILS`.
2. Доступ сервера к Firestore: локально Google ADC (`gcloud auth application-default login`) под аккаунтом с доступом к проекту продукта; запросы к Firestore идут с квотой этого проекта, BigQuery по-прежнему с `puremetics-metrics`.
3. `npm run accounts -- seed` создаёт клиента `puremetics` с магазином `main`.
4. Доступ пользователю клиента: создать пользователя в Firebase, затем `npm run accounts -- add-member <email> puremetics`. Проверить: `npm run accounts -- list`.

`/api/bigquery-report` доступен только админам. `AUTH_DISABLED=true` выключает вход локально (как раньше, доска в браузере).

## Slack-агент (прототип)

Бот «Puremetics Analyst» пишет ежемесячный отчёт и отвечает на вопросы в Slack. Числа считает код (`agent/facts.js`, тот же каталог и агрегация, что у дашборда), Claude только пишет текст (`agent/analyst.js`) и вызывает инструменты из реестра `agent/tools/`: каждый инструмент — объект `{ name, description, input_schema, run }`, новая возможность агента добавляется новым модулем в реестр (`slack-bot.js`).

Инструменты: `get_month_facts`, `query_metrics` (BigQuery, `agent/tools/metrics.js`) и, если в `.env` есть ключи магазина, `shopify_sales` (продажи по товарам, типам, промокодам, каналам, по дням), `shopify_sessions` (сессии, корзина, оформление, конверсия; источники трафика, страницы входа), `shopify_inventory` (заканчивающиеся и отрицательные остатки), `shopify_order_statuses` (отменённые, возвращённые, ожидающие оплаты заказы), `shopify_shopifyql` (произвольный отчёт по sales или sessions) — `agent/tools/shopify.js`. Персональные данные покупателей не запрашиваются.

Shopify (`shopify/client.js`): только запросы на чтение, мутации блокируются в коде независимо от прав приложения. Ключи: `PUREMETICS_SHOPIFY_SHOP`, `PUREMETICS_SHOPIFY_CLIENT_ID`, `PUREMETICS_SHOPIFY_CLIENT_SECRET` (client credentials: приложение и магазин в одной организации Shopify; токен на 24 часа обновляется сам) или `PUREMETICS_SHOPIFY_ACCESS_TOKEN` для старого custom app. Префикс меняется через `AGENT_SHOPIFY_PREFIX`. Чистые продажи и заказы Shopify совпадают с витриной BigQuery (проверено на 22.11.2026).

Запуск: `npm run bot` (отдельно от `npm start`). Нужны в `.env`: `ANTHROPIC_API_KEY` (Claude Console), `SLACK_BOT_TOKEN` (`xoxb-`), `SLACK_APP_TOKEN` (`xapp-`, Socket Mode, право `connections:write`); необязательно `ANTHROPIC_MODEL` (по умолчанию `claude-sonnet-5-5`). Данные берутся из BigQuery так же, как у дашборда (Google ADC).

В Slack: пригласить бота в канал (`/invite @Puremetics Analyst`), затем `/report` (прошлый месяц) или `/report 2026-11`. Отчёт публикуется в канал; вопросы в треде под отчётом бот видит без упоминания, в других местах нужно `@Puremetics Analyst`. `/help` (или `/analyst-help`) показывает список команд только вызвавшему; команду нужно создать в настройках Slack-приложения (Slash Commands). Неполный месяц сравнивается с теми же днями прошлого месяца.

Треды и их факты хранятся в игнорируемой папке `.cache/agent/` (данные магазина). Socket Mode держит соединение, пока процесс запущен: для постоянной работы нужен всегда включённый хост (Cloud Run с минимум одним экземпляром или другой сервер).

## Deploy to Google Cloud Run (public demo, no login)

Anyone with the link sees the data: there is no authentication yet (see SPEC.md, «Хостинг (демо)»). `Dockerfile` builds the client and runs `node server.js --production` on port 8080 with `HOST=0.0.0.0`; locally the server still binds to localhost. `.gcloudignore`/`.dockerignore` keep `.env`, `.cache/`, `data/` and keys out of the upload.

One-time setup (replace `PROJECT_ID` with the Google Cloud project you deploy to):

```bash
gcloud auth login
gcloud config set project PROJECT_ID
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com bigquery.googleapis.com
gcloud iam service-accounts create dashboard-run --display-name="Puremetics dashboard (Cloud Run)"
SA=dashboard-run@PROJECT_ID.iam.gserviceaccount.com
gcloud projects add-iam-policy-binding PROJECT_ID --member="serviceAccount:$SA" --role=roles/bigquery.jobUser
gcloud projects add-iam-policy-binding puremetics-metrics --member="serviceAccount:$SA" --role=roles/bigquery.dataViewer
```

Deploy (and every update afterwards), from the project folder:

```bash
gcloud run deploy puremetics-dashboard --source . --region europe-west3 \
  --service-account "$SA" --allow-unauthenticated --max-instances 1 --memory 512Mi \
  --set-env-vars BIGQUERY_PROJECT_ID=PROJECT_ID,SHOP_TIMEZONE=Europe/Berlin
```

The command prints the service URL; the dashboard is at `<URL>/dashboard`. Queries run (and are billed) in `BIGQUERY_PROJECT_ID`. If deploying into `puremetics-metrics` itself, `PROJECT_ID` is `puremetics-metrics` and the last two IAM commands can be merged. Granting `dataViewer` on `puremetics-metrics` needs an owner of that project. Logs: `gcloud run services logs read puremetics-dashboard --region europe-west3`. Take the site offline: `gcloud run services delete puremetics-dashboard --region europe-west3`.

## Dashboard metrics API (alpha, stage 1)

Server layer for dashboard widgets: `metrics/`. Plan: [docs/alpha-plan.md](./docs/alpha-plan.md).

- `GET /api/catalog`: metrics, dimensions, statuses (`observed`, `provisional`), shop time zone and today.
- `POST /api/query`: `{ "metrics": ["orders"], "breakdown": "day", "split": "customer_segment", "filters": { "entry_category": ["home"] }, "ranges": [{ "from": "2026-11-01", "to": "2026-11-10" }] }`. Breakdowns: `none`, `day`, `week`, `month`, `customer_segment`, `entry_category`, `entry_group_kind`. Up to 8 metrics, 4 ranges, 366 days per range. Days without rows are returned as zero. Responses include `warnings` for disputed or incomplete data.
- `POST /api/query/refresh`: `{ "from", "to" }` reloads these days from BigQuery.

Rows are cached per day in ignored `.cache/metrics/` until midnight in `SHOP_TIMEZONE` (Europe/Berlin), so overlapping periods do not query BigQuery again. Money is summed exactly (BigInt) and returned as decimal strings with 2 digits; ratios as numbers. The browser never sends SQL.

Development without BigQuery: `METRICS_FIXTURE_FILE=.cache/bigquery/<file>.json npm start` reads rows from a saved report; responses carry a `fixture_mode` warning.

## Interface languages

Russian, English and German, switched with RU / EN / DE in the dashboard toolbar and remembered in the browser; the first visit follows the browser language (otherwise English). Texts live in `client/src/i18n/ru.ts` (reference), `en.ts`, `de.ts`; en and de are typed by the Russian dictionary, so a missing key fails the build. To add a language, add a dictionary and register it in `client/src/i18n/index.ts`. Numbers and dates follow the language (English: American style). Metric, dimension and warning texts are translated on the client by code; the server keeps Russian messages for logs and direct API use. The German translation is a draft to be reviewed.

## Section widths

Sections have a page width (full, ⅔, ½, ⅓) on a 12-column page grid and sit side by side when they fit; widget widths are relative to their section. Choose it in the section header (edit mode) or in «Настроить секцию». Sections are dragged by the «⠿» handle in their header (mouse, keyboard, touch); order buttons show ← → for sections sharing a row and ↑ ↓ otherwise. Below 1200px sections stack. Layouts saved before this change keep full-width sections; «Сбросить раскладку» shows the new default with «Дни 1–10» and «Дни 11–21» side by side.

## Drag and drop (alpha, stage 5)

In edit mode each widget has a «Перетащить» handle (@dnd-kit). The layout is an ordered list per section on a 12-column grid (widths ¼, ⅓, ½, ⅔, ¾, full; no x/y): drop on a widget to take its place, on a section's free area to insert at that position in reading order (e.g. the empty space at the end of a row); the target section is highlighted and a bar marks the insertion point in another section. Keyboard: focus the handle, Space, arrows step to the previous/next position (crossing into the neighbouring section at the edges), Space to drop, Escape to cancel. Touch: hold the handle for 0.2 s. A width selector is on each card, ↑/↓ move sections. Every drop is undoable. Logic: `client/src/dashboard/dnd.ts`. After pulling run `npm install` (new: @dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities).

## Dashboard editing (alpha, stage 4)

«Настроить доску» switches to edit mode: page settings (title, default period, comparison, step, filters), «Настроить секцию» (title, own period/comparison/step/filters or «Как у страницы», duplicate, move up/down, delete), «+ Виджет» (templates or own configuration with live preview using the section context), widget settings (type, metric(s), dimension, split, view, top N, size, title; own context settings or «Как у секции»; copy or move to another section; delete). Only valid combinations are offered (`compat.ts`: donut only for additive metrics; shares cannot be split by customer type). Changes apply immediately, are saved in the browser and can be undone with «↶ Отменить» (30 steps, not persisted). Drag and drop arrives in stage 5.

## Dashboard page (alpha, stage 3)

Open http://localhost:3000/dashboard (also `/`). Widgets load data through `/api/query` with TanStack Query: KPI with sparkline and comparison, trends (line, bar, area, split series, dashed comparison, hover values), breakdowns (bars, donut, list), sortable tables with totals. Provisional metrics carry a «предварительно» badge; data warnings and metric notes are under «Примечания». «Обновить данные» reloads all visible periods from BigQuery. «Сбросить раскладку» restores the default page. Layout editing arrives in stages 4–5.

Theme: dashboard styles (`client/src/dashboard/dashboard.css`) use the same tokens as the design preview (`client/src/analytics/tokens.css`). After pulling run `npm install` (new: @tanstack/react-query).

## Dashboard model (alpha, stage 2)

`client/src/dashboard/`: configuration types, zod schema, inheritance resolver (widget → section → page), relative periods and comparisons in shop days, default page and widget templates, Zustand store saved to localStorage key `puremetics.dashboard`. After pulling this stage run `npm install` (new: zustand, zod, vitest). `npm test` runs server tests (node:test) and client model tests (vitest).

## Analytics design preview

Open http://localhost:3000/analytics-preview after `npm start`. Separate Shopify-inspired layout with synthetic fixtures, 24 cards and theme variables. See [theme documentation](./client/src/analytics/README.md). Restart the Node server once to register the new route; subsequent client edits use hot reload.

## React development (feature/react)

Run `npm start` (or `npm run dev`), then open http://localhost:3000/bigquery-report.
One process serves Express API and Vite hot reload. Shopify OAuth and Shopify environment variables are not needed in this mode; Google ADC is required for live data.

`npm run build` checks TypeScript and builds `dist/`. `npm run start:production` serves that build locally. `npm run typecheck` checks types. Authentication is not implemented: this is not ready for public deployment.

React source: `client/src/`; server: `server.js`. Only BigQuery JSON and its API are exposed by this entry point. Stop the previous server with Ctrl+C before restarting. React edits then update automatically. The older Shopify server is available with `npm run start:legacy`; its BigQuery HTML route has moved to the React entry point. Historical instructions below describe the older server.

Рабочая спецификация, требования и открытые вопросы: [SPEC.md](./SPEC.md).

Хронология изменений и связанные коммиты: [STORYBOOK.md](./STORYBOOK.md).

Requires Node.js 20+. Uses the existing Shopify app and OAuth Authorization Code Grant.

1. In the existing app's Dev Dashboard configuration, allow the exact redirect URL `http://localhost:3000/auth/callback`. Ensure `read_reports` is available in the app's scope configuration. Save/release configuration changes as needed.
2. Fill in `SHOPIFY_SHOP`, `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET`, `SHOPIFY_API_VERSION`, and optionally `PORT` in `.env`. If changing PORT, update the allowed redirect URL too.
3. Run `npm install`, then `node index.js`.
4. Open http://localhost:3000/auth in your browser and approve Shopify authorization.

The callback validates the configured shop, a single-use browser-bound state (10 minute expiry), and Shopify HMAC. It exchanges the authorization code, saves the token in the ignored `.env`, tests the shop query, and prints unmodified ShopifyQL columns and rows for the last 30 days.

Every startup waits for OAuth. A saved `SHOPIFY_ACCESS_TOKEN` is not used at startup. Tokens and client secrets are never intentionally logged or sent to the browser. API or ShopifyQL errors are printed in the terminal and the server remains running; open `/auth` again to retry.

ShopifyQL requires `read_reports` and Level 2 protected customer data access. No other scopes are requested. Real analytics require successful browser authorization and store permissions.

References: [OAuth and callback HMAC](https://shopify.dev/docs/apps/build/authentication-authorization/authenticate-standalone-apps?lang=node), [ShopifyQL query](https://shopify.dev/docs/api/admin-graphql/latest/queries/shopifyqlQuery).

## Orders page

After OAuth, `/orders` shows orders by day. `/sales` has reports by day, product, and sales channel, with orders, total sales, net sales, and average order value returned by ShopifyQL.

Both pages share navigation and period filters: 7 days, 30 days, current month, or custom dates. For custom dates select the custom period and fill both dates. Filters persist across navigation. Each page request retrieves fresh data using the in-memory OAuth token; restarting requires OAuth again. No extra scopes are requested, and the Admin API token stays on the server. API errors appear on the page with detailed diagnostics in the terminal.

## Monthly report JSON

Open `/monthly-report` to view the full PDF report object as formatted JSON. This page does not require Shopify OAuth. `/api/monthly-report` returns the same object as `application/json`; the page also provides a download link.

The project keeps its own snapshot at `data/monthly-report.json`. Replace that file to update the displayed report; the server reads it on each request. The original extraction is in `../output/monthly-report/`. This snapshot does not refresh from Shopify or BigQuery.

## Report overview

Open `/report-overview` for tables built from the same JSON, without Shopify OAuth. The default tab shows store metrics for September versus August. It filters by metric group and customer type; customer-specific views exclude shared metrics that have no customer breakdown. Empty combinations show an explicit empty state.

Other tabs show the available weekly product funnel, promo code orders and discounts, cross-sell/upsell, jar counts and subscription rates. Period choices are limited to the source data for each section. Cross-sell and jar tabs support individual available daily, weekly and monthly rows without summing different grains. Incomplete October periods are marked. The undated promoted-product table is intentionally excluded from dated comparisons.

Select filters and click «Применить». Filters are stored in the URL, so the selected view can be bookmarked. Comparison can be hidden. If the preceding period is absent, the page explains why comparison is unavailable. Rate changes are calculated in percentage points, other changes as relative percentages (zero baseline and null values are handled explicitly). Target status is recomputed from the printed threshold; questionable data has expandable notes. No new aggregate rates are invented.

## Live BigQuery JSON

`/bigquery-report` renders live BigQuery results as escaped, formatted JSON.
`/api/bigquery-report` returns the same envelope as JSON. Both accept `from` and
`to` (YYYY-MM-DD), default to the previous 30 UTC calendar days excluding today,
and allow at most 366 days. No Shopify OAuth is needed for these routes.

Source: `puremetics-metrics.reporting_looker_studio.puremetics_entry_customer_mix_daily`
in `europe-west3`. Queries use date parameters, no row truncation, a 30-second
job timeout and a 1 GB maximum bytes billed limit. Each request queries BigQuery;
there is no automatic background polling. `fetched_at` is request completion time,
not source freshness. Values use BigQuery TO_JSON_STRING serialization (NUMERIC
values may be numbers or strings; large integers may be strings).

Local setup:
1. Install dependencies with `npm install`.
2. Install the official Google Cloud CLI: https://cloud.google.com/sdk/docs/install
3. Run `gcloud auth application-default login` using the account with data access.
4. Run `gcloud auth application-default set-quota-project puremetics-metrics`.
5. Your account needs permission to read the reporting views and their underlying
   data (or authorized views), and to create query jobs in `puremetics-metrics`.
6. Run `npm start`, open http://localhost:3000/bigquery-report.

Optional `.env`: `BIGQUERY_PROJECT_ID=puremetics-metrics` selects the query/billing
project; the source remains fixed. Credentials stay outside the repository.
The existing server binds only to localhost. These endpoints are for local use;
add access control before any public deployment.

## Daily BigQuery cache

Settings: `config/report-cache.js`, overridable in `.env`:

```dotenv
SHOP_TIMEZONE=Europe/Berlin
BIGQUERY_CACHE_ENABLED=true
# BIGQUERY_CACHE_TIMEZONE=...  (optional; defaults to SHOP_TIMEZONE)
```

GET `/api/bigquery-report?from=...&to=...` reuses the saved report for that exact
period during the calendar day in this timezone. A new period/day loads BigQuery.
Ignored `.cache/bigquery/` files survive server restarts. Page visits use GET;
the Get data button calls POST `/api/bigquery-report/refresh?from=...&to=...`,
bypassing both the daily cache and BigQuery query-result cache. Source loads disable
BigQuery result caching. No background polling is performed.

The response includes `cache.enabled`, `hit`, `day`, `time_zone`. On a hit,
`fetched_at` keeps the original retrieval time. A failed refresh does not overwrite
a successful saved result. Stale data is not automatically served after midnight.
Concurrent identical loads share one request within a server process. A disk-write
failure logs a warning and returns the loaded result without persisting it.

Set BIGQUERY_CACHE_ENABLED=false to disable persistence/reuse (in-flight requests
can still be coalesced). Restart after changing server settings. Clear local cache
by removing `.cache/bigquery/`. Cache is shared by this local prototype; add access
scoping before multi-tenant hosting. The directory must be writable. Tests: `npm test`.
This section supersedes earlier descriptions saying every page request queries BigQuery.
