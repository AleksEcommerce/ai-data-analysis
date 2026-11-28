import { useState, type ReactNode } from 'react';
import type { StoreApi } from 'zustand';
import { errorMessage, useMetrics, type Catalog, type QueryResult } from './api';
import { m, tag, useT } from '../i18n';
import { BarList, DataList, DonutChart, MetricTable, Sparkline, TrendChart } from './charts';
import { delta, formatPeriod, formatTime, formatValue } from './format';
import { buildQuery, ownSettings, resolveContext } from './model';
import { addDays, describeRange } from './dates';
import type { DashboardState } from './store';
import { WIDGET_SIZES, type ContextKey, type Page, type Section, type Widget, type WidgetSize } from './types';


export function widgetTitle(widget: Widget, catalog: Catalog) {
  if (widget.title) return widget.title;
  const metric = (id: string) => catalog.metrics.find(m => m.id === id)?.label ?? id;
  // Russian and English write the dimension in lower case mid-sentence; German nouns keep capitals.
  const dimension = (id?: string) => { const label = catalog.dimensions.find(d => d.id === id)?.label ?? ''; return tag().startsWith('de') ? label : label.toLowerCase(); };
  const t = m().widget;
  const base = widget.metrics.map(metric).join(', ');
  if (widget.type === 'breakdown' || widget.type === 'table') return t.titleByDimension(base, dimension(widget.dimension));
  if (widget.type === 'trend' && widget.split) return t.titleOverTimeSplit(base, dimension(widget.split));
  return widget.type === 'trend' ? t.titleOverTime(base) : base;
}

function isEmpty(result: QueryResult) {
  const range = result.ranges[0];
  return range.series.length === 0 || range.series.every(s =>
    Object.values(s.totals).every(v => v === null || Number(v) === 0) &&
    s.points.every(p => Object.values(p.values).every(v => v === null || Number(v) === 0)));
}

function Body({ widget, result, granularity, compareLabel, catalog }: { widget: Widget; result: QueryResult; granularity: string; compareLabel: string; catalog: Catalog }) {
  const t = useT();
  const [current, previous] = result.ranges;
  const metric = result.metrics[0];
  const series = current.series[0];
  if (widget.type === 'kpi') {
    const change = previous ? delta(metric.unit, series.totals[metric.id], previous.series[0]?.totals[metric.id] ?? null) : null;
    return <div className="db-kpi">
      <strong>{formatValue(metric.unit, series.totals[metric.id])}</strong>
      {previous && <span className="db-kpi-compare">{change ? <span className={`db-delta db-delta--${change.direction}`}>{change.text}</span> : <span className="db-muted">{t.common.notAvailable}</span>}
        <span className="db-muted">{t.widget.comparedTo(formatValue(metric.unit, previous.series[0]?.totals[metric.id] ?? null))}</span></span>}
      <Sparkline points={series.points} metric={metric.id}/>
    </div>;
  }
  if (widget.type === 'trend') {
    const view = widget.view === 'bar' || widget.view === 'area' ? widget.view : 'line';
    return <>
      <div className="db-headline">{current.series.length === 1 && <strong>{formatValue(metric.unit, series.totals[metric.id])}</strong>}</div>
      <TrendChart view={view} unit={metric.unit} metric={metric.id} granularity={granularity} current={current.series} compare={previous?.series} compareLabel={compareLabel}/>
      {result.metrics.length > 1 && <p className="db-footnote">{t.widget.firstMetricOnly(metric.label)}</p>}
    </>;
  }
  if (widget.type === 'breakdown') {
    const props = { unit: metric.unit, metric: metric.id, points: series.points, comparePoints: previous?.series[0]?.points, topN: widget.topN };
    return widget.view === 'donut' ? <DonutChart {...props}/> : widget.view === 'list' ? <DataList {...props}/> : <BarList {...props}/>;
  }
  const dimension = catalog.dimensions.find(d => d.id === widget.dimension)?.label ?? t.widget.dimensionFallback;
  return <MetricTable metrics={result.metrics} points={series.points} totals={series.totals} comparePoints={previous?.series[0]?.points} dimensionLabel={dimension}/>;
}

type CardProps = { widget: Widget; page: Page; section: Section; catalog: Catalog; store: StoreApi<DashboardState>; preview?: boolean; editing?: boolean; onEdit?(): void; handle?: ReactNode };


export function WidgetCard({ widget, page, section, catalog, store, preview = false, editing = false, onEdit, handle }: CardProps) {
  const context = resolveContext(page, section, widget, catalog.today);
  const query = useMetrics(buildQuery(widget, context));
  const t = useT();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const own = ownSettings(widget);
  const metrics = widget.metrics.map(id => catalog.metrics.find(m => m.id === id)).filter(m => m !== undefined);
  const provisional = metrics.filter(m => m.status === 'provisional');
  const compareLabel = context.comparePeriod ? formatPeriod(context.comparePeriod) : '';
  const ownTitle = (key: ContextKey) => key === 'range' && widget.context.range ? describeRange(widget.context.range)
    : key === 'filters' ? Object.entries(widget.context.filters ?? {}).map(([d, v]) => `${catalog.dimensions.find(x => x.id === d)?.label}: ${v.length ? v.join(', ') : t.common.all}`).join('; ') : '';

  const tools = editing && !preview && <div className="db-card-tools">
    {handle}
    <span className="db-card-tools-right">{confirmDelete
      ? <span className="db-confirm db-confirm--inline" role="group" aria-label={t.widget.deleteGroupAria}>{t.widget.deletePrompt}
          <button type="button" className="db-button db-button--danger db-button--xs" onClick={() => store.getState().removeWidget(widget.id)}>{t.common.yes}</button>
          <button type="button" className="db-button db-button--ghost db-button--xs" autoFocus onClick={() => setConfirmDelete(false)}>{t.common.no}</button></span>
      : <>
        <select className="db-size" aria-label={t.widget.widthAria(widgetTitle(widget, catalog))} title={t.widget.widthTitle} value={widget.size}
          onChange={e => store.getState().updateWidget(widget.id, { size: e.target.value as WidgetSize })}>
          {WIDGET_SIZES.map(s => <option key={s} value={s}>{t.widget.sizes[s]}</option>)}
        </select>
        <button type="button" className="db-icon-button" title={t.widget.copyTitle} aria-label={t.widget.copyAria(widgetTitle(widget, catalog))} onClick={() => store.getState().copyWidget(widget.id)}>⧉</button>
        <button type="button" className="db-icon-button db-icon-button--strong" title={t.widget.configureTitle} aria-label={t.widget.configureAria(widgetTitle(widget, catalog))} onClick={onEdit}>⚙</button>
        <button type="button" className="db-icon-button db-icon-button--danger" title={t.widget.deleteTitle} aria-label={t.widget.deleteAria(widgetTitle(widget, catalog))} onClick={() => setConfirmDelete(true)}>🗑</button>
      </>}</span>
  </div>;

  return <article className={`db-card db-type-${widget.type} ${editing ? 'db-card--editing' : ''}`} aria-busy={query.isFetching}>
    {tools}
    <header className="db-card-head">
      <h3>{widgetTitle(widget, catalog)}</h3>
      <div className="db-badges">
        {provisional.length > 0 && <span className="db-badge db-badge--warn" title={provisional.map(m => `${m.label}: ${m.note}`).join('\n')}>{t.widget.provisional}</span>}
        {own.map(key => <span key={key} className="db-badge db-badge--own" title={ownTitle(key)}>{t.widget.own[key]}</span>)}
        {own.length > 0 && !preview && <button type="button" className="db-icon-button" title={t.widget.resetToSection} aria-label={t.widget.resetToSection} onClick={() => store.getState().resetWidgetContext(widget.id)}>↺</button>}
      </div>
    </header>
    <p className="db-period">{formatPeriod(context.period)}{context.comparePeriod && <span>{t.widget.comparedWith(compareLabel)}</span>}</p>
    <div className="db-card-body">
      {query.isPending ? <div className="db-skeleton" aria-label={t.common.loading}/>
        : query.isError ? <div className="db-error" role="alert"><p>{errorMessage(query.error)}</p><button type="button" onClick={() => query.refetch()}>{t.common.retry}</button></div>
        : isEmpty(query.data) ? <p className="db-empty">{t.widget.empty}{context.period.to >= addDays(catalog.today, -2) && <><br/>{t.widget.emptyRecent}</>}</p>
        : <Body widget={widget} result={query.data} granularity={context.granularity} compareLabel={compareLabel} catalog={catalog}/>}
    </div>
    {query.data && (query.data.warnings.length > 0 || metrics.length > 0) && <details className="db-notes">
      <summary>{query.data.warnings.length ? t.widget.notes(query.data.warnings.length) : t.widget.aboutData}</summary>
      <ul>
        {query.data.warnings.map(w => <li key={w.code}>{w.message}</li>)}
        {metrics.map(m => <li key={m.id}><b>{m.label}</b>{m.status === 'provisional' ? t.widget.statusProvisional : m.status === 'observed' ? t.widget.statusObserved : ''}: {m.note}</li>)}
        {query.data.meta.fetched_at.newest && <li className="db-muted">{t.widget.fetched(formatTime(new Date(query.data.meta.fetched_at.newest), true))}</li>}
      </ul>
    </details>}
  </article>;
}
