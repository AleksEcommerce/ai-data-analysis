// Zustand store for dashboard configuration (not for query data: that is TanStack Query).
// Saved in localStorage with a schema version; damaged or incompatible data falls back to the default page.
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';
import { defaultPage, newId } from './defaults';
import { parsePage } from './schema';
import { displayTitle, m } from '../i18n';
import type { ContextKey, ContextOverrides, Page, PageContext, Section, Widget } from './types';

export const STORAGE_KEY = 'puremetics.dashboard';
const HISTORY = 30;

export type KeyValueStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

export type DashboardState = {
  page: Page;
  /** Previous versions of the page for undo (not persisted). */
  past: Page[];
  /** Message for the owner when a saved layout could not be restored. */
  notice: 'outdated' | 'unreadable' | null;
  undo(): void;
  updatePage(patch: Partial<Pick<Page, 'title'>>): void;
  setPageContext<K extends keyof PageContext>(key: K, value: PageContext[K]): void;
  addSection(section?: Partial<Section>, index?: number): string;
  duplicateSection(sectionId: string, context?: ContextOverrides): string | null;
  updateSection(sectionId: string, patch: Partial<Pick<Section, 'title' | 'collapsed' | 'size'>>): void;
  setSectionContext<K extends ContextKey>(sectionId: string, key: K, value: ContextOverrides[K] | undefined): void;
  removeSection(sectionId: string): void;
  moveSection(sectionId: string, toIndex: number): void;
  addWidget(sectionId: string, widget: Widget, index?: number): void;
  copyWidget(widgetId: string, targetSectionId?: string): string | null;
  updateWidget(widgetId: string, patch: Partial<Omit<Widget, 'id' | 'context'>>): void;
  setWidgetContext<K extends ContextKey>(widgetId: string, key: K, value: ContextOverrides[K] | undefined): void;
  resetWidgetContext(widgetId: string, key?: ContextKey): void;
  removeWidget(widgetId: string): void;
  /** Moves a widget inside or between sections; its own settings travel with it, the rest is inherited from the target. */
  moveWidget(widgetId: string, toSectionId: string, toIndex: number): void;
  resetLayout(): void;
  /** Replaces the whole page (moving a board saved in this browser to the server); undoable. */
  replacePage(page: Page): void;
  dismissNotice(): void;
};

const clamp = (n: number, max: number) => Math.max(0, Math.min(n, max));
const withoutKey = <T extends object>(obj: T, key: keyof T): T => { const copy = { ...obj }; delete copy[key]; return copy; };
const setContext = (context: ContextOverrides, key: ContextKey, value: unknown): ContextOverrides =>
  value === undefined ? withoutKey(context, key) : { ...context, [key]: structuredClone(value) };

function findWidget(page: Page, widgetId: string) {
  for (const section of page.sections) {
    const index = section.widgets.findIndex(w => w.id === widgetId);
    if (index >= 0) return { section, index, widget: section.widgets[index] };
  }
  return null;
}

export function browserStorage(): KeyValueStorage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}

/** A valid page saved in this browser before boards moved to the server, or null. */
export function readLocalPage(storage: KeyValueStorage | null = browserStorage()): Page | null {
  try { const raw = storage?.getItem(STORAGE_KEY); return raw ? parsePage(JSON.parse(raw)) : null; } catch { return null; }
}

/**
 * remote: the board comes from the server and every change is handed to onChange (saved there);
 * the browser storage is then not used. Without remote the page lives in localStorage (no sign-in).
 */
export type RemoteSource = { page: unknown | null; onChange(page: Page): void };

export function createDashboardStore({ today, storage = browserStorage(), remote }: { today: string; storage?: KeyValueStorage | null; remote?: RemoteSource }): StoreApi<DashboardState> {
  let initial: Page = defaultPage(today);
  let notice: DashboardState['notice'] = null;
  if (remote) {
    if (remote.page !== null) {
      const saved = parsePage(remote.page);
      if (saved) initial = saved;
      else notice = 'outdated';
    }
  } else try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (raw) {
      const saved = parsePage(JSON.parse(raw));
      if (saved) initial = saved;
      else notice = 'outdated';
    }
  } catch { notice = 'unreadable'; }

  const store = createStore<DashboardState>()((set, get) => {
    // Every configuration change is undoable; collapsing a section is not recorded.
    const update = (recipe: (page: Page) => Page, record = true) => {
      const previous = get().page;
      const page = recipe(structuredClone(previous));
      set({ page, past: record ? [...get().past, previous].slice(-HISTORY) : get().past });
    };
    const mapSection = (id: string, fn: (s: Section) => Section) => update(p => ({ ...p, sections: p.sections.map(s => s.id === id ? fn(s) : s) }));
    const mapWidget = (id: string, fn: (w: Widget) => Widget) => update(p => ({ ...p, sections: p.sections.map(s => ({ ...s, widgets: s.widgets.map(w => w.id === id ? fn(w) : w) })) }));
    return {
      page: initial,
      past: [],
      notice,
      undo: () => {
        const past = get().past;
        if (past.length) set({ page: past[past.length - 1], past: past.slice(0, -1) });
      },
      updatePage: patch => update(p => ({ ...p, ...patch })),
      setPageContext: (key, value) => update(p => ({ ...p, context: { ...p.context, [key]: structuredClone(value) } })),
      addSection: (section = {}, index) => {
        const id = newId();
        update(p => {
          const sections = [...p.sections];
          sections.splice(index ?? sections.length, 0, { title: m().app.newSection, collapsed: false, context: {}, widgets: [], ...structuredClone(section), id });
          return { ...p, sections };
        });
        return id;
      },
      duplicateSection: (sectionId, context) => {
        const index = get().page.sections.findIndex(s => s.id === sectionId);
        if (index < 0) return null;
        const source = get().page.sections[index];
        const copy: Section = {
          ...structuredClone(source), id: newId(), title: m().app.copyOf(displayTitle(source.title)),
          context: context ? { ...structuredClone(source.context), ...structuredClone(context) } : structuredClone(source.context),
          widgets: source.widgets.map(w => ({ ...structuredClone(w), id: newId() })),
        };
        update(p => { const sections = [...p.sections]; sections.splice(index + 1, 0, copy); return { ...p, sections }; });
        return copy.id;
      },
      updateSection: (sectionId, patch) => {
        const onlyCollapse = Object.keys(patch).every(key => key === 'collapsed');
        update(p => ({ ...p, sections: p.sections.map(s => s.id === sectionId ? { ...s, ...patch } : s) }), !onlyCollapse);
      },
      setSectionContext: (sectionId, key, value) => mapSection(sectionId, s => ({ ...s, context: setContext(s.context, key, value) })),
      removeSection: sectionId => update(p => ({ ...p, sections: p.sections.filter(s => s.id !== sectionId) })),
      moveSection: (sectionId, toIndex) => update(p => {
        const from = p.sections.findIndex(s => s.id === sectionId);
        if (from < 0) return p;
        const sections = [...p.sections];
        const [moved] = sections.splice(from, 1);
        sections.splice(clamp(toIndex, sections.length), 0, moved);
        return { ...p, sections };
      }),
      addWidget: (sectionId, widget, index) => mapSection(sectionId, s => {
        const widgets = [...s.widgets];
        widgets.splice(clamp(index ?? widgets.length, widgets.length), 0, structuredClone(widget));
        return { ...s, widgets };
      }),
      copyWidget: (widgetId, targetSectionId) => {
        const found = findWidget(get().page, widgetId);
        if (!found) return null;
        const copy = { ...structuredClone(found.widget), id: newId() };
        const target = targetSectionId ?? found.section.id;
        get().addWidget(target, copy, target === found.section.id ? found.index + 1 : undefined);
        return copy.id;
      },
      updateWidget: (widgetId, patch) => mapWidget(widgetId, w => ({ ...w, ...structuredClone(patch) })),
      setWidgetContext: (widgetId, key, value) => mapWidget(widgetId, w => ({ ...w, context: setContext(w.context, key, value) })),
      resetWidgetContext: (widgetId, key) => mapWidget(widgetId, w => ({ ...w, context: key ? withoutKey(w.context, key) : {} })),
      removeWidget: widgetId => update(p => ({ ...p, sections: p.sections.map(s => ({ ...s, widgets: s.widgets.filter(w => w.id !== widgetId) })) })),
      moveWidget: (widgetId, toSectionId, toIndex) => update(p => {
        const found = findWidget(p, widgetId);
        const target = p.sections.find(s => s.id === toSectionId);
        if (!found || !target) return p;
        found.section.widgets.splice(found.index, 1);
        target.widgets.splice(clamp(toIndex, target.widgets.length), 0, found.widget);
        return p;
      }),
      resetLayout: () => { update(() => defaultPage(today)); set({ notice: null }); },
      replacePage: page => update(() => structuredClone(page)),
      dismissNotice: () => set({ notice: null }),
    };
  });

  // Persist every change; storage errors (private mode, quota) do not break the dashboard.
  store.subscribe((state, previous) => {
    if (state.page === previous.page) return;
    if (remote) { remote.onChange(state.page); return; }
    try { storage?.setItem(STORAGE_KEY, JSON.stringify(state.page)); } catch { /* keep working in memory */ }
  });
  return store;
}

export const useDashboard = <T,>(store: StoreApi<DashboardState>, selector: (state: DashboardState) => T) => useStore(store, selector);
