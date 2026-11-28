import { useCallback, useEffect, useMemo, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { useStore, type StoreApi } from 'zustand';
import { mergePeriods, queryClient, refreshPeriods, useCatalog, type Catalog } from './api';
import { createDashboardStore, type DashboardState } from './store';
import { resolveContext } from './model';
import { describeRange } from './dates';
import { formatDay, formatPeriod } from './format';
import { WidgetCard } from './WidgetCard';
import { AddWidgetPanel, PageEditor, SectionEditor, WidgetEditor } from './editors';
import type { Page, Period, Section } from './types';
import '../analytics/tokens.css';
import './dashboard.css';

export default function DashboardRoot() {
  useEffect(() => { document.title = 'Дашборд · Puremetics'; }, []);
  return <QueryClientProvider client={queryClient}><DashboardLoader/></QueryClientProvider>;
}

function DashboardLoader() {
  const catalog = useCatalog();
  if (catalog.isPending) return <div className="db-shell"><main className="db-main"><div className="db-skeleton db-skeleton--page" aria-label="Загрузка"/></main></div>;
  if (catalog.isError) return <div className="db-shell"><main className="db-main"><div className="db-error" role="alert"><p>{catalog.error.message}</p><button type="button" onClick={() => catalog.refetch()}>Повторить</button></div></main></div>;
  return <Board catalog={catalog.data}/>;
}

type Panel = { kind: 'page' } | { kind: 'section'; id: string } | { kind: 'widget'; id: string } | { kind: 'add'; sectionId: string } | null;
type OpenPanel = (panel: Panel) => void;

function allPeriods(page: Page, today: string): Period[] {
  return page.sections.flatMap(section => [undefined, ...section.widgets].flatMap(widget => {
    const c = resolveContext(page, section, widget, today);
    return c.comparePeriod ? [c.period, c.comparePeriod] : [c.period];
  }));
}

function Board({ catalog }: { catalog: Catalog }) {
  const store = useMemo(() => createDashboardStore({ today: catalog.today }), [catalog.today]);
  const page = useStore(store, s => s.page);
  const notice = useStore(store, s => s.notice);
  const canUndo = useStore(store, s => s.past.length > 0);
  const [refresh, setRefresh] = useState<{ busy: boolean; error?: string; done?: string }>({ busy: false });
  const [confirmReset, setConfirmReset] = useState(false);
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const close = useCallback(() => setPanel(null), []);

  async function reload() {
    setRefresh({ busy: true });
    try {
      await refreshPeriods(mergePeriods(allPeriods(page, catalog.today)));
      setRefresh({ busy: false, done: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) });
    } catch (error) {
      setRefresh({ busy: false, error: error instanceof Error ? error.message : 'Не удалось обновить данные.' });
    }
  }

  return <div className="db-shell">
    <main className="db-main">
      <div className="db-toolbar">
        <div>
          <h1>{page.title}</h1>
          <p className="db-muted">Сегодня {formatDay(catalog.today)} ({catalog.time_zone}) · по умолчанию: {describeRange(page.context.range)}</p>
        </div>
        <div className="db-actions">
          {catalog.source_mode.mode === 'fixture' && <span className="db-badge db-badge--warn" title="METRICS_FIXTURE_FILE">Режим разработки: данные из файла</span>}
          {refresh.done && !refresh.busy && <span className="db-muted">Обновлено в {refresh.done}</span>}
          {canUndo && <button type="button" className="db-button db-button--ghost" onClick={() => store.getState().undo()} title="Отменить последнее изменение раскладки">↶ Отменить</button>}
          <button type="button" className={`db-button ${editing ? '' : 'db-button--ghost'}`} aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? 'Готово' : 'Настроить доску'}</button>
          <button type="button" className="db-button" onClick={reload} disabled={refresh.busy}>{refresh.busy ? 'Обновляем…' : 'Обновить данные'}</button>
          {editing && <button type="button" className="db-button db-button--ghost" onClick={() => setPanel({ kind: 'page' })}>Настройки страницы</button>}
          {confirmReset
            ? <span className="db-confirm">Сбросить раскладку? <button type="button" className="db-button db-button--danger" onClick={() => { store.getState().resetLayout(); setConfirmReset(false); }}>Сбросить</button><button type="button" className="db-button db-button--ghost" onClick={() => setConfirmReset(false)}>Отмена</button></span>
            : <button type="button" className="db-button db-button--ghost" onClick={() => setConfirmReset(true)}>Сбросить раскладку</button>}
        </div>
      </div>
      {refresh.error && <div className="db-error" role="alert"><p>{refresh.error}</p></div>}
      {notice && <div className="db-banner" role="status">{notice} <button type="button" className="db-link" onClick={() => store.getState().dismissNotice()}>Понятно</button></div>}
      <p className="db-banner db-banner--info">Альфа-версия. Метка «предварительно» означает, что формула или смысл показателя ещё не подтверждены аналитиком. Подробности в «Примечаниях» каждого виджета.</p>
      {page.sections.map(section => <SectionView key={section.id} section={section} page={page} catalog={catalog} store={store} editing={editing} open={setPanel}/>)}
      {page.sections.length === 0 && <p className="db-empty">На странице нет секций.</p>}
      {editing && <button type="button" className="db-add-section" onClick={() => store.getState().addSection({ title: 'Новая секция' })}>+ Добавить секцию</button>}
    </main>
    {panel?.kind === 'page' && <PageEditor store={store} catalog={catalog} onClose={close}/>}
    {panel?.kind === 'section' && <SectionEditor store={store} catalog={catalog} sectionId={panel.id} onClose={close}/>}
    {panel?.kind === 'widget' && <WidgetEditor store={store} catalog={catalog} widgetId={panel.id} onClose={close}/>}
    {panel?.kind === 'add' && <AddWidgetPanel store={store} catalog={catalog} sectionId={panel.sectionId} onClose={close}/>}
  </div>;
}

function SectionView({ section, page, catalog, store, editing, open }: { section: Section; page: Page; catalog: Catalog; store: StoreApi<DashboardState>; editing: boolean; open: OpenPanel }) {
  const context = resolveContext(page, section, undefined, catalog.today);
  const label = (dimension: string, key: string) => catalog.dimensions.find(d => d.id === dimension)?.values.find(v => v.key === key)?.label ?? key;
  const filters = Object.entries(context.filters).map(([d, values]) =>
    `${catalog.dimensions.find(x => x.id === d)?.label}: ${values!.map(v => label(d, v)).join(', ')}`);
  const bodyId = `section-${section.id}`;
  const [confirmDelete, setConfirmDelete] = useState(false);
  return <section className={`db-section ${section.collapsed ? 'db-section--collapsed' : ''} ${editing ? 'db-section--editing' : ''}`} aria-labelledby={`${bodyId}-title`}>
    <header className="db-section-head">
      <button type="button" className="db-collapse" aria-expanded={!section.collapsed} aria-controls={bodyId}
        onClick={() => store.getState().updateSection(section.id, { collapsed: !section.collapsed })}>{section.collapsed ? '▸' : '▾'}</button>
      <h2 id={`${bodyId}-title`}>{section.title}</h2>
      <span className="db-chip" title={section.context.range ? 'Период задан в секции' : 'Период страницы'}>
        {section.context.range?.kind === 'relative' || !section.context.range ? `${describeRange(section.context.range ?? page.context.range)}: ` : ''}{formatPeriod(context.period)}
        {section.context.range && <span className="db-own">своя</span>}
      </span>
      {context.comparePeriod && <span className="db-chip">сравнение: {formatPeriod(context.comparePeriod)}</span>}
      {filters.map(f => <span className="db-chip db-chip--filter" key={f}>{f}</span>)}
      <span className="db-muted db-count">{section.widgets.length} видж.</span>
      {editing && <span className="db-section-actions">
        <button type="button" className="db-button db-button--ghost" onClick={() => open({ kind: 'add', sectionId: section.id })}>+ Виджет</button>
        <button type="button" className="db-button db-button--ghost" onClick={() => open({ kind: 'section', id: section.id })}>Настроить секцию</button>
        {confirmDelete
          ? <span className="db-confirm" role="group" aria-label="Подтверждение удаления секции">Удалить секцию и {section.widgets.length} видж.?
              <button type="button" className="db-button db-button--danger" onClick={() => store.getState().removeSection(section.id)}>Да, удалить</button>
              <button type="button" className="db-button db-button--ghost" autoFocus onClick={() => setConfirmDelete(false)}>Нет</button></span>
          : <button type="button" className="db-button db-button--ghost db-button--danger-text" aria-label={`Удалить секцию «${section.title}»`} onClick={() => setConfirmDelete(true)}>🗑 Удалить</button>}
      </span>}
    </header>
    {!section.collapsed && <div className="db-grid" id={bodyId}>
      {section.widgets.length === 0 && <p className="db-empty">В секции нет виджетов.</p>}
      {section.widgets.map(widget => <WidgetCard key={widget.id} widget={widget} page={page} section={section} catalog={catalog} store={store}
        editing={editing} onEdit={() => open({ kind: 'widget', id: widget.id })}/>)}
      {editing && <button type="button" className="db-add-widget" onClick={() => open({ kind: 'add', sectionId: section.id })}>+ Добавить виджет</button>}
    </div>}
  </section>;
}
