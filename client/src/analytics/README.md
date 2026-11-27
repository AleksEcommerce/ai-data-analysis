# Analytics design preview

Route: `/analytics-preview`. This page is a layout reference based on the Shopify Analytics page visually inspected on 2026-11-27. It uses synthetic fixtures, not Shopify or BigQuery data. Date/comparison/currency controls demonstrate appearance only. Sidebar collapse works; other Shopify navigation labels are static.

## Files

- `tokens.css`: scoped theme variables for typography, colors, chart series, line widths, donut thickness, heatmap, card geometry, spacing and shadows. Override `.analytics-shell` tokens for another theme.
- `analytics.css`: scoped responsive layout and component styles. Breakpoints: 1200, 950, 650px. SVG coordinates represent chart geometry, not theme colors.
- `components.tsx`: reusable Card, LineChart, Bars, Donut, DataList, CohortTable, Funnel, Legend and Icon.
- `demo-data.ts`: synthetic sample values and labels, separated from presentation.
- `AnalyticsPage.tsx`: assembly of 24 cards.

The Shopify chrome is adapted to Puremetics, with a link to the existing BigQuery JSON. No Shopify logos, private store data, staff names, or source code have been copied. Charts are native SVG/CSS, so styling remains under our control. This stage does not implement report navigation, drag-and-drop, persistence, actual filter calculations, or tooltips.
