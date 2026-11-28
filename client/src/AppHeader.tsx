import { useT } from './i18n';

export function AppHeader() {
  const t = useT();
  const pages = [
    { href: '/dashboard', label: t.app.navDashboard },
    { href: '/analytics-preview', label: 'Analytics Preview' },
    { href: '/bigquery-report', label: 'BigQuery JSON' },
  ];
  const current = location.pathname === '/' ? '/dashboard' : location.pathname;
  return <header className="app-header">
    <span className="brand">Shopify Analytics</span>
    <nav aria-label={t.app.navAria}>{pages.map(page =>
      <a key={page.href} href={page.href} aria-current={current === page.href ? 'page' : undefined}>{page.label}</a>
    )}</nav>
    <span className="badge">React · Puremetics</span>
  </header>;
}
