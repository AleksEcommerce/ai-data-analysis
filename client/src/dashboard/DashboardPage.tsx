import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { useStore, type StoreApi } from 'zustand';
import { mergePeriods, queryClient, refreshPeriods, useCatalog, type Catalog } from './api';
import { createDashboardStore, type DashboardState } from './store';
import { resolveContext } from './model';
import { describeRange } from './dates';
import { formatDay, formatPeriod } from './format';
import { DndContext, DragOverlay, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, pointerWithin, useDroppable, useSensor, useSensors, type CollisionDetection, type DragEndEvent, type DragMoveEvent, type DragOverEvent, type DragStartEvent } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy } from '@dnd-kit/sortable';
import type { KeyboardCoordinateGetter } from '@dnd-kit/core';
import { widgetTitle } from './WidgetCard';
import { SortableWidget } from './SortableWidget';
import { dropTarget, insertionIndex, locate, sectionDropId, SECTION_PREFIX, type CellRect, type DropTarget } from './dnd';
import { getEventCoordinates } from '@dnd-kit/utilities';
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
  const [drag, setDrag] = useState<{ active: string; over: string | null; insert: DropTarget | null } | null>(null);
  /** Drop on a section's free area: position under the pointer in reading order. */
  const freeAreaTarget = (event: DragMoveEvent | DragEndEvent): DropTarget | null => {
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
  const keyboardCoordinates: KeyboardCoordinateGetter = useCallback((event, { context, currentCoordinates }) => {
    const step = ({ ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 } as Record<string, number>)[event.code];
    const { active, over, droppableRects, collisionRect } = context;
    if (!step || !active || !collisionRect) return undefined;
    event.preventDefault();
    const current = over && !String(over.id).startsWith(SECTION_PREFIX) ? String(over.id) : String(active.id);
    const target = order.current[order.current.indexOf(current) + step];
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
    return widget ? widgetTitle(widget, catalog) : 'виджет';
  };
  const sectionTitle = (overId: string | null) => {
    if (!overId) return '';
    const sectionId = overId.startsWith(SECTION_PREFIX) ? overId.slice(SECTION_PREFIX.length) : locate(page, overId)?.sectionId;
    return page.sections.find(s => s.id === sectionId)?.title ?? '';
  };
  const onDragEnd = (event: DragEndEvent) => {
    setDrag(null);
    const { active, over } = event;
    const target = freeAreaTarget(event) ?? dropTarget(store.getState().page, String(active.id), over ? String(over.id) : null);
    if (target) store.getState().moveWidget(String(active.id), target.sectionId, target.index);
  };
  // Insertion bar: before the widget under the pointer (another section) or at the free-area position.
  const indicator = (section: Section): { before: string | null; after: string | null } => {
    if (!drag) return { before: null, after: null };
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
  const activeSection = drag ? locate(page, drag.active)?.sectionId : undefined;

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
    {/* Sticky full-width bar: «Готово», «Отменить» and refresh stay reachable while scrolling. */}
    <div className={`db-toolbar-bar ${editing ? 'db-toolbar-bar--editing' : ''}`}>
      <div className="db-toolbar">
        <div className="db-toolbar-title">
          <h1>{page.title}{editing && <span className="db-badge db-badge--own db-editing-badge">Режим настройки</span>}</h1>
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
    </div>
    <main className="db-main">
      {refresh.error && <div className="db-error" role="alert"><p>{refresh.error}</p></div>}
      {notice && <div className="db-banner" role="status">{notice} <button type="button" className="db-link" onClick={() => store.getState().dismissNotice()}>Понятно</button></div>}
      <p className="db-banner db-banner--info">Альфа-версия. Метка «предварительно» означает, что формула или смысл показателя ещё не подтверждены аналитиком. Подробности в «Примечаниях» каждого виджета.</p>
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
          screenReaderInstructions: { draggable: 'Чтобы перенести виджет, нажмите пробел, стрелками сдвигайте его на позицию назад или вперёд (на краю секции он перейдёт в соседнюю) и нажмите пробел ещё раз. Escape отменяет перенос.' },
          announcements: {
            onDragStart: ({ active }) => `Виджет «${titleOf(String(active.id))}» взят.`,
            onDragOver: ({ over }) => over ? `Над секцией «${sectionTitle(String(over.id))}».` : 'Вне секций.',
            onDragEnd: ({ over }) => over ? `Виджет перенесён в секцию «${sectionTitle(String(over.id))}».` : 'Перенос отменён.',
            onDragCancel: () => 'Перенос отменён.',
          },
        }}>
        {page.sections.map((section, index) => <SectionView key={section.id} section={section} page={page} catalog={catalog} store={store} editing={editing} open={setPanel}
          index={index} count={page.sections.length}
          indicator={indicator(section)}
          dropping={!!drag && activeSection !== section.id && (drag.over === sectionDropId(section.id) || locate(page, drag.over ?? '')?.sectionId === section.id)}/>)}
        <DragOverlay dropAnimation={null}>{activeWidget && <div className="db-drag-ghost"><span>⠿</span>{widgetTitle(activeWidget, catalog)}</div>}</DragOverlay>
      </DndContext>
      {page.sections.length === 0 && <p className="db-empty">На странице нет секций.</p>}
      {editing && <button type="button" className="db-add-section" onClick={() => store.getState().addSection({ title: 'Новая секция' })}>+ Добавить секцию</button>}
    </main>
    {panel?.kind === 'page' && <PageEditor store={store} catalog={catalog} onClose={close}/>}
    {panel?.kind === 'section' && <SectionEditor store={store} catalog={catalog} sectionId={panel.id} onClose={close}/>}
    {panel?.kind === 'widget' && <WidgetEditor store={store} catalog={catalog} widgetId={panel.id} onClose={close}/>}
    {panel?.kind === 'add' && <AddWidgetPanel store={store} catalog={catalog} sectionId={panel.sectionId} onClose={close}/>}
  </div>;
}

type SectionProps = { section: Section; page: Page; catalog: Catalog; store: StoreApi<DashboardState>; editing: boolean; open: OpenPanel; index: number; count: number; indicator: { before: string | null; after: string | null }; dropping: boolean };

function SectionView({ section, page, catalog, store, editing, open, index, count, indicator, dropping }: SectionProps) {
  const { setNodeRef } = useDroppable({ id: sectionDropId(section.id), disabled: !editing });
  const context = resolveContext(page, section, undefined, catalog.today);
  const label = (dimension: string, key: string) => catalog.dimensions.find(d => d.id === dimension)?.values.find(v => v.key === key)?.label ?? key;
  const filters = Object.entries(context.filters).map(([d, values]) =>
    `${catalog.dimensions.find(x => x.id === d)?.label}: ${values!.map(v => label(d, v)).join(', ')}`);
  const bodyId = `section-${section.id}`;
  const [confirmDelete, setConfirmDelete] = useState(false);
  return <section ref={setNodeRef} className={`db-section ${section.collapsed ? 'db-section--collapsed' : ''} ${editing ? 'db-section--editing' : ''} ${dropping ? 'db-section--drop' : ''}`} aria-labelledby={`${bodyId}-title`}>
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
        <button type="button" className="db-button db-button--ghost" disabled={index === 0} aria-label={`Секцию «${section.title}» выше`} title="Выше" onClick={() => store.getState().moveSection(section.id, index - 1)}>↑</button>
        <button type="button" className="db-button db-button--ghost" disabled={index === count - 1} aria-label={`Секцию «${section.title}» ниже`} title="Ниже" onClick={() => store.getState().moveSection(section.id, index + 1)}>↓</button>
        <button type="button" className="db-button db-button--ghost" onClick={() => open({ kind: 'add', sectionId: section.id })}>+ Виджет</button>
        <button type="button" className="db-button db-button--ghost" onClick={() => open({ kind: 'section', id: section.id })}>Настроить секцию</button>
        {confirmDelete
          ? <span className="db-confirm" role="group" aria-label="Подтверждение удаления секции">Удалить секцию и {section.widgets.length} видж.?
              <button type="button" className="db-button db-button--danger" onClick={() => store.getState().removeSection(section.id)}>Да, удалить</button>
              <button type="button" className="db-button db-button--ghost" autoFocus onClick={() => setConfirmDelete(false)}>Нет</button></span>
          : <button type="button" className="db-button db-button--ghost db-button--danger-text" aria-label={`Удалить секцию «${section.title}»`} onClick={() => setConfirmDelete(true)}>🗑 Удалить</button>}
      </span>}
    </header>
    {section.collapsed && dropping && <p className="db-hint">Отпустите, чтобы добавить виджет в конец свёрнутой секции.</p>}
    {!section.collapsed && <SortableContext items={section.widgets.map(w => w.id)} strategy={rectSortingStrategy}><div className="db-grid" id={bodyId}>
      {section.widgets.length === 0 && <p className="db-empty db-cell db-w-XL">{editing ? 'Перетащите сюда виджет или добавьте новый.' : 'В секции нет виджетов.'}</p>}
      {section.widgets.map(widget => <SortableWidget key={widget.id} widget={widget} page={page} section={section} catalog={catalog} store={store}
        editing={editing} onEdit={() => open({ kind: 'widget', id: widget.id })} dropBefore={indicator.before === widget.id} dropAfter={indicator.after === widget.id}/>)}
      {editing && <button type="button" className="db-add-widget" onClick={() => open({ kind: 'add', sectionId: section.id })}>+ Добавить виджет</button>}
    </div></SortableContext>}
  </section>;
}
