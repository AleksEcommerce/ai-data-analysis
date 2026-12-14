import type React from 'react';
import { createRoot } from 'react-dom/client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import './styles.css';
import AnalyticsPage from './analytics/AnalyticsPage';
import DashboardPage from './dashboard/DashboardPage';
import { AppHeader } from './AppHeader';
import { AccountGate } from './account/AccountGate';
import { authHeaders } from './account/session';

type Period = { from: string; to: string };
type Report = { source: string; period: Period; fetched_at: string; row_count: number; cache: { enabled: boolean; hit: boolean; day: string; time_zone: string }; rows: Record<string, unknown>[] };
// Without dates in the URL the server picks the default period in the shop time zone.
function initialPeriod(): Period | null {
  const params = new URLSearchParams(location.search);
  const from = params.get('from'), to = params.get('to');
  return from && to ? { from, to } : null;
}
function App() {
  const [period, setPeriod] = useState<Period>(() => initialPeriod() ?? { from: '', to: '' });
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  async function load(selected: Period | null, refresh = false) {
    controller.current?.abort();
    const current = new AbortController(); controller.current = current;
    setLoading(true); setError(''); setReport(null);
    const params = new URLSearchParams(selected ?? {});
    if (selected) history.replaceState(null, '', `/bigquery-report?${params}`);
    try {
      const response = await fetch(`/api/bigquery-report${refresh ? '/refresh' : ''}?${params}`, { method: refresh ? 'POST' : 'GET', signal: current.signal, headers: await authHeaders() });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Не удалось получить данные.');
      setReport(body);
      if (!selected) setPeriod(body.period);
    } catch (cause) {
      if (!current.signal.aborted) setError(cause instanceof Error ? cause.message : 'Ошибка загрузки.');
    } finally { if (!current.signal.aborted) setLoading(false); }
  }
  useEffect(() => { void load(initialPeriod()); return () => controller.current?.abort(); }, []);
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void load(period, true); }
  return <>
    <main><h1>BigQuery — JSON отчёта</h1><p>Подготовленные данные Puremetics за выбранный период.</p>
      <form onSubmit={submit}><label>С<input type="date" required value={period.from} onChange={e => setPeriod({ ...period, from: e.target.value })}/></label><label>По<input type="date" required value={period.to} min={period.from} onChange={e => setPeriod({ ...period, to: e.target.value })}/></label><button disabled={loading}>{loading ? 'Загрузка…' : 'Получить данные'}</button></form>
      <section aria-live="polite" aria-busy={loading}>
        {loading && <p role="status">Загружаем данные…</p>}
        {error && <div role="alert" className="error">{error}</div>}
        {report && <><div className="meta"><span>Строк: {report.row_count}</span><span>{report.cache.hit ? 'Сохранённые данные за сегодня' : 'Данные получены из BigQuery'}</span><span>Получено: {new Date(report.fetched_at).toLocaleString('ru-RU')}</span><a href={`/api/bigquery-report?${new URLSearchParams(report.period)}`} target="_blank" rel="noreferrer">Открыть API JSON ↗</a></div>
          <p className="source">{report.source}</p><p>При открытии используются сохранённые данные за текущий день для выбранного периода. Кнопка «Получить данные» обновляет их из BigQuery. Время получения не означает время обновления источника.</p>
          {report.row_count === 0 && <p>За выбранный период данных нет.</p>}
          <details open><summary>JSON отчёта · {report.row_count} строк</summary><pre>{JSON.stringify(report, null, 2)}</pre></details></>}
      </section>
    </main></>;
}
const routes: Record<string, () => React.ReactElement> = { '/': DashboardPage, '/dashboard': DashboardPage, '/analytics-preview': AnalyticsPage, '/bigquery-report': App };
const Page = routes[location.pathname] ?? App;
createRoot(document.getElementById('root')!).render(<AccountGate><AppHeader/><Page/></AccountGate>);
