// Drop logic for drag and drop. Widgets are an ordered list per section (no x/y):
// dropping on a widget takes its place, dropping on a section's free area appends.
import type { Page, SectionSize } from './types';

export const SECTION_PREFIX = 'section:';
export const sectionDropId = (sectionId: string) => `${SECTION_PREFIX}${sectionId}`;

export type DropTarget = { sectionId: string; index: number };

export function locate(page: Page, widgetId: string): DropTarget | null {
  for (const section of page.sections) {
    const index = section.widgets.findIndex(w => w.id === widgetId);
    if (index >= 0) return { sectionId: section.id, index };
  }
  return null;
}

/**
 * Where the dragged widget goes. Same section: it takes the target's position
 * (array move). Another section: it is inserted before the target widget, or
 * appended when dropped on the section itself. Returns null for a no-op.
 */
export function dropTarget(page: Page, activeId: string, overId: string | null): DropTarget | null {
  if (!overId || overId === activeId) return null;
  const from = locate(page, activeId);
  if (!from) return null;
  let target: DropTarget | null;
  if (overId.startsWith(SECTION_PREFIX)) {
    const section = page.sections.find(s => s.id === overId.slice(SECTION_PREFIX.length));
    if (!section) return null;
    target = { sectionId: section.id, index: section.id === from.sectionId ? section.widgets.length - 1 : section.widgets.length };
  } else target = locate(page, overId);
  if (!target || (target.sectionId === from.sectionId && target.index === from.index)) return null;
  return target;
}

export type CellRect = { id: string; left: number; top: number; width: number; height: number };

/**
 * Position for a drop on a section's free area, in reading order: the number of
 * widgets (other than the dragged one) that come before the pointer. A widget is
 * before the point when it ends above it, or is in the same row and its centre is
 * to the left. Dropping in the empty space right of a row puts the widget at the end of that row.
 */
export function insertionIndex(cells: CellRect[], point: { x: number; y: number }, activeId: string): number {
  return cells.filter(c => c.id !== activeId).filter(c =>
    c.top + c.height <= point.y || (c.top <= point.y && c.left + c.width / 2 < point.x)).length;
}

// Sections on the page's 12-column grid: which visual row each section lands in.
const SECTION_COLUMNS: Record<SectionSize, number> = { XL: 12, L: 8, H: 6, M: 4 };

/** Row number per section, packing widths left to right like the CSS grid does. */
export function sectionRows(sizes: (SectionSize | undefined)[]): number[] {
  let row = 0, used = 0;
  return sizes.map(size => {
    const columns = SECTION_COLUMNS[size ?? 'XL'];
    if (used + columns > 12) { row += 1; used = 0; }
    used += columns;
    return row;
  });
}

/** True when the section shares its row with another one (arrows become ← →). */
export function sharesRow(sizes: (SectionSize | undefined)[], index: number): boolean {
  const rows = sectionRows(sizes);
  return rows.filter(r => r === rows[index]).length > 1;
}
