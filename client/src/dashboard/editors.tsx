// Settings panels for page, section and widget. Changes apply immediately and
// can be undone from the toolbar.
import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { StoreApi } from 'zustand';
import { useStore } from 'zustand';
import type { Catalog } from './api';
import { allowedDimensions, allowedViews, isMultiMetric, MAX_TABLE_METRICS, normalizeWidget, typeLabel, viewLabel, WIDGET_TYPES } from './compat';
import { useT } from '../i18n';
import { useLocalizedPage } from './localizedPage';
import { dayCount, describeRange, isValidDate, presetLabel, PRESETS, resolveRange } from './dates';
import { TEMPLATES, templateLabel, widgetFromTemplate, type Template } from './defaults';
import { formatPeriod } from './format';
import { resolveContext, type ResolvedContext } from './model';
import type { DashboardState } from './store';
import { DIMENSIONS, type Compare, type ContextKey, type ContextOverrides, type DateRange, type DimensionId, type Filters, type Granularity, type Page, type RelativePreset, type Widget, type WidgetSize, type WidgetType, WIDGET_SIZES, SECTION_SIZES, type SectionSize } from './types';

import { WidgetCard, widgetTitle } from './WidgetCard';

const MAX_DAYS = 366;
type Store = StoreApi<DashboardState>;

export function Panel({ title, onClose, children, footer, wide = false }: { title: string; onClose(): void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const t = useT();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, select, button')?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [onClose]);
  return <div className="db-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`db-panel ${wide ? 'db-panel--wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
      <header className="db-panel-head"><h2 id={titleId}>{title}</h2><button type="button" className="db-icon-button" aria-label={t.common.close} onClick={onClose}>✕</button></header>
      <div className="db-panel-body">{children}</div>
      {footer && <footer className="db-panel-foot">{footer}</footer>}
    </div>
  </div>;
}

/** children is the labelled control (gets the id); extra (e.g. date inputs) follows it. */
function Field({ label, hint, children, extra }: { label: string; hint?: ReactNode; children: ReactElement<{ id?: string }>; extra?: ReactNode }) {
  const id = useId();
  return <div className="db-field"><label className="db-field-label" htmlFor={id}>{label}</label>{cloneElement(children, { id })}{extra}{hint && <span className="db-hint">{hint}</span>}</div>;
}
/** A group of buttons (no single control to label). */
function Group({ label, children }: { label: string; children: ReactNode }) {
  return <div className="db-field" role="group" aria-label={label}><span className="db-field-label" aria-hidden="true">{label}</span>{children}</div>;
}

/** Two date inputs that commit only a valid period. */
function DatesInput({ from, to, onChange }: { from: string; to: string; onChange(p: { from: string; to: string }): void }) {
  const [draft, setDraft] = useState({ from, to });
  useEffect(() => setDraft({ from, to }), [from, to]);
  const t = useT();
  const error = !isValidDate(draft.from) || !isValidDate(draft.to) ? t.editor.datesBoth
    : draft.from > draft.to ? t.editor.datesOrder : dayCount(draft) > MAX_DAYS ? t.editor.datesMax(MAX_DAYS) : '';
  const set = (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (isValidDate(next.from) && isValidDate(next.to) && next.from <= next.to && dayCount(next) <= MAX_DAYS) onChange(next);
  };
  return <><div className="db-dates">
    <label>{t.editor.from} <input type="date" value={draft.from} onChange={e => set({ from: e.target.value })}/></label>
    <label>{t.editor.to} <input type="date" value={draft.to} onChange={e => set({ to: e.target.value })}/></label>
  </div>{error && <span className="db-field-error" role="alert">{error}</span>}</>;
}

type Level = 'page' | 'section';

type InheritInfo = { level: Level; context: ResolvedContext; range: DateRange } | null;

function RangeField({ value, inherit, today, onChange }: { value: DateRange | undefined; inherit: InheritInfo; today: string; onChange(v: DateRange | undefined): void }) {
  const mode = !value ? 'inherit' : value.kind === 'fixed' ? 'fixed' : value.preset;
  const t = useT();
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  return <Field label={t.editor.period} hint={value?.kind === 'relative' ? t.editor.periodHint : undefined}
    extra={value?.kind === 'fixed' && <DatesInput from={value.from} to={value.to} onChange={p => onChange({ kind: 'fixed', ...p })}/>}>
    <select value={mode} onChange={e => {
      const v = e.target.value;
      if (v === 'inherit') onChange(undefined);
      else if (v === 'fixed') onChange({ kind: 'fixed', from: (inherit?.context.period.from ?? yesterday), to: (inherit?.context.period.to ?? yesterday) });
      else onChange({ kind: 'relative', preset: v as RelativePreset });
    }}>
      {inherit && <option value="inherit">{inheritText(t, inherit.level, `${describeRange(inherit.range)} (${formatPeriod(inherit.context.period)})`)}</option>}
      {PRESETS.map(p => <option key={p} value={p}>{presetLabel(p)}</option>)}
      <option value="fixed">{t.editor.fixedDates}</option>
    </select>
  </Field>;
}

const COMPARE_KINDS = ['none', 'previous_period', 'previous_year', 'custom'] as const;

function CompareField({ value, inherit, period, onChange }: { value: Compare | undefined; inherit: { level: Level; compare: Compare; text: string } | null; period: { from: string; to: string }; onChange(v: Compare | undefined): void }) {
  const t = useT();
  const mode = value?.kind ?? 'inherit';
  return <Field label={t.editor.compare} hint={t.editor.compareHint}
    extra={value?.kind === 'custom' && <DatesInput from={value.from} to={value.to} onChange={p => onChange({ kind: 'custom', ...p })}/>}>
    <select value={mode} onChange={e => {
      const v = e.target.value as typeof COMPARE_KINDS[number] | 'inherit';
      if (v === 'inherit') onChange(undefined);
      else if (v === 'custom') onChange({ kind: 'custom', from: period.from, to: period.to });
      else onChange({ kind: v });
    }}>
      {inherit && <option value="inherit">{inheritText(t, inherit.level, inherit.text)}</option>}
      {COMPARE_KINDS.map(k => <option key={k} value={k}>{t.editor.compareKinds[k]}</option>)}
    </select>
  </Field>;
}

const GRANULARITIES: Granularity[] = ['auto', 'day', 'week', 'month'];

function GranularityField({ value, inherit, onChange }: { value: Granularity | undefined; inherit: { level: Level; value: Granularity } | null; onChange(v: Granularity | undefined): void }) {
  const t = useT();
  return <Field label={t.editor.step} hint={t.editor.stepHint}>
    <select value={value ?? 'inherit'} onChange={e => onChange(e.target.value === 'inherit' ? undefined : e.target.value as Granularity)}>
      {inherit && <option value="inherit">{inheritText(t, inherit.level, t.editor.granularity[inherit.value])}</option>}
      {GRANULARITIES.map(g => <option key={g} value={g}>{t.editor.granularity[g]}</option>)}
    </select>
  </Field>;
}

function FiltersField({ value, inherited, inheritLevel, catalog, ignored, onChange }: {
  value: Filters; inherited: Partial<Record<DimensionId, string[]>> | null; inheritLevel: Level | null; catalog: Catalog; ignored: DimensionId[]; onChange(v: Filters): void;
}) {
  const t = useT();
  const labelOf = (d: DimensionId, key: string) => catalog.dimensions.find(x => x.id === d)?.values.find(v => v.key === key)?.label ?? key;
  return <fieldset className="db-fieldset"><legend>{t.editor.filters}</legend>
    {DIMENSIONS.map(d => {
      const dimension = catalog.dimensions.find(x => x.id === d);
      if (!dimension) return null;
      const own = value[d];
      const mode = own === undefined ? (inheritLevel ? 'inherit' : 'all') : own.length ? 'only' : 'all';
      const parent = inherited?.[d];
      const set = (next: string[] | undefined) => {
        const copy = { ...value };
        if (next === undefined) delete copy[d]; else copy[d] = next;
        onChange(copy);
      };
      return <div className="db-filter" key={d}>
        <label className="db-field-label" htmlFor={`f-${d}`}>{dimension.label}</label>
        <select id={`f-${d}`} value={mode} onChange={e => {
          const m = e.target.value;
          set(m === 'inherit' ? undefined : m === 'all' ? (inheritLevel ? [] : undefined) : (parent?.length ? parent : [dimension.values[0].key]));
        }}>
          {inheritLevel && <option value="inherit">{inheritText(t, inheritLevel, parent?.length ? parent.map(k => labelOf(d, k)).join(', ') : t.common.all)}</option>}
          <option value="all">{t.editor.allValues}</option>
          <option value="only">{t.editor.onlySelected}</option>
        </select>
        {mode === 'only' && own && <div className="db-checks">{dimension.values.map(v => {
          const checked = own.includes(v.key);
          return <label key={v.key}><input type="checkbox" checked={checked} disabled={checked && own.length === 1}
            onChange={() => set(checked ? own.filter(k => k !== v.key) : [...own, v.key])}/>{v.label}</label>;
        })}</div>}
        {ignored.includes(d) && <span className="db-hint">{t.editor.notForShares}</span>}
        {dimension.note && <span className="db-hint">{dimension.note}</span>}
      </div>;
    })}
  </fieldset>;
}

/** Context settings of one level; parent = null for the page (nothing to inherit). */
function ContextEditor({ context, parent, catalog, ignored = [], onChange }: {
  context: ContextOverrides; parent: { level: Level; raw: Required<ContextOverrides>; resolved: ResolvedContext } | null;
  catalog: Catalog; ignored?: DimensionId[]; onChange<K extends ContextKey>(key: K, value: ContextOverrides[K] | undefined): void;
}) {
  const t = useT();
  const compareText = (c: Compare) => c.kind === 'custom' ? formatPeriod(c) : t.editor.compareKinds[c.kind];
  const period = parent ? resolveRangeOrParent(context.range, parent.resolved, catalog.today) : resolveRangeOrParent(context.range, null, catalog.today);
  return <>
    <RangeField value={context.range} today={catalog.today} inherit={parent && { level: parent.level, context: parent.resolved, range: parent.raw.range }} onChange={v => onChange('range', v)}/>
    <CompareField value={context.compare} period={period} inherit={parent && { level: parent.level, compare: parent.raw.compare, text: compareText(parent.raw.compare) }} onChange={v => onChange('compare', v)}/>
    <GranularityField value={context.granularity} inherit={parent && { level: parent.level, value: parent.raw.granularity }} onChange={v => onChange('granularity', v)}/>
    <FiltersField value={context.filters ?? {}} inherited={parent?.resolved.filters ?? null} inheritLevel={parent?.level ?? null} catalog={catalog} ignored={ignored}
      onChange={v => onChange('filters', Object.keys(v).length || !parent ? v : undefined)}/>
  </>;
}

const inheritText = (t: ReturnType<typeof useT>, level: Level, value: string) =>
  level === 'page' ? t.editor.inheritPage(value) : t.editor.inheritSection(value);

function resolveRangeOrParent(range: DateRange | undefined, parent: ResolvedContext | null, today: string) {
  return range ? resolveRange(range, today) : parent?.period ?? resolveRange({ kind: 'relative', preset: 'last_30_days' }, today);
}

/** Raw (unresolved) settings a level would pass down: nearest defined value. */
function rawContext(page: Page, sectionId?: string): Required<ContextOverrides> {
  const section = page.sections.find(s => s.id === sectionId);
  return {
    range: section?.context.range ?? page.context.range,
    compare: section?.context.compare ?? page.context.compare,
    granularity: section?.context.granularity ?? page.context.granularity,
    filters: { ...page.context.filters, ...section?.context.filters },
  };
}
const EMPTY_SECTION = { id: '', title: '', collapsed: false, context: {}, widgets: [] };

export function PageEditor({ store, catalog, onClose }: { store: Store; catalog: Catalog; onClose(): void }) {
  const page = useLocalizedPage(store);
  const state = store.getState();
  const t = useT();
  return <Panel title={t.editor.pageSettings} onClose={onClose}>
    <Field label={t.editor.name}><input value={page.title} maxLength={120} onChange={e => state.updatePage({ title: e.target.value })}/></Field>
    <p className="db-hint">{t.editor.pageHint}</p>
    <ContextEditor context={page.context} parent={null} catalog={catalog}
      onChange={(key, value) => { if (value !== undefined) state.setPageContext(key, value as never); }}/>
  </Panel>;
}

export function SectionEditor({ store, catalog, sectionId, onClose }: { store: Store; catalog: Catalog; sectionId: string; onClose(): void }) {
  const page = useLocalizedPage(store);
  const [confirm, setConfirm] = useState(false);
  const t = useT();
  const section = page.sections.find(s => s.id === sectionId);
  if (!section) return null;
  const state = store.getState();
  const index = page.sections.indexOf(section);
  return <Panel title={t.editor.sectionSettings} onClose={onClose} footer={<>
    <button type="button" className="db-button db-button--ghost" onClick={() => { state.duplicateSection(section.id); onClose(); }}>{t.editor.duplicateSection}</button>
    <button type="button" className="db-button db-button--ghost" disabled={index === 0} onClick={() => state.moveSection(section.id, index - 1)}>{t.editor.up}</button>
    <button type="button" className="db-button db-button--ghost" disabled={index === page.sections.length - 1} onClick={() => state.moveSection(section.id, index + 1)}>{t.editor.down}</button>
    {confirm ? <span className="db-confirm">{t.editor.deleteSectionConfirm} <button type="button" className="db-button db-button--danger" onClick={() => { state.removeSection(section.id); onClose(); }}>{t.editor.delete}</button></span>
      : <button type="button" className="db-button db-button--ghost db-push" onClick={() => setConfirm(true)}>{t.editor.delete}</button>}
  </>}>
    <Field label={t.editor.name}><input value={section.title} maxLength={120} onChange={e => state.updateSection(section.id, { title: e.target.value })}/></Field>
    <Field label={t.editor.sectionWidth} hint={t.editor.sectionWidthHint}>
      <select value={section.size ?? 'XL'} onChange={e => state.updateSection(section.id, { size: e.target.value as SectionSize })}>
        {SECTION_SIZES.map(s => <option key={s} value={s}>{t.editor.sectionSizes[s]}</option>)}
      </select>
    </Field>
    <p className="db-hint">{t.editor.sectionHint}</p>
    <ContextEditor context={section.context} catalog={catalog}
      parent={{ level: 'page', raw: rawContext(page), resolved: resolveContext(page, EMPTY_SECTION, undefined, catalog.today) }}
      onChange={(key, value) => state.setSectionContext(section.id, key, value)}/>
  </Panel>;
}


/** Data and look of a widget (without inherited context). */
function WidgetFields({ widget, catalog, onChange }: { widget: Widget; catalog: Catalog; onChange(w: Widget): void }) {
  const set = (patch: Partial<Widget>) => onChange(normalizeWidget({ ...widget, ...patch }, catalog));
  const dims = allowedDimensions(widget.metrics, catalog);
  const dimLabel = (d: DimensionId) => catalog.dimensions.find(x => x.id === d)?.label ?? d;
  const metric = (id: string) => catalog.metrics.find(m => m.id === id);
  const t = useT();
  const statusMark = (id: string) => metric(id)?.status === 'provisional' ? t.widget.statusProvisional : '';
  return <>
    <Group label={t.editor.widgetType}>
      <div className="db-segmented" role="radiogroup" aria-label={t.editor.widgetType}>{WIDGET_TYPES.map(type =>
        <button type="button" role="radio" aria-checked={widget.type === type} key={type} className={widget.type === type ? 'is-active' : ''} onClick={() => set({ type })}>{typeLabel(type)}</button>)}</div>
    </Group>
    {isMultiMetric(widget.type)
      ? <fieldset className="db-fieldset"><legend>{t.editor.metricsUpTo(MAX_TABLE_METRICS)}</legend><div className="db-checks">{catalog.metrics.map(m => {
          const checked = widget.metrics.includes(m.id);
          const blocked = widget.dimension ? m.disallowed_dimensions.includes(widget.dimension) : false;
          return <label key={m.id} title={m.note}><input type="checkbox" checked={checked} disabled={(checked && widget.metrics.length === 1) || (!checked && blocked)}
            onChange={() => set({ metrics: checked ? widget.metrics.filter(id => id !== m.id) : [...widget.metrics, m.id] })}/>{m.label}{statusMark(m.id)}</label>;
        })}</div></fieldset>
      : <Field label={t.editor.metric} hint={metric(widget.metrics[0])?.note}>
          <select value={widget.metrics[0]} onChange={e => set({ metrics: [e.target.value] })}>
            {catalog.metrics.map(m => <option key={m.id} value={m.id}>{m.label}{statusMark(m.id)}</option>)}
          </select>
        </Field>}
    {(widget.type === 'breakdown' || widget.type === 'table') && <Field label={t.editor.dimension}>
      <select value={widget.dimension} onChange={e => set({ dimension: e.target.value as DimensionId })}>{dims.map(d => <option key={d} value={d}>{dimLabel(d)}</option>)}</select>
    </Field>}
    {widget.type === 'trend' && <Field label={t.editor.split}>
      <select value={widget.split ?? ''} onChange={e => set({ split: (e.target.value || undefined) as DimensionId | undefined })}>
        <option value="">{t.editor.noSplit}</option>{dims.map(d => <option key={d} value={d}>{dimLabel(d)}</option>)}
      </select>
    </Field>}
    <Group label={t.editor.view}>
      <div className="db-segmented" role="radiogroup" aria-label={t.editor.view}>{allowedViews(widget.type, widget.metrics, catalog).map(v =>
        <button type="button" role="radio" aria-checked={widget.view === v} key={v} className={widget.view === v ? 'is-active' : ''} onClick={() => set({ view: v })}>{viewLabel(v)}</button>)}</div>
    </Group>
    {widget.type === 'breakdown' && <Field label={t.editor.topN}>
      <input type="number" min={1} max={50} value={widget.topN ?? 10} onChange={e => { const n = Number(e.target.value); if (n >= 1 && n <= 50) set({ topN: n }); }}/>
    </Field>}
    <Field label={t.editor.size}>
      <select value={widget.size} onChange={e => set({ size: e.target.value as WidgetSize })}>{WIDGET_SIZES.map(s => <option key={s} value={s}>{t.editor.widgetSizes[s]}</option>)}</select>
    </Field>
    <Field label={t.editor.title} hint={t.editor.titleHint}>
      <input value={widget.title ?? ''} maxLength={120} placeholder={widgetTitle({ ...widget, title: undefined }, catalog)} onChange={e => onChange({ ...widget, title: e.target.value || undefined })}/>
    </Field>
  </>;
}

const ignoredFor = (widget: Widget, catalog: Catalog) =>
  [...new Set(widget.metrics.flatMap(id => catalog.metrics.find(m => m.id === id)?.ignores_filters ?? []))] as DimensionId[];

export function WidgetEditor({ store, catalog, widgetId, onClose }: { store: Store; catalog: Catalog; widgetId: string; onClose(): void }) {
  const page = useLocalizedPage(store);
  const [confirm, setConfirm] = useState(false);
  const t = useT();
  const section = page.sections.find(s => s.widgets.some(w => w.id === widgetId));
  const widget = section?.widgets.find(w => w.id === widgetId);
  const [target, setTarget] = useState(section?.id ?? '');
  if (!section || !widget) return null;
  const state = store.getState();
  return <Panel title={t.editor.widgetSettings} onClose={onClose} wide footer={<>
    <label className="db-inline">{t.editor.targetSection} <select value={target} onChange={e => setTarget(e.target.value)}>{page.sections.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</select></label>
    <button type="button" className="db-button db-button--ghost" onClick={() => state.copyWidget(widget.id, target)}>{t.editor.copyThere}</button>
    <button type="button" className="db-button db-button--ghost" disabled={target === section.id} onClick={() => state.moveWidget(widget.id, target, Number.MAX_SAFE_INTEGER)}>{t.editor.move}</button>
    {confirm ? <span className="db-confirm">{t.editor.deleteWidgetConfirm} <button type="button" className="db-button db-button--danger" onClick={() => { state.removeWidget(widget.id); onClose(); }}>{t.editor.delete}</button></span>
      : <button type="button" className="db-button db-button--ghost db-push" onClick={() => setConfirm(true)}>{t.editor.delete}</button>}
  </>}>
    <div className="db-editor-grid">
      <div>
        <h3 className="db-panel-sub">{t.editor.dataAndLook}</h3>
        <WidgetFields widget={widget} catalog={catalog} onChange={next => { const { id: _id, context: _c, ...patch } = next; state.updateWidget(widget.id, { ...patch, title: next.title }); }}/>
      </div>
      <div>
        <h3 className="db-panel-sub">{t.editor.ownSettings}</h3>
        <p className="db-hint">{t.editor.ownHint(section.title)}</p>
        <ContextEditor context={widget.context} catalog={catalog} ignored={ignoredFor(widget, catalog)}
          parent={{ level: 'section', raw: rawContext(page, section.id), resolved: resolveContext(page, section, undefined, catalog.today) }}
          onChange={(key, value) => state.setWidgetContext(widget.id, key, value)}/>
        {Object.keys(widget.context).length > 0 && <button type="button" className="db-button db-button--ghost" onClick={() => state.resetWidgetContext(widget.id)}>{t.editor.resetAll}</button>}
      </div>
    </div>
  </Panel>;
}

export function AddWidgetPanel({ store, catalog, sectionId, onClose }: { store: Store; catalog: Catalog; sectionId: string; onClose(): void }) {
  const page = useLocalizedPage(store);
  const t = useT();
  const [templateId, setTemplateId] = useState<Template['id'] | ''>(TEMPLATES[0].id);
  const [draft, setDraft] = useState<Widget>(() => normalizeWidget(widgetFromTemplate(TEMPLATES[0].id), catalog));
  const section = page.sections.find(s => s.id === sectionId);
  if (!section) return null;
  const choose = (id: Template['id']) => { setTemplateId(id); setDraft(normalizeWidget(widgetFromTemplate(id), catalog)); };
  return <Panel title={t.editor.newWidget(section.title)} onClose={onClose} wide footer={<>
    <span className="db-hint">{t.editor.addHint}</span>
    <button type="button" className="db-button db-push" onClick={() => { store.getState().addWidget(section.id, draft); onClose(); }}>{t.editor.add}</button>
  </>}>
    <div className="db-editor-grid">
      <div>
        <h3 className="db-panel-sub">{t.editor.template}</h3>
        <div className="db-templates" role="radiogroup" aria-label={t.editor.templatesAria}>{TEMPLATES.map(tpl =>
          <button type="button" role="radio" aria-checked={templateId === tpl.id} key={tpl.id} className={templateId === tpl.id ? 'is-active' : ''} onClick={() => choose(tpl.id)}>
            <b>{templateLabel(tpl.id)}</b><small>{typeLabel(tpl.widget.type)} · {viewLabel(tpl.widget.view)}</small></button>)}</div>
        <h3 className="db-panel-sub">{t.editor.customize}</h3>
        <WidgetFields widget={draft} catalog={catalog} onChange={w => { setDraft(w); setTemplateId(''); }}/>
      </div>
      <div className="db-preview">
        <h3 className="db-panel-sub">{t.editor.preview}</h3>
        <div className="db-grid db-grid--preview"><WidgetCard widget={{ ...draft, size: 'XL' }} page={page} section={section} catalog={catalog} store={store} preview/></div>
      </div>
    </div>
  </Panel>;
}
