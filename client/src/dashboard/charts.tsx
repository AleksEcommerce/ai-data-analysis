// Native SVG/CSS charts styled by design tokens (client/src/analytics/tokens.css).
import { useMemo, useState, type CSSProperties } from 'react';
import { useT } from '../i18n';
import { formatBucket, formatCompact, formatValue, delta, niceMax, type Unit, type Value } from './format';
import type { Point, Series } from './api';

const toNumber = (v: Value) => (v === null ? null : Number(v));
const SERIES = 4;

export function Sparkline({ points, metric }: { points: Point[]; metric: string }) {
  const values = points.map(p => toNumber(p.values[metric]) ?? 0);
  if (values.length < 2) return null;
  const max = Math.max(...values), min = Math.min(0, ...values);
  const span = max - min || 1;
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1)) * 100},${40 - ((v - min) / span) * 40}`).join(' ');
  return <svg className="db-spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true"><path d={d} vectorEffect="non-scaling-stroke"/></svg>;
}

type TrendProps = {
  view: 'line' | 'bar' | 'area';
  unit: Unit;
  metric: string;
  granularity: string;
  current: Series[];
  compare?: Series[];
  compareLabel?: string;
};

/** Time series; comparison periods are aligned by position (day 1 with day 1). */
export function TrendChart({ view, unit, metric, granularity, current, compare, compareLabel }: TrendProps) {
  const t = useT();
  const [hover, setHover] = useState<number | null>(null);
  const width = 600, height = 220;
  const length = Math.max(...current.map(s => s.points.length), ...(compare ?? []).map(s => s.points.length), 1);
  const all = [...current, ...(compare ?? [])].flatMap(s => s.points.map(p => toNumber(p.values[metric]) ?? 0));
  const max = niceMax(Math.max(0, ...all));
  const min = Math.min(0, ...all) < 0 ? -niceMax(-Math.min(...all)) : 0;
  const y = (v: number) => height - ((v - min) / (max - min)) * height;
  const x = (i: number) => (length === 1 ? width / 2 : (i / (length - 1)) * width);
  const slot = width / length;
  const groups = current.length + (compare?.length ?? 0);
  const ticks = [0, 1, 2, 3, 4].map(i => max - ((max - min) * i) / 4); // quarters of a nice maximum stay round
  const labels = current[0]?.points ?? [];
  const every = Math.ceil(labels.length / 6);
  const labelLeft = (i: number) => (view === 'bar' ? ((i + 0.5) / length) * 100 : (x(i) / width) * 100);

  const path = (s: Series) => s.points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(toNumber(p.values[metric]) ?? 0)}`).join(' ');
  const lines = (list: Series[], dashed: boolean) => list.map((s, i) => {
    const cls = `db-series-${(i % SERIES) + 1}`;
    if (view === 'bar') {
      const offset = dashed ? current.length + i : i;
      const w = (slot * 0.8) / groups;
      return <g key={`${dashed}${s.key}`} className={`${cls} ${dashed ? 'db-compare' : ''}`}>{s.points.map((p, j) => {
        const v = toNumber(p.values[metric]) ?? 0;
        return <rect key={p.key} x={j * slot + slot * 0.1 + offset * w} width={Math.max(w - 1, 1)} y={Math.min(y(v), y(0))} height={Math.abs(y(v) - y(0))}/>;
      })}</g>;
    }
    return <g key={`${dashed}${s.key}`} className={`${cls} ${dashed ? 'db-compare' : ''}`}>
      {view === 'area' && !dashed && <path className="db-area" d={`${path(s)} L${x(s.points.length - 1)},${y(0)} L${x(0)},${y(0)} Z`}/>}
      <path className="db-line" d={path(s)} vectorEffect="non-scaling-stroke"/>
    </g>;
  });

  const onMove = (event: React.MouseEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = (event.clientX - box.left) / box.width;
    setHover(Math.max(0, Math.min(length - 1, view === 'bar' ? Math.floor(ratio * length) : Math.round(ratio * (length - 1)))));
  };
  const hoverLeft = hover === null ? 0 : view === 'bar' ? ((hover + 0.5) / length) * 100 : (x(hover) / width) * 100;

  return <div className="db-trend">
    <div className="db-yaxis">{ticks.map((t, i) => <span key={i}>{formatCompact(unit, t)}</span>)}</div>
    <div className="db-trend-body">
      <div className="db-plot">
        <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={t.chart.timeAria} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
          {[0, 1, 2, 3, 4].map(i => <line key={i} className="db-grid" x1="0" x2={width} y1={(i * height) / 4} y2={(i * height) / 4} vectorEffect="non-scaling-stroke"/>)}
          {min < 0 && <line className="db-zero" x1="0" x2={width} y1={y(0)} y2={y(0)} vectorEffect="non-scaling-stroke"/>}
          {compare && lines(compare, true)}
          {lines(current, false)}
          {hover !== null && view !== 'bar' && <line className="db-cursor" x1={x(hover)} x2={x(hover)} y1="0" y2={height} vectorEffect="non-scaling-stroke"/>}
        </svg>
        {hover !== null && <div className="db-tooltip" style={{ left: `${hoverLeft}%` } as CSSProperties} role="status">
          {[...current.map(s => ({ s, cmp: false })), ...(compare ?? []).map(s => ({ s, cmp: true }))].map(({ s, cmp }, i) => {
            const p = s.points[hover];
            if (!p) return null;
            return <div key={`${cmp}${s.key}`}><i className={`db-dot db-series-bg-${(i % (current.length || 1)) % SERIES + 1} ${cmp ? 'db-dot--compare' : ''}`}/>
              <span>{formatBucket(granularity, p.key)}{p.partial ? '*' : ''}{current.length > 1 ? ` · ${s.label}` : ''}</span><strong>{formatValue(unit, p.values[metric])}</strong></div>;
          })}
        </div>}
      </div>
      <div className="db-xaxis">{labels.map((p, i) => i % every === 0 && <span key={p.key} style={{ left: `${labelLeft(i)}%` } as CSSProperties}>{formatBucket(granularity, p.key)}</span>)}</div>
      {(current.length > 1 || compare) && <div className="db-legend">
        {current.map((s, i) => <span key={s.key}><i className={`db-series-bg-${(i % SERIES) + 1}`}/>{current.length > 1 ? s.label : t.chart.period}</span>)}
        {compare && <span><i className="db-legend-dash"/>{compareLabel ?? t.chart.comparison}</span>}
      </div>}
      {labels.some(p => p.partial) && <p className="db-footnote">{t.chart.partial}</p>}
    </div>
  </div>;
}

type BreakdownProps = { unit: Unit; metric: string; points: Point[]; comparePoints?: Point[]; topN?: number };

export function BarList({ unit, metric, points, comparePoints, topN = 10 }: BreakdownProps) {
  const t = useT();
  const shown = points.slice(0, topN);
  const max = Math.max(...shown.map(p => Math.abs(toNumber(p.values[metric]) ?? 0)), 1e-9);
  const previous = new Map(comparePoints?.map(p => [p.key, p.values[metric]]));
  return <div className="db-bars">
    {shown.map(p => {
      const v = toNumber(p.values[metric]) ?? 0;
      const change = comparePoints ? delta(unit, p.values[metric], previous.get(p.key) ?? null) : null;
      return <div className="db-bar-row" key={p.key}>
        <div className="db-bar-label" title={p.label}>{p.label}</div>
        <div className="db-bar-track">
          <div className={`db-bar ${v < 0 ? 'db-bar--negative' : ''}`} style={{ '--bar': `${Math.max((Math.abs(v) / max) * 78, 0.5)}%` } as CSSProperties}/>
          <span>{formatValue(unit, p.values[metric])}</span>
          {change && <small className={`db-delta db-delta--${change.direction}`}>{change.text}</small>}
        </div>
      </div>;
    })}
    {points.length > shown.length && <p className="db-footnote">{t.chart.shown(shown.length, points.length)}</p>}
  </div>;
}

export function DonutChart({ unit, metric, points }: BreakdownProps) {
  const t = useT();
  const top = points.slice(0, SERIES - 1);
  const restValue = points.slice(SERIES - 1).reduce((sum, p) => sum + Math.max(toNumber(p.values[metric]) ?? 0, 0), 0);
  const slices = [...top.map(p => ({ key: p.key, label: p.label, value: Math.max(toNumber(p.values[metric]) ?? 0, 0), raw: p.values[metric] })),
    ...(points.length > SERIES - 1 ? [{ key: 'rest', label: t.chart.others(points.length - SERIES + 1), value: restValue, raw: restValue as Value }] : [])];
  const total = slices.reduce((s, x) => s + x.value, 0);
  const negative = points.some(p => (toNumber(p.values[metric]) ?? 0) < 0);
  let offset = 0;
  return <div className="db-donut-layout">
    <div className="db-donut">
      <svg viewBox="0 0 200 200" role="img" aria-label={slices.map(s => `${s.label}: ${formatValue(unit, s.raw)}`).join(', ')}>
        {total > 0 && slices.map((s, i) => {
          const share = (s.value / total) * 100, start = offset;
          offset += share;
          return <circle key={s.key} cx="100" cy="100" r="80" pathLength="100" strokeDasharray={`${Math.max(share - 0.6, 0)} ${100 - share + 0.6}`} strokeDashoffset={-start} className={`db-series-${(i % SERIES) + 1}`}/>;
        })}
      </svg>
      <div className="db-donut-total"><strong>{unit === 'count' ? formatValue(unit, total) : formatCompact(unit, total)}</strong></div>
    </div>
    <ul className="db-donut-legend">{slices.map((s, i) => <li key={s.key}><i className={`db-series-bg-${(i % SERIES) + 1}`}/><span title={s.label}>{s.label}</span>
      <span>{formatValue(unit, s.raw)} · {total ? Math.round((s.value / total) * 100) : 0}%</span></li>)}</ul>
    {negative && <p className="db-footnote">{t.chart.negativeDonut}</p>}
  </div>;
}

export function DataList({ unit, metric, points, comparePoints, topN = 10 }: BreakdownProps) {
  const previous = new Map(comparePoints?.map(p => [p.key, p.values[metric]]));
  return <dl className="db-list">{points.slice(0, topN).map(p => {
    const change = comparePoints ? delta(unit, p.values[metric], previous.get(p.key) ?? null) : null;
    return <div key={p.key}><dt title={p.label}>{p.label}</dt><dd>{formatValue(unit, p.values[metric])}{change && <small className={`db-delta db-delta--${change.direction}`}>{change.text}</small>}</dd></div>;
  })}</dl>;
}

type TableProps = { metrics: { id: string; label: string; unit: Unit }[]; points: Point[]; totals: Record<string, Value>; comparePoints?: Point[]; dimensionLabel: string };

export function MetricTable({ metrics, points, totals, comparePoints, dimensionLabel }: TableProps) {
  const t = useT();
  const [sort, setSort] = useState<{ id: string; desc: boolean }>({ id: metrics[0]?.id, desc: true });
  const previous = useMemo(() => new Map(comparePoints?.map(p => [p.key, p])), [comparePoints]);
  const rows = useMemo(() => [...points].sort((a, b) => {
    const av = toNumber(a.values[sort.id]) ?? -Infinity, bv = toNumber(b.values[sort.id]) ?? -Infinity;
    return sort.desc ? bv - av : av - bv;
  }), [points, sort]);
  return <div className="db-table-scroll"><table className="db-table">
    <thead><tr><th scope="col">{dimensionLabel}</th>{metrics.map(m => <th scope="col" key={m.id} aria-sort={sort.id === m.id ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" onClick={() => setSort(s => ({ id: m.id, desc: s.id === m.id ? !s.desc : true }))}>{m.label}{sort.id === m.id ? (sort.desc ? ' ↓' : ' ↑') : ''}</button></th>)}</tr></thead>
    <tbody>{rows.map(p => <tr key={p.key}><th scope="row" title={p.label}>{p.label}</th>{metrics.map(m => {
      const change = comparePoints ? delta(m.unit, p.values[m.id], previous.get(p.key)?.values[m.id] ?? null) : null;
      return <td key={m.id}>{formatValue(m.unit, p.values[m.id])}{change && <small className={`db-delta db-delta--${change.direction}`}>{change.text}</small>}</td>;
    })}</tr>)}</tbody>
    <tfoot><tr><th scope="row">{t.chart.total}</th>{metrics.map(m => <td key={m.id}>{formatValue(m.unit, totals[m.id])}</td>)}</tr></tfoot>
  </table></div>;
}
