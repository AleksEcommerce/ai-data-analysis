import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClientProvider, useQuery } from '@tanstack/react-query';
import { useStore, type StoreApi } from 'zustand';
import { errorMessage, mergePeriods, queryClient, refreshPeriods, useCatalog, type Catalog } from './api';
import { LOCALES, useLocale, useT } from '../i18n';
import { createDashboardStore, readLocalPage, type DashboardState } from './store';
import { createBoardSaver, fetchBoard, httpPut, type RemoteBoard, type SaveStatus } from './remote';
import { useSession } from '../account/session';
import { resolveContext } from './model';
import { describeRange } from './dates';
import { formatDay, formatPeriod, formatTime } from './format';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, pointerWithin, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragMoveEvent, type DragOverEvent, type DragStartEvent } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { KeyboardCoordinateGetter } from '@dnd-kit/core';
import { widgetTitle } from './WidgetCard';
import { useLocalizedPage } from './localizedPage';
import { SortableWidget } from './SortableWidget';
import { dropTarget, insertionIndex, locate, sectionDropId, sharesRow, SECTION_PREFIX, type CellRect, type DropTarget } from './dnd';
import { getEventCoordinates } from '@dnd-kit/utilities';
import { AddWidgetPanel, PageEditor, SectionEditor, WidgetEditor } from './editors';
import { SECTION_SIZES, type Page, type Period, type Section, type SectionSize } from './types';

import '../analytics/tokens.css';
import './dashboard.css';

export default function DashboardRoot() {
  const t = useT();
  useEffect(() => { document.title = t.app.documentTitle; }, [t]);
  // Switching the client or store remounts the board with that store's layout and data.
  const storeKey = useSession(s => s.selection ? `${s.selection.clientId}/${s.selection.storeId}` : 'local');
  return <QueryClientProvider client={queryClient}><DashboardLoader key={storeKey}/></QueryClientProvider>;
}

function DashboardLoader() {
  const catalog = useCatalog();
  const t = useT();
  const selection = useSession(s => s.status === 'signedIn' ? s.selection : null);
  const board = useQuery({
    queryKey: ['board', selection?.clientId, selection?.storeId],
    queryFn: ({ signal }) => fetchBoard(selection!, signal),
    enabled: selection !== null,
    staleTime: Infinity, gcTime: 0, // read once per mount: later edits are saved, not refetched
  });
  const loading = <div className="db-shell"><main className="db-main"><div className="db-skeleton db-skeleton--page" aria-label={t.common.loading}/></main></div>;
  const failed = (error: unknown, retry: () => void) => <div className="db-shell"><main className="db-main"><div className="db-error" role="alert"><p>{errorMessage(error)}</p><button type="button" onClick={retry}>{t.common.retry}</button></div></main></div>;
  if (catalog.isPending || (selection && board.isPending)) return loading;
  if (catalog.isError || !catalog.data) return failed(catalog.error, () => catalog.refetch());
  if (selection && (board.isError || !board.data)) return failed(board.error, () => board.refetch());
  return <Board catalog={catalog.data} remote={selection && board.data ? board.data : null}/>;
}

const IMPORT_DISMISSED_KEY = 'puremetics.dashboard.importDismissed';

/** Sections sit side by side only above 1200px (see dashboard.css). */
function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}

const isSectionId = (id: string | null | undefined) => !!id && id.startsWith(SECTION_PREFIX);

type Panel = { kind: 'page' } | { kind: 'section'; id: string } | { kind: 'widget'; id: string } | { kind: 'add'; sectionId: string } | null;
type OpenPanel = (panel: Panel) => void;

function allPeriods(page: Page, today: string): Period[] {
  return page.sections.flatMap(section => [undefined, ...section.widgets].flatMap(widget => {
    const c = resolveContext(page, section, widget, today);
    return c.comparePeriod ? [c.period, c.comparePeriod] : [c.period];
  }));
}

function Board({ catalog, remote }: { catalog: Catalog; remote: RemoteBoard | null }) {
  const selection = useSession(s => s.selection);
  const me = useSession(s => s.me);
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const saver = useMemo(() => remote && selection ? createBoardSaver({ put: httpPut(selection), version: remote.version, onStatus: setSaveStatus }) : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [remote]);
  const store = useMemo(() => createDashboardStore({ today: catalog.today, ...(remote && saver ? { remote: { page: remote.page, onChange: page => saver.save(page) } } : {}) }), [catalog.today, remote, saver]);
  useEffect(() => { const flush = () => saver?.flush(); addEventListener('pagehide', flush); return () => { removeEventListener('pagehide', flush); flush(); }; }, [saver]);
  // A board set up in this browser before sign-in existed can be moved to the server once.
  const [localPage, setLocalPage] = useState(() => {
    if (!remote || remote.page !== null) return null;
    try { if (localStorage.getItem(IMPORT_DISMISSED_KEY)) return null; } catch { /* ignore */ }
    return readLocalPage();
  });
  const dismissImport = () => { setLocalPage(null); try { localStorage.setItem(IMPORT_DISMISSED_KEY, '1'); } catch { /* ignore */ } };
  const viewedClient = me?.role === 'admin' && selection ? me.clients.find(c => c.id === selection.clientId)?.name : null;
  const page = useLocalizedPage(store);
  const notice = useStore(store, s => s.notice);
  const t = useT();
  const { locale, setLocale } = useLocale();
  const canUndo = useStore(store, s => s.past.length > 0);
  const [refresh, setRefresh] = useState<{ busy: boolean; error?: string; done?: string }>({ busy: false });
  const [confirmReset, setConfirmReset] = useState(false);
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const close = useCallback(() => setPanel(null), []);
  const [drag, setDrag] = useState<{ active: string; over: string | null; insert: DropTarget | null } | null>(null);
  /** Drop on a section's free area: position under the pointer in reading order. */
  const freeAreaTarget = (event: DragMoveEvent | DragEndEvent): DropTarget | null => {
    if (isSectionId(String(event.active.id))) return null; // sections are reordered, not inserted
    const overId = event.over ? String(event.over.id) : null;
    if (!overId?.startsWith(SECTION_PREFIX)) return null;
    const sectionId = overId.slice(SECTION_PREFIX.length);
    const start = getEventCoordinates(event.activatorEvent);
    const grid = document.getElementById(`section-${sectionId}`);
    if (!start || !grid) return { sectionId, index: Number.MAX_SAFE_INTEGER }; // collapsed: append
    const cells: CellRect[] = [...grid.querySelectorAll<HTMLElement>('[data-widget-id]')].map(el => {
      // Layout position without the temporary sortable shift (transform), so the bar matches the drop.
      const r = el.getBoundingClientRect();
      const shift = new DOMMatrixReadOnly(getComputedStyle(el).transform === 'none' ? undefined : getComputedStyle(el).transform);
      return { id: el.dataset.widgetId!, left: r.left - shift.m41, top: r.top - shift.m42, width: r.width, height: r.height };
    });
    return { sectionId, index: insertionIndex(cells, { x: start.x + event.delta.x, y: start.y + event.delta.y }, String(event.active.id)) };
  };
  // Keyboard moves follow list order (the layout is a list, not x/y): arrows step to
  // the previous/next widget, crossing into the neighbouring section at the edges.
  const order = useRef<string[]>([]);
  order.current = page.sections.filter(s => !s.collapsed).flatMap(s => s.widgets.map(w => w.id));
  const sectionOrder = useRef<string[]>([]);
  sectionOrder.current = page.sections.map(s => sectionDropId(s.id));
  const keyboardCoordinates: KeyboardCoordinateGetter = useCallback((event, { context, currentCoordinates }) => {
    const step = ({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 } as Record<string, number>)[event.code];
    const { active, over, droppableRects, collisionRect } = context;
    if (!step || !active || !collisionRect) return undefined;
    event.preventDefault();
    const movingSection = isSectionId(String(active.id));
    const list = movingSection ? sectionOrder.current : order.current;
    const current = over && isSectionId(String(over.id)) === movingSection ? String(over.id) : String(active.id);
    const target = list[list.indexOf(current) + step];
    const rect = target && droppableRects.get(target);
    if (!rect) return currentCoordinates;
    return {
      x: currentCoordinates.x + (rect.left + rect.width / 2) - (collisionRect.left + collisionRect.width / 2),
      y: currentCoordinates.y + (rect.top + rect.height / 2) - (collisionRect.top + collisionRect.height / 2),
    };
  }, []);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardCoordinates }),
  );
  // Pointer: the widget under the pointer, else the section under it (append).
  // Keyboard (no pointer) and gaps: the nearest widget; section centres would win
  // otherwise and send the widget to the end of its section.
  const collision: CollisionDetection = useCallback(args => {
    if (isSectionId(String(args.active.id))) {
      // A dragged section only targets other sections.
      const sections = args.droppableContainers.filter(c => isSectionId(String(c.id)));
      const hits = pointerWithin({ ...args, droppableContainers: sections });
      return hits.length ? hits : closestCenter({ ...args, droppableContainers: sections });
    }
    const hits = pointerWithin(args);
    const widget = hits.find(h => !String(h.id).startsWith(SECTION_PREFIX));
    if (widget) return [widget];
    if (hits.length) return hits;
    const widgets = args.droppableContainers.filter(c => !String(c.id).startsWith(SECTION_PREFIX));
    return closestCenter({ ...args, droppableContainers: widgets.length ? widgets : args.droppableContainers });
  }, []);
  const titleOf = (id: string) => {
    const at = locate(page, id);
    const widget = at && page.sections.find(s => s.id === at.sectionId)?.widgets[at.index];
    return widget ? widgetTitle(widget, catalog) : t.dnd.widgetFallback;
  };
  const sectionTitle = (overId: string | null) => {
    if (!overId) return '';
    const sectionId = overId.startsWith(SECTION_PREFIX) ? overId.slice(SECTION_PREFIX.length) : locate(page, overId)?.sectionId;
    return page.sections.find(s => s.id === sectionId)?.title ?? '';
  };
  const onDragEnd = (event: DragEndEvent) => {
    setDrag(null);
    const { active, over } = event;
    if (isSectionId(String(active.id))) {
      const sections = store.getState().page.sections;
      const toIndex = over ? sections.findIndex(s => sectionDropId(s.id) === String(over.id)) : -1;
      if (toIndex >= 0 && String(over!.id) !== String(active.id)) store.getState().moveSection(String(active.id).slice(SECTION_PREFIX.length), toIndex);
      return;
    }
    const target = freeAreaTarget(event) ?? dropTarget(store.getState().page, String(active.id), over ? String(over.id) : null);
    if (target) store.getState().moveWidget(String(active.id), target.sectionId, target.index);
  };
  // Insertion bar: before the widget under the pointer (another section) or at the free-area position.
  const indicator = (section: Section): { before: string | null; after: string | null } => {
    if (!drag || isSectionId(drag.active)) return { before: null, after: null };
    if (drag.insert) {
      if (drag.insert.sectionId !== section.id) return { before: null, after: null };
      const others = section.widgets.filter(w => w.id !== drag.active);
      // Free area: the bar sits after the preceding widget (e.g. at the end of the row the pointer is in).
      const index = Math.min(drag.insert.index, others.length);
      return index > 0 ? { before: null, after: others[index - 1].id } : { before: others[0]?.id ?? null, after: null };
    }
    const overWidget = drag.over && !drag.over.startsWith(SECTION_PREFIX) ? drag.over : null;
    return { before: overWidget && activeSection !== section.id && locate(page, overWidget)?.sectionId === section.id ? overWidget : null, after: null };
  };
  const activeWidget = drag ? page.sections.flatMap(s => s.widgets).find(w => w.id === drag.active) : undefined;
  const draggedSection = drag && isSectionId(drag.active) ? page.sections.find(s => sectionDropId(s.id) === drag.active) : undefined;
  const wide = useMediaQuery('(min-width: 1201px)');
  const sizes = page.sections.map(s => s.size);
  const activeSection = drag ? locate(page, drag.active)?.sectionId : undefined;

  async function reload() {
    setRefresh({ busy: true });
    try {
      await refreshPeriods(mergePeriods(allPeriods(page, catalog.today)));
      setRefresh({ busy: false, done: formatTime(new Date()) });
    } catch (error) {
      setRefresh({ busy: false, error: errorMessage(error) });
    }
  }

  return <div className="db-shell">
    {/* Sticky full-width bar: done, undo, refresh and language stay reachable while scrolling. */}
    <div className={`db-toolbar-bar ${editing ? 'db-toolbar-bar--editing' : ''}`}>
      <div className="db-toolbar">
        <div className="db-toolbar-title">
          <h1>{page.title}{editing && <span className="db-badge db-badge--own db-editing-badge">{t.app.editingBadge}</span>}</h1>
          <p className="db-muted">{t.app.today(formatDay(catalog.today), catalog.time_zone)} · {t.app.byDefault(describeRange(page.context.range))}</p>
        </div>
        <div className="db-actions">
          {catalog.source_mode.mode === 'fixture' && <span className="db-badge db-badge--warn" title="METRICS_FIXTURE_FILE">{t.app.devMode}</span>}
          {refresh.done && !refresh.busy && <span className="db-muted">{t.app.updatedAt(refresh.done)}</span>}
          {(saveStatus === 'saving' || saveStatus === 'saved') && <span className="db-muted" role="status">{saveStatus === 'saving' ? t.account.saving : t.account.saved}</span>}
          {canUndo && <button type="button" className="db-button db-button--ghost" onClick={() => store.getState().undo()} title={t.app.undoTitle}>{t.app.undo}</button>}
          <button type="button" className={`db-button ${editing ? '' : 'db-button--ghost'}`} aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? t.app.done : t.app.configure}</button>
          <button type="button" className="db-button" onClick={reload} disabled={refresh.busy}>{refresh.busy ? t.app.refreshing : t.app.refresh}</button>
          {editing && <button type="button" className="db-button db-button--ghost" onClick={() => setPanel({ kind: 'page' })}>{t.app.pageSettings}</button>}
          {confirmReset
            ? <span className="db-confirm">{t.app.resetConfirm} <button type="button" className="db-button db-button--danger" onClick={() => { store.getState().resetLayout(); setConfirmReset(false); }}>{t.app.resetDo}</button><button type="button" className="db-button db-button--ghost" onClick={() => setConfirmReset(false)}>{t.common.cancel}</button></span>
            : <button type="button" className="db-button db-button--ghost" onClick={() => setConfirmReset(true)}>{t.app.reset}</button>}
          <div className="db-lang" role="group" aria-label={t.language.label}>
            {LOCALES.map(l => <button type="button" key={l} lang={l} aria-pressed={l === locale} title={t.language.names[l]} onClick={() => setLocale(l)}>{l.toUpperCase()}</button>)}
          </div>
        </div>
      </div>
    </div>
    <main className="db-main">
      {refresh.error && <div className="db-error" role="alert"><p>{refresh.error}</p></div>}
      {saveStatus === 'conflict' && <div className="db-banner" role="alert">{t.account.conflict} <button type="button" className="db-link" onClick={() => location.reload()}>{t.account.reloadBoard}</button></div>}
      {saveStatus === 'error' && <div className="db-banner" role="alert">{t.account.saveError} <button type="button" className="db-link" onClick={() => saver?.retry()}>{t.account.saveRetry}</button></div>}
      {localPage && <div className="db-banner db-banner--info" role="status">{t.account.importLocal} <button type="button" className="db-link" onClick={() => { store.getState().replacePage(localPage); dismissImport(); }}>{t.account.importLocalDo}</button> <button type="button" className="db-link" onClick={dismissImport}>{t.account.importLocalSkip}</button></div>}
      {viewedClient && <p className="db-banner db-banner--info">{t.account.adminViewing(viewedClient)}</p>}
      {notice && <div className="db-banner" role="status">{notice === 'outdated' ? t.app.noticeOutdated : t.app.noticeUnreadable} <button type="button" className="db-link" onClick={() => store.getState().dismissNotice()}>{t.app.noticeOk}</button></div>}
      <p className="db-banner db-banner--info">{t.app.alphaNote}</p>
      <DndContext sensors={sensors} collisionDetection={collision}
        // Scroll only when the pointer is in a narrow band at the window edge, so aiming at the top row does not move the page.
        autoScroll={{ threshold: { x: 0, y: 0.08 }, acceleration: 8 }}
        onDragStart={({ active }: DragStartEvent) => setDrag({ active: String(active.id), over: null, insert: null })}
        onDragOver={({ over }: DragOverEvent) => setDrag(d => d && { ...d, over: over ? String(over.id) : null })}
        onDragMove={(event: DragMoveEvent) => {
          const insert = freeAreaTarget(event);
          setDrag(d => d && (d.insert?.sectionId === insert?.sectionId && d.insert?.index === insert?.index ? d : { ...d, insert }));
        }}
        onDragEnd={onDragEnd} onDragCancel={() => setDrag(null)}
        accessibility={{
          screenReaderInstructions: { draggable: `${t.dnd.instructions} ${t.dnd.sectionInstructions}` },
          announcements: {
            onDragStart: ({ active }) => isSectionId(String(active.id)) ? t.dnd.sectionPicked(sectionTitle(String(active.id))) : t.dnd.picked(titleOf(String(active.id))),
            onDragOver: ({ active, over }) => !over ? t.dnd.outside : isSectionId(String(active.id)) ? t.dnd.sectionOver(sectionTitle(String(over.id))) : t.dnd.over(sectionTitle(String(over.id))),
            onDragEnd: ({ active, over }) => !over ? t.dnd.cancelled : isSectionId(String(active.id)) ? t.dnd.sectionDropped(sectionTitle(String(over.id))) : t.dnd.dropped(sectionTitle(String(over.id))),
            onDragCancel: () => t.dnd.cancelled,
          },
        }}>
        <SortableContext items={page.sections.map(s => sectionDropId(s.id))} strategy={rectSortingStrategy}><div className="db-page-grid">
        {page.sections.map((section, index) => <SectionView key={section.id} section={section} page={page} catalog={catalog} store={store} editing={editing} open={setPanel}
          index={index} count={page.sections.length} inRow={wide && sharesRow(sizes, index)}
          indicator={indicator(section)}
          dropping={!!drag && !draggedSection && activeSection !== section.id && (drag.over === sectionDropId(section.id) || locate(page, drag.over ?? '')?.sectionId === section.id)}/>)}
        </div></SortableContext>
        <DragOverlay dropAnimation={null}>
          {activeWidget && <div className="db-drag-ghost"><span>⠿</span>{widgetTitle(activeWidget, catalog)}</div>}
          {draggedSection && <div className="db-drag-ghost db-drag-ghost--section"><span>⠿</span>{draggedSection.title}<small>{t.section.widgetCount(draggedSection.widgets.length)}</small></div>}
        </DragOverlay>
      </DndContext>
      {page.sections.length === 0 && <p className="db-empty">{t.app.noSections}</p>}
      {editing && <button type="button" className="db-add-section" onClick={() => store.getState().addSection({ title: t.app.newSection })}>{t.app.addSection}</button>}
    </main>
    {panel?.kind === 'page' && <PageEditor store={store} catalog={catalog} onClose={close}/>}
    {panel?.kind === 'section' && <SectionEditor store={store} catalog={catalog} sectionId={panel.id} onClose={close}/>}
    {panel?.kind === 'widget' && <WidgetEditor store={store} catalog={catalog} widgetId={panel.id} onClose={close}/>}
    {panel?.kind === 'add' && <AddWidgetPanel store={store} catalog={catalog} sectionId={panel.sectionId} onClose={close}/>}
  </div>;
}

type SectionProps = { section: Section; page: Page; catalog: Catalog; store: StoreApi<DashboardState>; editing: boolean; open: OpenPanel; index: number; count: number; inRow: boolean; indicator: { before: string | null; after: string | null }; dropping: boolean };

function SectionView({ section, page, catalog, store, editing, open, index, count, inRow, indicator, dropping }: SectionProps) {
  // The section is a sortable item (dragged by its handle) and the drop zone for widgets.
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: sectionDropId(section.id), disabled: !editing });
  const t = useT();
  const context = resolveContext(page, section, undefined, catalog.today);
  const label = (dimension: string, key: string) => catalog.dimensions.find(d => d.id === dimension)?.values.find(v => v.key === key)?.label ?? key;
  const filters = Object.entries(context.filters).map(([d, values]) =>
    `${catalog.dimensions.find(x => x.id === d)?.label}: ${values!.map(v => label(d, v)).join(', ')}`);
  const bodyId = `section-${section.id}`;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const size = section.size ?? 'XL';
  return <section ref={setNodeRef} style={{ transform: CSS.Translate.toString(transform), transition }}
    className={`db-section db-sw-${size} ${section.collapsed ? 'db-section--collapsed' : ''} ${editing ? 'db-section--editing' : ''} ${dropping ? 'db-section--drop' : ''} ${isDragging ? 'db-section--dragging' : ''}`} aria-labelledby={`${bodyId}-title`}>
    <header className="db-section-head">
      {editing && <button type="button" ref={setActivatorNodeRef} className="db-drag-handle" {...attributes} {...listeners}
        aria-label={t.dnd.sectionHandleAria(section.title)} title={t.dnd.handle}>⠿<span>{t.dnd.handle}</span></button>}
      <button type="button" className="db-collapse" aria-expanded={!section.collapsed} aria-controls={bodyId}
        onClick={() => store.getState().updateSection(section.id, { collapsed: !section.collapsed })}>{section.collapsed ? '▸' : '▾'}</button>
      <h2 id={`${bodyId}-title`}>{section.title}</h2>
      <span className="db-chip" title={section.context.range ? t.section.periodOwnTitle : t.section.periodPageTitle}>
        {section.context.range?.kind === 'relative' || !section.context.range ? `${describeRange(section.context.range ?? page.context.range)}: ` : ''}{formatPeriod(context.period)}
        {section.context.range && <span className="db-own">{t.section.own}</span>}
      </span>
      {context.comparePeriod && <span className="db-chip">{t.section.comparison(formatPeriod(context.comparePeriod))}</span>}
      {filters.map(f => <span className="db-chip db-chip--filter" key={f}>{f}</span>)}
      <span className="db-muted db-count">{t.section.widgetCount(section.widgets.length)}</span>
      {editing && <span className="db-section-actions">
        <select className="db-size" aria-label={t.section.widthAria(section.title)} title={t.section.widthTitle} value={size}
          onChange={e => store.getState().updateSection(section.id, { size: e.target.value as SectionSize })}>
          {SECTION_SIZES.map(s => <option key={s} value={s}>{t.section.sizes[s]}</option>)}
        </select>
        <button type="button" className="db-button db-button--ghost" disabled={index === 0} aria-label={inRow ? t.section.leftAria(section.title) : t.section.earlierAria(section.title)} title={inRow ? t.section.leftTitle : t.section.earlierTitle} onClick={() => store.getState().moveSection(section.id, index - 1)}>{inRow ? '←' : '↑'}</button>
        <button type="button" className="db-button db-button--ghost" disabled={index === count - 1} aria-label={inRow ? t.section.rightAria(section.title) : t.section.laterAria(section.title)} title={inRow ? t.section.rightTitle : t.section.laterTitle} onClick={() => store.getState().moveSection(section.id, index + 1)}>{inRow ? '→' : '↓'}</button>
        <button type="button" className="db-button db-button--ghost" onClick={() => open({ kind: 'add', sectionId: section.id })}>{t.section.addWidget}</button>
        <button type="button" className="db-button db-button--ghost" onClick={() => open({ kind: 'section', id: section.id })}>{t.section.configure}</button>
        {confirmDelete
          ? <span className="db-confirm" role="group" aria-label={t.section.deleteGroupAria}>{t.section.deleteConfirm(section.widgets.length)}
              <button type="button" className="db-button db-button--danger" onClick={() => store.getState().removeSection(section.id)}>{t.section.deleteYes}</button>
              <button type="button" className="db-button db-button--ghost" autoFocus onClick={() => setConfirmDelete(false)}>{t.common.no}</button></span>
          : <button type="button" className="db-button db-button--ghost db-button--danger-text" aria-label={t.section.deleteAria(section.title)} onClick={() => setConfirmDelete(true)}>{t.section.deleteButton}</button>}
      </span>}
    </header>
    {editing && size !== 'XL' && !section.collapsed && section.widgets.some(w => w.size === 'S' || w.size === 'M') &&
      <p className="db-hint db-narrow-hint">{t.section.narrowHint}</p>}
    {section.collapsed && dropping && <p className="db-hint">{t.section.collapsedDrop}</p>}
    {!section.collapsed && <SortableContext items={section.widgets.map(w => w.id)} strategy={rectSortingStrategy}><div className="db-grid" id={bodyId}>
      {section.widgets.length === 0 && <p className="db-empty db-cell db-w-XL">{editing ? t.section.emptyEditing : t.section.empty}</p>}
      {section.widgets.map(widget => <SortableWidget key={widget.id} widget={widget} page={page} section={section} catalog={catalog} store={store}
        editing={editing} onEdit={() => open({ kind: 'widget', id: widget.id })} dropBefore={indicator.before === widget.id} dropAfter={indicator.after === widget.id}/>)}
      {editing && <button type="button" className="db-add-widget" onClick={() => open({ kind: 'add', sectionId: section.id })}>{t.section.addWidgetTile}</button>}
    </div></SortableContext>}
  </section>;
}
