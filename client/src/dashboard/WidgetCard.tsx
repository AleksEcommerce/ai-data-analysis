import { useState, type ReactNode } from 'react';
import type { StoreApi } from 'zustand';
import { useMetrics, type Catalog, type QueryResult } from './api';
import { BarList, DataList, DonutChart, MetricTable, Sparkline, TrendChart } from './charts';
import { delta, formatPeriod, formatValue } from './format';
import { buildQuery, ownSettings, resolveContext } from './model';
import { addDays, describeRange } from './dates';
import type { DashboardState } from './store';
import { WIDGET_SIZES, type ContextKey, type Page, type Section, type Widget, type WidgetSize } from './types';

const OWN_LABELS: Record<ContextKey, string> = { range: 'свой период', compare: 'своё сравнение', granularity: 'свой шаг', filters: 'свои фильтры' };

export function widgetTitle(widget: Widget, catalog: Catalog) {
  if (widget.title) return widget.title;
  const metric = (id: string) => catalog.metrics.find(m => m.id === id)?.label ?? id;
  const dimension = (id?: string) => catalog.dimensions.find(d => d.id === id)?.label.toLowerCase() ?? '';
  const base = widget.metrics.map(metric).join(', ');
  if (widget.type === 'breakdown' || widget.type === 'table') return `${base} по: ${dimension(widget.dimension)}`;
  if (widget.type === 'trend' && widget.split) return `${base} по времени: ${dimension(widget.split)}`;
  return widget.type === 'trend' ? `${base} по времени` : base;
}

function isEmpty(result: QueryResult) {
  const range = result.ranges[0];
  return range.series.length === 0 || range.series.every(s =>
    Object.values(s.totals).every(v => v === null || Number(v) === 0) &&
    s.points.every(p => Object.values(p.values).every(v => v === null || Number(v) === 0)));
}

function Body({ widget, result, granularity, compareLabel, catalog }: { widget: Widget; result: QueryResult; granularity: string; compareLabel: string; catalog: Catalog }) {
  const [current, previous] = result.ranges;
  const metric = result.metrics[0];
  const series = current.series[0];
  if (widget.type === 'kpi') {
    const change = previous ? delta(metric.unit, series.totals[metric.id], previous.series[0]?.totals[metric.id] ?? null) : null;
    return <div className="db-kpi">
      <strong>{formatValue(metric.unit, series.totals[metric.id])}</strong>
      {previous && <span className="db-kpi-compare">{change ? <span className={`db-delta db-delta--${change.direction}`}>{change.text}</span> : <span className="db-muted">н/д</span>}
        <span className="db-muted"> к {formatValue(metric.unit, previous.series[0]?.totals[metric.id] ?? null)}</span></span>}
      <Sparkline points={series.points} metric={metric.id}/>
    </div>;
  }
  if (widget.type === 'trend') {
    const view = widget.view === 'bar' || widget.view === 'area' ? widget.view : 'line';
    return <>
      <div className="db-headline">{current.series.length === 1 && <strong>{formatValue(metric.unit, series.totals[metric.id])}</strong>}</div>
      <TrendChart view={view} unit={metric.unit} metric={metric.id} granularity={granularity} current={current.series} compare={previous?.series} compareLabel={compareLabel}/>
      {result.metrics.length > 1 && <p className="db-footnote">На графике первый показатель: {metric.label}.</p>}
    </>;
  }
  if (widget.type === 'breakdown') {
    const props = { unit: metric.unit, metric: metric.id, points: series.points, comparePoints: previous?.series[0]?.points, topN: widget.topN };
    return widget.view === 'donut' ? <DonutChart {...props}/> : widget.view === 'list' ? <DataList {...props}/> : <BarList {...props}/>;
  }
  const dimension = catalog.dimensions.find(d => d.id === widget.dimension)?.label ?? 'Разрез';
  return <MetricTable metrics={result.metrics} points={series.points} totals={series.totals} comparePoints={previous?.series[0]?.points} dimensionLabel={dimension}/>;
}

type CardProps = { widget: Widget; page: Page; section: Section; catalog: Catalog; store: StoreApi<DashboardState>; preview?: boolean; editing?: boolean; onEdit?(): void; handle?: ReactNode };

const SIZE_SHORT: Record<WidgetSize, string> = { S: 'Ширина ¼', M: 'Ширина ⅓', H: 'Ширина ½', L: 'Ширина ⅔', T: 'Ширина ¾', XL: 'Вся ширина' };

export function WidgetCard({ widget, page, section, catalog, store, preview = false, editing = false, onEdit, handle }: CardProps) {
  const context = resolveContext(page, section, widget, catalog.today);
  const query = useMetrics(buildQuery(widget, context));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const own = ownSettings(widget);
  const metrics = widget.metrics.map(id => catalog.metrics.find(m => m.id === id)).filter(m => m !== undefined);
  const provisional = metrics.filter(m => m.status === 'provisional');
  const compareLabel = context.comparePeriod ? formatPeriod(context.comparePeriod) : '';
  const ownTitle = (key: ContextKey) => key === 'range' && widget.context.range ? describeRange(widget.context.range)
    : key === 'filters' ? Object.entries(widget.context.filters ?? {}).map(([d, v]) => `${catalog.dimensions.find(x => x.id === d)?.label}: ${v.length ? v.join(', ') : 'все'}`).join('; ') : '';

  const tools = editing && !preview && <div className="db-card-tools">
    {handle}
    <span className="db-card-tools-right">{confirmDelete
      ? <span className="db-confirm db-confirm--inline" role="group" aria-label="Подтверждение удаления">Удалить?
          <button type="button" className="db-button db-button--danger db-button--xs" onClick={() => store.getState().removeWidget(widget.id)}>Да</button>
          <button type="button" className="db-button db-button--ghost db-button--xs" autoFocus onClick={() => setConfirmDelete(false)}>Нет</button></span>
      : <>
        <select className="db-size" aria-label={`Ширина виджета «${widgetTitle(widget, catalog)}»`} title="Ширина" value={widget.size}
          onChange={e => store.getState().updateWidget(widget.id, { size: e.target.value as WidgetSize })}>
          {WIDGET_SIZES.map(s => <option key={s} value={s}>{SIZE_SHORT[s]}</option>)}
        </select>
        <button type="button" className="db-icon-button" title="Копировать виджет" aria-label={`Копировать виджет «${widgetTitle(widget, catalog)}»`} onClick={() => store.getState().copyWidget(widget.id)}>⧉</button>
        <button type="button" className="db-icon-button db-icon-button--strong" title="Настроить виджет" aria-label={`Настроить виджет «${widgetTitle(widget, catalog)}»`} onClick={onEdit}>⚙</button>
        <button type="button" className="db-icon-button db-icon-button--danger" title="Удалить виджет" aria-label={`Удалить виджет «${widgetTitle(widget, catalog)}»`} onClick={() => setConfirmDelete(true)}>🗑</button>
      </>}</span>
  </div>;

  return <article className={`db-card db-type-${widget.type} ${editing ? 'db-card--editing' : ''}`} aria-busy={query.isFetching}>
    {tools}
    <header className="db-card-head">
      <h3>{widgetTitle(widget, catalog)}</h3>
      <div className="db-badges">
        {provisional.length > 0 && <span className="db-badge db-badge--warn" title={provisional.map(m => `${m.label}: ${m.note}`).join('\n')}>предварительно</span>}
        {own.map(key => <span key={key} className="db-badge db-badge--own" title={ownTitle(key)}>{OWN_LABELS[key]}</span>)}
        {own.length > 0 && !preview && <button type="button" className="db-icon-button" title="Вернуть к настройкам секции" aria-label="Вернуть к настройкам секции" onClick={() => store.getState().resetWidgetContext(widget.id)}>↺</button>}
      </div>
    </header>
    <p className="db-period">{formatPeriod(context.period)}{context.comparePeriod && <span> · сравнение с {compareLabel}</span>}</p>
    <div className="db-card-body">
      {query.isPending ? <div className="db-skeleton" aria-label="Загрузка"/>
        : query.isError ? <div className="db-error" role="alert"><p>{query.error.message}</p><button type="button" onClick={() => query.refetch()}>Повторить</button></div>
        : isEmpty(query.data) ? <p className="db-empty">Нет данных за период.{context.period.to >= addDays(catalog.today, -2) && <><br/>Последние дни могут быть ещё не загружены в источник.</>}</p>
        : <Body widget={widget} result={query.data} granularity={context.granularity} compareLabel={compareLabel} catalog={catalog}/>}
    </div>
    {query.data && (query.data.warnings.length > 0 || metrics.length > 0) && <details className="db-notes">
      <summary>{query.data.warnings.length ? `Примечания (${query.data.warnings.length})` : 'О данных'}</summary>
      <ul>
        {query.data.warnings.map(w => <li key={w.code}>{w.message}</li>)}
        {metrics.map(m => <li key={m.id}><b>{m.label}</b>{m.status === 'provisional' ? ' (предварительно)' : m.status === 'observed' ? ' (не подтверждено аналитиком)' : ''}: {m.note}</li>)}
        {query.data.meta.fetched_at.newest && <li className="db-muted">Получено из источника: {new Date(query.data.meta.fetched_at.newest).toLocaleString('ru-RU')}. Это не время обновления источника.</li>}
      </ul>
    </details>}
  </article>;
}
