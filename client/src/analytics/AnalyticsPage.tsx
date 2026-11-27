import { useEffect, useState } from 'react';
import { Bars, Card, CohortTable, DataList, Donut, Funnel, Icon, Legend, LineChart } from './components';
import { breakdown, channels, devices, landing, locations, products, referrers, series, socialSales, socialSessions } from './demo-data';
import './tokens.css';
import './analytics.css';

export default function AnalyticsPage() {
  const [collapsed,setCollapsed]=useState(false);
  useEffect(() => { document.title = 'Analytics Preview — Puremetics'; }, []);
  const nav=[['home','Home'],['bag','Orders'],['box','Products'],['users','Customers'],['chart','Growth'],['tag','Discounts'],['box','Content'],['globe','Markets'],['chart','Finance']] as const;
  return <div className={`analytics-shell ${collapsed?'analytics-shell--collapsed':''}`}>
    <aside className="an-sidebar"><div className="an-sidebar-head"><span className="an-logo">P</span><button aria-label="Collapse navigation" onClick={()=>setCollapsed(!collapsed)}><Icon name="menu"/></button></div>
      <div className="an-search"><Icon name="search"/><span>Search</span><kbd>⌘ K</kbd></div>
      <nav className="an-nav" aria-label="Main navigation">{nav.map(([icon,label])=><span className="an-nav-item" key={label}><Icon name={icon}/><span>{label}</span></span>)}
        <a href="/analytics-preview" className="an-nav-item an-nav-item--active" aria-current="page"><Icon name="chart"/><span>Analytics</span></a><div className="an-subnav"><span>Reports</span><span>Live View</span></div>
        <p className="an-nav-caption">Workspace</p><a className="an-nav-item" href="/bigquery-report"><Icon name="box"/><span>BigQuery JSON</span></a>
      </nav><div className="an-sidebar-bottom"><span className="an-nav-item"><Icon name="settings"/><span>Settings</span></span><div className="an-store"><span>P</span><strong>Puremetics</strong><Icon name="chevron"/></div></div>
    </aside>
    <div className="an-workspace">
      <header className="an-header"><div className="an-heading"><Icon name="chart"/><h1>Analytics</h1><span className="an-demo">Design preview · Demo data</span></div><a className="an-header-link" href="/bigquery-report">BigQuery JSON</a></header>
      <main className="an-main">
        <div className="an-controls"><label className="an-filter"><Icon name="calendar"/><select aria-label="Date range" defaultValue="May 6 – Sep 6, 2026"><option>May 6 – Sep 6, 2026</option><option>Last 30 days</option><option>This month</option></select><Icon name="chevron" size={14}/></label><label className="an-filter"><Icon name="compare"/><select aria-label="Comparison"><option>No comparison</option><option>Previous period</option><option>Previous year</option></select><Icon name="chevron" size={14}/></label><label className="an-filter"><Icon name="globe"/><select aria-label="Currency"><option>USD $</option><option>EUR €</option></select><Icon name="chevron" size={14}/></label><span className="an-filter-note">Layout only — filters do not recalculate demo data</span></div>
        <div className="an-metrics">{[['Gross sales','$1,080,000.00',series.sales],['Returning customer rate','30.5%',series.conversion],['Orders fulfilled','22,900',series.sessions],['Orders','21,800',series.sales]].map(([title,value,values])=><Card key={title as string} title={title as string} className="an-kpi"><strong>{value as string}</strong><LineChart mini values={values as number[]}/></Card>)}</div>
        <div className="an-dashboard">
          <Card title="Total sales over time" value="$900,000.00" wide className="an-hero"><LineChart values={series.sales} max={300} ticks={['$300K','$200K','$100K','$0']} label="Demo total sales over time"/><Legend/></Card>
          <Card title="Total sales breakdown"><DataList rows={breakdown}/></Card>
          <Card title="Total sales by sales channel"><Donut rows={channels} total="$900K"/></Card>
          <Card title="Average order value over time" value="$37.28"><LineChart values={series.aov} max={60} ticks={['$60','$40','$20','$0']}/><Legend/></Card>
          <Card title="Total sales by product"><Bars rows={products}/></Card>
          <Card title="Sessions over time" value="240,000"><LineChart values={series.sessions} max={100} ticks={['100K','66K','33K','0']}/><Legend/></Card>
          <Card title="Conversion rate over time" value="3.60%"><LineChart values={series.conversion} max={6} ticks={['6%','4%','2%','0%']}/><Legend/></Card>
          <Card title="Conversion rate breakdown" value="3.60%"><Funnel/></Card>
          <Card title="Sessions by device type"><Donut rows={devices} total="240K"/></Card>
          <Card title="Sessions by location"><Bars rows={locations}/></Card>
          <Card title="Total sales by social referrer"><Bars rows={socialSales}/></Card>
          <Card title="Customer cohort analysis" wide><CohortTable/></Card>
          <Card title="Sessions by landing page"><div className="an-landing"><DataList rows={landing}/></div></Card>
          <Card title="Sessions by social referrer"><Bars rows={socialSessions}/></Card>
          <Card title="Total sales by referrer"><Bars rows={referrers.map(r=>({...r,display:'$'+r.display}))}/></Card>
          <Card title="Performance by marketing channel"><div className="an-stacks">{['Unattributed','Meta Ads','Google','Google Ads','Email'].map((name,i)=><div key={name}><span>{name}</span><div className="an-stack"><i className={`an-series-bg-${i%4+1}`} style={{width:`${90-i*16}%`}}/><i className={`an-series-bg-${(i+1)%4+1}`} style={{width:'3%'}}/><small>{['$470K','$170K','$82K','$42K','$41K'][i]}</small></div></div>)}</div><div className="an-multi-legend">{['Unattributed','Unknown','Direct','Paid'].map((l,i)=><span key={l}><i className={`an-series-bg-${i+1}`}/>{l}</span>)}</div></Card>
          <Card title="Sessions by referrer"><Bars rows={referrers}/></Card>
          <Card title="Total sales by POS location"><div className="an-column-chart"><div className="an-column-axis"><span>$10K</span><span>$8K</span><span>$6K</span><span>$4K</span><span>$2K</span><span>$0</span></div><div className="an-column-body"><div className="an-column"/><span>Retail store</span></div></div></Card>
          <Card title="Products by sell-through rate"><Bars rows={products.map(p=>({...p,value:100,display:'100%'}))}/></Card>
          <Card title="POS staff sales total"><Bars rows={[{label:'Retail team · Store',value:85,display:'$8.5K'}]}/></Card>
        </div>
        <footer className="an-footer">Shopify Analytics visual reference · Synthetic demonstration data · Not connected to BigQuery</footer>
      </main>
    </div>
  </div>;
}
