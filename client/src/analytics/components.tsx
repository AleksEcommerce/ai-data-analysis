import { type CSSProperties, type ReactNode, useId } from 'react';
import { months, type BarDatum, cohorts } from './demo-data';

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    chart:<><path d="M4 17V9m5 8V4m5 13v-7m5 7V6"/></>,
    home:<><path d="m3 10 9-7 9 7v10H3Z"/><path d="M9 20v-7h6v7"/></>,
    bag:<><path d="M5 7h14l1 14H4Z"/><path d="M8 8V6a4 4 0 0 1 8 0v2"/></>,
    users:<><circle cx="9" cy="7" r="3"/><path d="M3 20v-3a6 6 0 0 1 12 0v3m1-16a3 3 0 0 1 0 6m2 4a5 5 0 0 1 3 5"/></>,
    search:<><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></>,
    calendar:<><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 11h18"/></>,
    chevron:<path d="m8 10 4 4 4-4"/>,
    compare:<><path d="M4 7h16l-4-4M20 17H4l4 4"/></>,
    settings:<><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/></>,
    menu:<path d="M4 6h16M4 12h16M4 18h16"/>,
    dots:<><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
    box:<><path d="m3 7 9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10"/></>,
    globe:<><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18"/></>,
    tag:<><path d="M3 3h8l10 10-8 8L3 11Z"/><circle cx="7" cy="7" r="1"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] || paths.chart}</svg>;
}
export function Card({ title, value, children, wide = false, className = '' }: { title: string; value?: string; children: ReactNode; wide?: boolean; className?: string }) {
  return <section className={`an-card ${wide ? 'an-card--wide' : ''} ${className}`} aria-label={title}><h2>{title}</h2>{value && <div className="an-value">{value}</div>}{children}</section>;
}
export function LineChart({ values, ticks, max, mini = false, label = 'Trend' }: { values:number[]; ticks?:string[]; max?:number; mini?:boolean; label?:string }) {
  const ceiling = max ?? Math.max(...values)*1.2;
  const width=600, height=mini?80:230;
  const points=values.map((n,i)=>[i/(values.length-1)*width, height-n/ceiling*height]);
  // Smooth cubic interpolation; presentation coordinates are independent of data values.
  let d=`M${points[0][0]},${points[0][1]}`;
  for(let i=1;i<points.length;i++) { const [x,y]=points[i], [px,py]=points[i-1]; const mid=(x+px)/2; d+=` C${mid},${py} ${mid},${y} ${x},${y}`; }
  return <div className={`an-line ${mini?'an-line--mini':''}`}>
    {!mini && <div className="an-yaxis">{(ticks??['300K','200K','100K','0']).map(t=><span key={t}>{t}</span>)}</div>}
    <div className="an-line-body"><svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={label}>
      {!mini && [0,1,2,3].map(i=><line key={i} x1="0" x2={width} y1={i*height/3} y2={i*height/3} className="an-gridline"/>)}
      <path d={d} className="an-line-path" vectorEffect="non-scaling-stroke"/></svg>
      {!mini && <div className="an-xaxis">{months.map(m=><span key={m}>{m}</span>)}</div>}
    </div>
  </div>;
}
export function Legend({ label = 'May 6 – Sep 6, 2026' }: { label?: string }) { return <div className="an-legend"><span/>{label}</div>; }
export function Bars({ rows }: { rows: BarDatum[] }) { const max=Math.max(...rows.map(r=>r.value)); return <div className="an-bars">{rows.map(row=><div className="an-bar-item" key={row.label}><div className="an-bar-label" title={row.label}>{row.label}</div><div className="an-bar-track"><div className="an-bar" style={{'--bar-width':`${Math.max(row.value/max*88,.5)}%`} as CSSProperties}/><span>{row.display}</span></div></div>)}</div>; }
export function Donut({ rows, total }: { rows:{label:string;value:number;display:string}[]; total:string }) {
  let offset=0;
  return <div className="an-donut-layout"><div className="an-donut"><svg viewBox="0 0 200 200" role="img" aria-label={rows.map(r=>`${r.label}: ${r.display}`).join(', ')}>{rows.map((r,i)=>{const start=offset;offset+=r.value;return <circle key={r.label} cx="100" cy="100" r="80" pathLength="100" strokeDasharray={`${Math.max(r.value-.5,0)} ${100-r.value+.5}`} strokeDashoffset={-start} className={`an-series-${i+1}`} />;})}</svg><div className="an-donut-total"><strong>{total}</strong><span>—</span></div></div><ul className="an-donut-legend">{rows.map((r,i)=><li key={r.label}><i className={`an-series-bg-${i+1}`}/><span>{r.label}</span><span>{r.display}</span></li>)}</ul></div>;
}
export function DataList({ rows }: { rows:string[][] }) {return <dl className="an-data-list">{rows.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>;}
export function CohortTable() {
 return <div className="an-cohort-scroll"><table className="an-cohort"><thead><tr><th>Cohort</th>{Array.from({length:8},(_,i)=><th key={i}>Month {i}</th>)}</tr></thead><tbody>{cohorts.map((row,i)=><tr key={i}><th>{i===0?'All cohorts':['Mar','Apr','May','Jun','Jul','Aug','Sep','Oct'][i-1]+' 2026'}</th>{Array.from({length:8},(_,j)=><td key={j} style={i>0&&row[j]!==undefined?{'--heat':`${row[j]/15*85}%`} as CSSProperties:undefined}>{row[j]!==undefined?`${row[j]}%`:''}</td>)}</tr>)}</tbody></table></div>;
}
export function Funnel() {
 const id=useId(); const rows=[['Sessions','100%','240,000',100],['Added to cart','8.1%','19,440',46],['Reached checkout','6.2%','14,880',40],['Completed checkout','3.6%','8,640',33]] as const;
 return <div className="an-funnel">{rows.map(([name,rate,total,height],i)=><div className="an-funnel-stage" key={name}><span title={name}>{name}</span><strong>{rate}</strong><small>{total}</small><svg viewBox="0 0 100 130" preserveAspectRatio="none" role="img" aria-label={name}><defs><linearGradient id={`${id}-${i}`}><stop stopColor="var(--an-funnel-color)"/><stop offset="1" stopColor="var(--an-funnel-fade)"/></linearGradient></defs><path d={`M0 ${130-height}H75L100 ${130-height+12}V130H0Z`} fill={`url(#${id}-${i})`}/></svg></div>)}</div>;
}
