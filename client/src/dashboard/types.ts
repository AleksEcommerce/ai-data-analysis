// Dashboard configuration model: Page -> Section -> Widget.
// Context settings (range, compare, granularity, filters) are inherited
// widget -> section -> page; an undefined value means "inherit".

export const SCHEMA_VERSION = 1;

export type DimensionId = 'customer_segment' | 'entry_category' | 'entry_group_kind';
export const DIMENSIONS: DimensionId[] = ['customer_segment', 'entry_category', 'entry_group_kind'];

export type RelativePreset =
  | 'yesterday' | 'last_7_days' | 'last_30_days' | 'last_90_days'
  | 'this_week' | 'last_week' | 'this_month' | 'last_month' | 'this_year';

export type DateRange =
  | { kind: 'fixed'; from: string; to: string }
  | { kind: 'relative'; preset: RelativePreset };

export type Compare =
  | { kind: 'none' }
  | { kind: 'previous_period' }
  | { kind: 'previous_year' }
  | { kind: 'custom'; from: string; to: string };

export type Granularity = 'auto' | 'day' | 'week' | 'month';

/** Per dimension: undefined = inherit, [] = all values (clears an inherited filter), [..] = only these. */
export type Filters = Partial<Record<DimensionId, string[]>>;

export type ContextOverrides = {
  range?: DateRange;
  compare?: Compare;
  granularity?: Granularity;
  filters?: Filters;
};
export type PageContext = Required<Omit<ContextOverrides, 'filters'>> & { filters: Filters };
export type ContextKey = keyof ContextOverrides;

export type WidgetType = 'kpi' | 'trend' | 'breakdown' | 'table';
export type WidgetView = 'tile' | 'line' | 'bar' | 'area' | 'donut' | 'list' | 'table';
/** Width in a 12-column grid: S ¼ (3), M ⅓ (4), H ½ (6), L ⅔ (8), T ¾ (9), XL full (12). */
export type WidgetSize = 'S' | 'M' | 'H' | 'L' | 'T' | 'XL';
export const WIDGET_SIZES: WidgetSize[] = ['S', 'M', 'H', 'L', 'T', 'XL'];

export const VIEWS_BY_TYPE: Record<WidgetType, WidgetView[]> = {
  kpi: ['tile'],
  trend: ['line', 'bar', 'area'],
  breakdown: ['bar', 'donut', 'list'],
  table: ['table'],
};

export type Widget = {
  id: string;
  type: WidgetType;
  view: WidgetView;
  title?: string;
  metrics: string[];
  /** Dimension for breakdown and table widgets. */
  dimension?: DimensionId;
  /** Splits a trend into series (e.g. new vs returning customers). */
  split?: DimensionId;
  topN?: number;
  size: WidgetSize;
  context: ContextOverrides;
};

/** Section width on the page's 12-column grid: M ⅓, H ½, L ⅔, XL full (default). */
export type SectionSize = 'M' | 'H' | 'L' | 'XL';
export const SECTION_SIZES: SectionSize[] = ['XL', 'L', 'H', 'M'];

export type Section = {
  id: string;
  title: string;
  collapsed: boolean;
  /** Missing in layouts saved before 2026-11-28: full width. */
  size?: SectionSize;
  context: ContextOverrides;
  widgets: Widget[];
};

export type Page = {
  version: typeof SCHEMA_VERSION;
  title: string;
  context: PageContext;
  sections: Section[];
};

export type Period = { from: string; to: string };
