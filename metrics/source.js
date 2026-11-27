// Loads raw source rows for a date range: BigQuery in normal mode, or a saved
// report file in development mode (METRICS_FIXTURE_FILE).
import { BigQuery } from '@google-cloud/bigquery';
import { readFile } from 'node:fs/promises';
import { SOURCE, DIMENSIONS } from './catalog.js';

const dimensionFields = Object.values(DIMENSIONS).flatMap(d => d.labelField ? [d.field, d.labelField] : [d.field]);
const measureFields = Object.keys(SOURCE.measures);

export function sourceSql() {
  // Measures are cast to STRING: NUMERIC keeps exact precision, INT64 cannot overflow JavaScript numbers.
  const columns = [
    `CAST(${SOURCE.dateField} AS STRING) AS report_day`,
    ...dimensionFields,
    ...measureFields.map(field => `CAST(${field} AS STRING) AS ${field}`),
  ];
  return `SELECT ${columns.join(', ')} FROM \`${SOURCE.table}\` WHERE ${SOURCE.dateField} BETWEEN @from AND @to`;
}

export async function loadFromBigQuery({ from, to }) {
  const client = new BigQuery({ projectId: process.env.BIGQUERY_PROJECT_ID || 'puremetics-metrics' });
  const [rows] = await client.query({
    query: sourceSql(),
    params: { from: BigQuery.date(from), to: BigQuery.date(to) },
    types: { from: 'DATE', to: 'DATE' },
    location: SOURCE.location,
    maximumBytesBilled: '1000000000',
    jobTimeoutMs: 30000,
    useQueryCache: false,
  });
  return rows;
}

/** Development loader: reads rows from a saved /api/bigquery-report response or its cache file. */
export function fixtureLoader(file) {
  let cached;
  const read = async () => {
    if (!cached) {
      const json = JSON.parse(await readFile(file, 'utf8'));
      const report = json.report ?? json;
      if (!Array.isArray(report.rows)) throw new Error('METRICS_FIXTURE_FILE has no rows');
      cached = { rows: report.rows, coverage: report.period ?? null };
    }
    return cached;
  };
  const loader = async ({ from, to }) => (await read()).rows.filter(r => r.report_day >= from && r.report_day <= to);
  loader.coverage = async () => (await read()).coverage;
  return loader;
}
