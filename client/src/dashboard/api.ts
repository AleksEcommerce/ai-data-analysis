// Server data for widgets via TanStack Query. Configuration lives in Zustand.
import { QueryClient, useQuery } from '@tanstack/react-query';
import type { QueryBody } from './model';
import type { Unit, Value } from './format';
import type { DimensionId, Period } from './types';

export type Status = 'observed' | 'provisional' | 'confirmed';
export type CatalogMetric = { id: string; label: string; unit: Unit; status: Status; note: string; additive: boolean; ignores_filters: string[]; disallowed_dimensions: string[] };
export type CatalogDimension = { id: DimensionId; label: string; status: Status; note: string; values: { key: string; label: string }[] };
export type Catalog = {
  source: { id: string; table: string; note: string };
  metrics: CatalogMetric[];
  dimensions: CatalogDimension[];
  time_zone: string;
  today: string;
  source_mode: { mode: 'bigquery' | 'fixture'; fixture_coverage?: Period | null };
};

export type Point = { key: string; label: string; partial?: boolean; values: Record<string, Value> };
export type Series = { key: string; label: string; totals: Record<string, Value>; points: Point[] };
export type QueryResult = {
  metrics: { id: string; label: string; unit: Unit; status: Status; note: string }[];
  breakdown: string;
  split: string | null;
  ranges: (Period & { days: number; series: Series[] })[];
  warnings: { code: string; message: string; metrics?: string[] }[];
  meta: { source: { mode: string }; time_zone: string; fetched_at: { oldest: string | null; newest: string | null }; cache: { days_from_cache: number; days_loaded: number } };
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { 'content-type': 'application/json', ...init?.headers } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(body.error || `Ошибка сервера (${response.status}).`, response.status);
  return body as T;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
      // Validation errors (400) will not succeed on retry.
      retry: (count, error) => !(error instanceof ApiError && error.status === 400) && count < 1,
    },
  },
});

export function useCatalog() {
  return useQuery({ queryKey: ['catalog'], queryFn: ({ signal }) => request<Catalog>('/api/catalog', { signal }), staleTime: 60 * 1000 });
}

export function useMetrics(body: QueryBody | null) {
  return useQuery({
    queryKey: ['metrics', body],
    queryFn: ({ signal }) => request<QueryResult>('/api/query', { method: 'POST', body: JSON.stringify(body), signal }),
    enabled: body !== null,
    placeholderData: previous => previous, // keep the old chart while a new period loads
  });
}

/** Reloads the given periods from BigQuery, then refetches every widget. */
export async function refreshPeriods(periods: Period[]) {
  for (const period of periods) await request('/api/query/refresh', { method: 'POST', body: JSON.stringify(period) });
  await queryClient.invalidateQueries({ queryKey: ['metrics'] });
}

/** Merges overlapping periods so a refresh reloads each day once (max 366 days per request). */
export function mergePeriods(periods: Period[]): Period[] {
  const sorted = [...periods].sort((a, b) => a.from.localeCompare(b.from));
  const merged: Period[] = [];
  const next = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  const span = (p: Period) => Math.round((Date.parse(p.to) - Date.parse(p.from)) / 86400000) + 1;
  for (const p of sorted) {
    const last = merged.at(-1);
    if (last && p.from <= next(last.to) && span({ from: last.from, to: p.to > last.to ? p.to : last.to }) <= 366) {
      if (p.to > last.to) last.to = p.to;
    } else merged.push({ ...p });
  }
  return merged;
}
