// Settings panels for page, section and widget. Changes apply immediately and
// can be undone from the toolbar.
import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { StoreApi } from 'zustand';
import { useStore } from 'zustand';
import type { Catalog } from './api';
import { allowedDimensions, allowedViews, isMultiMetric, MAX_TABLE_METRICS, normalizeWidget, TYPE_LABELS, VIEW_LABELS } from './compat';
import { dayCount, describeRange, isValidDate, PRESET_LABELS, resolveRange } from './dates';
import { TEMPLATES, widgetFromTemplate } from './defaults';
import { formatPeriod } from './format';
import { resolveContext, type ResolvedContext } from './model';
import type { DashboardState } from './store';
import { DIMENSIONS, type Compare, type ContextKey, type ContextOverrides, type DateRange, type DimensionId, type Filters, type Granularity, type Page, type RelativePreset, type Widget, type WidgetSize, type WidgetType, WIDGET_SIZES } from './types';
import { WidgetCard, widgetTitle } from './WidgetCard';

const MAX_DAYS = 366;
type Store = StoreApi<DashboardState>;

export function Panel({ title, onClose, children, footer, wide = false }: { title: string; onClose(): void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, select, button')?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); previous?.focus?.(); };
  }, [onClose]);
  return <div className="db-overlay" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`db-panel ${wide ? 'db-panel--wide' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
      <header className="db-panel-head"><h2 id={titleId}>{title}</h2><button type="button" className="db-icon-button" aria-label="Закрыть" onClick={onClose}>✕</button></header>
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
  const error = !isValidDate(draft.from) || !isValidDate(draft.to) ? 'Укажите обе даты.'
    : draft.from > draft.to ? 'Начало позже конца.' : dayCount(draft) > MAX_DAYS ? `Не больше ${MAX_DAYS} дней.` : '';
  const set = (patch: Partial<typeof draft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    if (isValidDate(next.from) && isValidDate(next.to) && next.from <= next.to && dayCount(next) <= MAX_DAYS) onChange(next);
  };
  return <><div className="db-dates">
    <label>с <input type="date" value={draft.from} onChange={e => set({ from: e.target.value })}/></label>
    <label>по <input type="date" value={draft.to} onChange={e => set({ to: e.target.value })}/></label>
  </div>{error && <span className="db-field-error" role="alert">{error}</span>}</>;
}

const PRESETS = Object.keys(PRESET_LABELS) as RelativePreset[];

type InheritInfo = { label: string; context: ResolvedContext; range: DateRange } | null;

function RangeField({ value, inherit, today, onChange }: { value: DateRange | undefined; inherit: InheritInfo; today: string; onChange(v: DateRange | undefined): void }) {
  const mode = !value ? 'inherit' : value.kind === 'fixed' ? 'fixed' : value.preset;
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  return <Field label="Период" hint={value?.kind === 'relative' ? 'Относительный период сдвигается каждый день и заканчивается вчера.' : undefined}
    extra={value?.kind === 'fixed' && <DatesInput from={value.from} to={value.to} onChange={p => onChange({ kind: 'fixed', ...p })}/>}>
    <select value={mode} onChange={e => {
      const v = e.target.value;
      if (v === 'inherit') onChange(undefined);
      else if (v === 'fixed') onChange({ kind: 'fixed', from: (inherit?.context.period.from ?? yesterday), to: (inherit?.context.period.to ?? yesterday) });
      else onChange({ kind: 'relative', preset: v as RelativePreset });
    }}>
      {inherit && <option value="inherit">Как у {inherit.label}: {describeRange(inherit.range)} ({formatPeriod(inherit.context.period)})</option>}
      {PRESETS.map(p => <option key={p} value={p}>{PRESET_LABELS[p]}</option>)}
      <option value="fixed">Свои даты</option>
    </select>
  </Field>;
}

const COMPARE_LABELS = { none: 'Без сравнения', previous_period: 'Предыдущий период', previous_year: 'Тот же период год назад', custom: 'Свои даты' } as const;

function CompareField({ value, inherit, period, onChange }: { value: Compare | undefined; inherit: { label: string; compare: Compare; text: string } | null; period: { from: string; to: string }; onChange(v: Compare | undefined): void }) {
  const mode = value?.kind ?? 'inherit';
  return <Field label="Сравнение" hint="Сравнение на графике выравнивается по порядковому дню периода."
    extra={value?.kind === 'custom' && <DatesInput from={value.from} to={value.to} onChange={p => onChange({ kind: 'custom', ...p })}/>}>
    <select value={mode} onChange={e => {
      const v = e.target.value as keyof typeof COMPARE_LABELS | 'inherit';
      if (v === 'inherit') onChange(undefined);
      else if (v === 'custom') onChange({ kind: 'custom', from: period.from, to: period.to });
      else onChange({ kind: v });
    }}>
      {inherit && <option value="inherit">Как у {inherit.label}: {inherit.text}</option>}
      {(Object.keys(COMPARE_LABELS) as (keyof typeof COMPARE_LABELS)[]).map(k => <option key={k} value={k}>{COMPARE_LABELS[k]}</option>)}
    </select>
  </Field>;
}

const GRANULARITY_LABELS: Record<Granularity, string> = { auto: 'Авто (по длине периода)', day: 'День', week: 'Неделя', month: 'Месяц' };

function GranularityField({ value, inherit, onChange }: { value: Granularity | undefined; inherit: { label: string; value: Granularity } | null; onChange(v: Granularity | undefined): void }) {
  return <Field label="Шаг времени" hint="Для KPI и графиков динамики.">
    <select value={value ?? 'inherit'} onChange={e => onChange(e.target.value === 'inherit' ? undefined : e.target.value as Granularity)}>
      {inherit && <option value="inherit">Как у {inherit.label}: {GRANULARITY_LABELS[inherit.value].toLowerCase()}</option>}
      {(Object.keys(GRANULARITY_LABELS) as Granularity[]).map(g => <option key={g} value={g}>{GRANULARITY_LABELS[g]}</option>)}
    </select>
  </Field>;
}

function FiltersField({ value, inherited, inheritLabel, catalog, ignored, onChange }: {
  value: Filters; inherited: Partial<Record<DimensionId, string[]>> | null; inheritLabel: string | null; catalog: Catalog; ignored: DimensionId[]; onChange(v: Filters): void;
}) {
  const labelOf = (d: DimensionId, key: string) => catalog.dimensions.find(x => x.id === d)?.values.find(v => v.key === key)?.label ?? key;
  return <fieldset className="db-fieldset"><legend>Фильтры</legend>
    {DIMENSIONS.map(d => {
      const dimension = catalog.dimensions.find(x => x.id === d);
      if (!dimension) return null;
      const own = value[d];
      const mode = own === undefined ? (inheritLabel ? 'inherit' : 'all') : own.length ? 'only' : 'all';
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
          set(m === 'inherit' ? undefined : m === 'all' ? (inheritLabel ? [] : undefined) : (parent?.length ? parent : [dimension.values[0].key]));
        }}>
          {inheritLabel && <option value="inherit">Как у {inheritLabel}: {parent?.length ? parent.map(k => labelOf(d, k)).join(', ') : 'все'}</option>}
          <option value="all">Все значения</option>
          <option value="only">Только выбранные</option>
        </select>
        {mode === 'only' && own && <div className="db-checks">{dimension.values.map(v => {
          const checked = own.includes(v.key);
          return <label key={v.key}><input type="checkbox" checked={checked} disabled={checked && own.length === 1}
            onChange={() => set(checked ? own.filter(k => k !== v.key) : [...own, v.key])}/>{v.label}</label>;
        })}</div>}
        {ignored.includes(d) && <span className="db-hint">Не применяется к долям новых клиентов.</span>}
        {dimension.note && <span className="db-hint">{dimension.note}</span>}
      </div>;
    })}
  </fieldset>;
}

/** Context settings of one level; parent = null for the page (nothing to inherit). */
function ContextEditor({ context, parent, catalog, ignored = [], onChange }: {
  context: ContextOverrides; parent: { label: string; raw: Required<ContextOverrides>; resolved: ResolvedContext } | null;
  catalog: Catalog; ignored?: DimensionId[]; onChange<K extends ContextKey>(key: K, value: ContextOverrides[K] | undefined): void;
}) {
  const compareText = (c: Compare) => c.kind === 'custom' ? formatPeriod(c) : COMPARE_LABELS[c.kind].toLowerCase();
  const period = parent ? resolveRangeOrParent(context.range, parent.resolved, catalog.today) : resolveRangeOrParent(context.range, null, catalog.today);
  return <>
    <RangeField value={context.range} today={catalog.today} inherit={parent && { label: parent.label, context: parent.resolved, range: parent.raw.range }} onChange={v => onChange('range', v)}/>
    <CompareField value={context.compare} period={period} inherit={parent && { label: parent.label, compare: parent.raw.compare, text: compareText(parent.raw.compare) }} onChange={v => onChange('compare', v)}/>
    <GranularityField value={context.granularity} inherit={parent && { label: parent.label, value: parent.raw.granularity }} onChange={v => onChange('granularity', v)}/>
    <FiltersField value={context.filters ?? {}} inherited={parent?.resolved.filters ?? null} inheritLabel={parent?.label ?? null} catalog={catalog} ignored={ignored}
      onChange={v => onChange('filters', Object.keys(v).length || !parent ? v : undefined)}/>
  </>;
}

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
  const page = useStore(store, s => s.page);
  const state = store.getState();
  return <Panel title="Настройки страницы" onClose={onClose}>
    <Field label="Название"><input value={page.title} maxLength={120} onChange={e => state.updatePage({ title: e.target.value })}/></Field>
    <p className="db-hint">Эти значения получают все секции и виджеты, у которых нет своих.</p>
    <ContextEditor context={page.context} parent={null} catalog={catalog}
      onChange={(key, value) => { if (value !== undefined) state.setPageContext(key, value as never); }}/>
  </Panel>;
}

export function SectionEditor({ store, catalog, sectionId, onClose }: { store: Store; catalog: Catalog; sectionId: string; onClose(): void }) {
  const page = useStore(store, s => s.page);
  const [confirm, setConfirm] = useState(false);
  const section = page.sections.find(s => s.id === sectionId);
  if (!section) return null;
  const state = store.getState();
  const index = page.sections.indexOf(section);
  return <Panel title="Настройки секции" onClose={onClose} footer={<>
    <button type="button" className="db-button db-button--ghost" onClick={() => { state.duplicateSection(section.id); onClose(); }}>Дублировать секцию</button>
    <button type="button" className="db-button db-button--ghost" disabled={index === 0} onClick={() => state.moveSection(section.id, index - 1)}>Выше</button>
    <button type="button" className="db-button db-button--ghost" disabled={index === page.sections.length - 1} onClick={() => state.moveSection(section.id, index + 1)}>Ниже</button>
    {confirm ? <span className="db-confirm">Удалить секцию и её виджеты? <button type="button" className="db-button db-button--danger" onClick={() => { state.removeSection(section.id); onClose(); }}>Удалить</button></span>
      : <button type="button" className="db-button db-button--ghost db-push" onClick={() => setConfirm(true)}>Удалить</button>}
  </>}>
    <Field label="Название"><input value={section.title} maxLength={120} onChange={e => state.updateSection(section.id, { title: e.target.value })}/></Field>
    <p className="db-hint">Виджеты секции наследуют эти настройки, если не задали свои.</p>
    <ContextEditor context={section.context} catalog={catalog}
      parent={{ label: 'страницы', raw: rawContext(page), resolved: resolveContext(page, EMPTY_SECTION, undefined, catalog.today) }}
      onChange={(key, value) => state.setSectionContext(section.id, key, value)}/>
  </Panel>;
}

const SIZE_LABELS: Record<WidgetSize, string> = { S: '¼ ширины', M: '⅓ ширины', H: '½ ширины', L: '⅔ ширины', T: '¾ ширины', XL: 'Во всю ширину' };

/** Data and look of a widget (without inherited context). */
function WidgetFields({ widget, catalog, onChange }: { widget: Widget; catalog: Catalog; onChange(w: Widget): void }) {
  const set = (patch: Partial<Widget>) => onChange(normalizeWidget({ ...widget, ...patch }, catalog));
  const dims = allowedDimensions(widget.metrics, catalog);
  const dimLabel = (d: DimensionId) => catalog.dimensions.find(x => x.id === d)?.label ?? d;
  const metric = (id: string) => catalog.metrics.find(m => m.id === id);
  const statusMark = (id: string) => metric(id)?.status === 'provisional' ? ' (предварительно)' : '';
  return <>
    <Group label="Тип виджета">
      <div className="db-segmented" role="radiogroup" aria-label="Тип виджета">{(Object.keys(TYPE_LABELS) as WidgetType[]).map(t =>
        <button type="button" role="radio" aria-checked={widget.type === t} key={t} className={widget.type === t ? 'is-active' : ''} onClick={() => set({ type: t })}>{TYPE_LABELS[t]}</button>)}</div>
    </Group>
    {isMultiMetric(widget.type)
      ? <fieldset className="db-fieldset"><legend>Показатели (до {MAX_TABLE_METRICS})</legend><div className="db-checks">{catalog.metrics.map(m => {
          const checked = widget.metrics.includes(m.id);
          const blocked = widget.dimension ? m.disallowed_dimensions.includes(widget.dimension) : false;
          return <label key={m.id} title={m.note}><input type="checkbox" checked={checked} disabled={(checked && widget.metrics.length === 1) || (!checked && blocked)}
            onChange={() => set({ metrics: checked ? widget.metrics.filter(id => id !== m.id) : [...widget.metrics, m.id] })}/>{m.label}{statusMark(m.id)}</label>;
        })}</div></fieldset>
      : <Field label="Показатель" hint={metric(widget.metrics[0])?.note}>
          <select value={widget.metrics[0]} onChange={e => set({ metrics: [e.target.value] })}>
            {catalog.metrics.map(m => <option key={m.id} value={m.id}>{m.label}{statusMark(m.id)}</option>)}
          </select>
        </Field>}
    {(widget.type === 'breakdown' || widget.type === 'table') && <Field label="Разрез">
      <select value={widget.dimension} onChange={e => set({ dimension: e.target.value as DimensionId })}>{dims.map(d => <option key={d} value={d}>{dimLabel(d)}</option>)}</select>
    </Field>}
    {widget.type === 'trend' && <Field label="Разбить на линии">
      <select value={widget.split ?? ''} onChange={e => set({ split: (e.target.value || undefined) as DimensionId | undefined })}>
        <option value="">Не разбивать</option>{dims.map(d => <option key={d} value={d}>{dimLabel(d)}</option>)}
      </select>
    </Field>}
    <Group label="Отображение">
      <div className="db-segmented" role="radiogroup" aria-label="Отображение">{allowedViews(widget.type, widget.metrics, catalog).map(v =>
        <button type="button" role="radio" aria-checked={widget.view === v} key={v} className={widget.view === v ? 'is-active' : ''} onClick={() => set({ view: v })}>{VIEW_LABELS[v]}</button>)}</div>
    </Group>
    {widget.type === 'breakdown' && <Field label="Сколько значений показать">
      <input type="number" min={1} max={50} value={widget.topN ?? 10} onChange={e => { const n = Number(e.target.value); if (n >= 1 && n <= 50) set({ topN: n }); }}/>
    </Field>}
    <Field label="Размер">
      <select value={widget.size} onChange={e => set({ size: e.target.value as WidgetSize })}>{WIDGET_SIZES.map(s => <option key={s} value={s}>{SIZE_LABELS[s]}</option>)}</select>
    </Field>
    <Field label="Заголовок" hint="Пусто: заголовок по показателю.">
      <input value={widget.title ?? ''} maxLength={120} placeholder={widgetTitle({ ...widget, title: undefined }, catalog)} onChange={e => onChange({ ...widget, title: e.target.value || undefined })}/>
    </Field>
  </>;
}

const ignoredFor = (widget: Widget, catalog: Catalog) =>
  [...new Set(widget.metrics.flatMap(id => catalog.metrics.find(m => m.id === id)?.ignores_filters ?? []))] as DimensionId[];

export function WidgetEditor({ store, catalog, widgetId, onClose }: { store: Store; catalog: Catalog; widgetId: string; onClose(): void }) {
  const page = useStore(store, s => s.page);
  const [confirm, setConfirm] = useState(false);
  const section = page.sections.find(s => s.widgets.some(w => w.id === widgetId));
  const widget = section?.widgets.find(w => w.id === widgetId);
  const [target, setTarget] = useState(section?.id ?? '');
  if (!section || !widget) return null;
  const state = store.getState();
  return <Panel title="Настройки виджета" onClose={onClose} wide footer={<>
    <label className="db-inline">Секция <select value={target} onChange={e => setTarget(e.target.value)}>{page.sections.map(s => <option key={s.id} value={s.id}>{s.title}</option>)}</select></label>
    <button type="button" className="db-button db-button--ghost" onClick={() => state.copyWidget(widget.id, target)}>Копировать туда</button>
    <button type="button" className="db-button db-button--ghost" disabled={target === section.id} onClick={() => state.moveWidget(widget.id, target, Number.MAX_SAFE_INTEGER)}>Переместить</button>
    {confirm ? <span className="db-confirm">Удалить виджет? <button type="button" className="db-button db-button--danger" onClick={() => { state.removeWidget(widget.id); onClose(); }}>Удалить</button></span>
      : <button type="button" className="db-button db-button--ghost db-push" onClick={() => setConfirm(true)}>Удалить</button>}
  </>}>
    <div className="db-editor-grid">
      <div>
        <h3 className="db-panel-sub">Данные и вид</h3>
        <WidgetFields widget={widget} catalog={catalog} onChange={next => { const { id: _id, context: _c, ...patch } = next; state.updateWidget(widget.id, { ...patch, title: next.title }); }}/>
      </div>
      <div>
        <h3 className="db-panel-sub">Свои настройки</h3>
        <p className="db-hint">«Как у секции» значит, что виджет следует за секцией «{section.title}» и после перемещения возьмёт настройки новой секции.</p>
        <ContextEditor context={widget.context} catalog={catalog} ignored={ignoredFor(widget, catalog)}
          parent={{ label: 'секции', raw: rawContext(page, section.id), resolved: resolveContext(page, section, undefined, catalog.today) }}
          onChange={(key, value) => state.setWidgetContext(widget.id, key, value)}/>
        {Object.keys(widget.context).length > 0 && <button type="button" className="db-button db-button--ghost" onClick={() => state.resetWidgetContext(widget.id)}>Вернуть все к настройкам секции</button>}
      </div>
    </div>
  </Panel>;
}

export function AddWidgetPanel({ store, catalog, sectionId, onClose }: { store: Store; catalog: Catalog; sectionId: string; onClose(): void }) {
  const page = useStore(store, s => s.page);
  const [templateId, setTemplateId] = useState(TEMPLATES[0].id);
  const [draft, setDraft] = useState<Widget>(() => normalizeWidget(widgetFromTemplate(TEMPLATES[0].id), catalog));
  const section = page.sections.find(s => s.id === sectionId);
  if (!section) return null;
  const choose = (id: string) => { setTemplateId(id); setDraft(normalizeWidget(widgetFromTemplate(id), catalog)); };
  return <Panel title={`Новый виджет в секции «${section.title}»`} onClose={onClose} wide footer={<>
    <span className="db-hint">Виджет получит период и фильтры секции. Свои настройки можно задать после добавления.</span>
    <button type="button" className="db-button db-push" onClick={() => { store.getState().addWidget(section.id, draft); onClose(); }}>Добавить</button>
  </>}>
    <div className="db-editor-grid">
      <div>
        <h3 className="db-panel-sub">Шаблон</h3>
        <div className="db-templates" role="radiogroup" aria-label="Шаблоны">{TEMPLATES.map(t =>
          <button type="button" role="radio" aria-checked={templateId === t.id} key={t.id} className={templateId === t.id ? 'is-active' : ''} onClick={() => choose(t.id)}>
            <b>{t.label}</b><small>{TYPE_LABELS[t.widget.type]} · {VIEW_LABELS[t.widget.view]}</small></button>)}</div>
        <h3 className="db-panel-sub">Настроить</h3>
        <WidgetFields widget={draft} catalog={catalog} onChange={w => { setDraft(w); setTemplateId(''); }}/>
      </div>
      <div className="db-preview">
        <h3 className="db-panel-sub">Превью с данными секции</h3>
        <div className="db-grid db-grid--preview"><WidgetCard widget={{ ...draft, size: 'XL' }} page={page} section={section} catalog={catalog} store={store} preview/></div>
      </div>
    </div>
  </Panel>;
}
