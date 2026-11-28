// Rendering copy of the page with default titles in the current language.
// Store actions work with ids, so the copy is only for display.
import { useMemo } from 'react';
import { useStore, type StoreApi } from 'zustand';
import { displayTitle, useT, type Messages } from '../i18n';
import type { DashboardState } from './store';
import type { Page } from './types';

export function localizePage(page: Page, t: Messages): Page {
  return {
    ...page,
    title: displayTitle(page.title, t),
    sections: page.sections.map(section => ({
      ...section,
      title: displayTitle(section.title, t),
      widgets: section.widgets.map(widget => widget.title ? { ...widget, title: displayTitle(widget.title, t) } : widget),
    })),
  };
}

export function useLocalizedPage(store: StoreApi<DashboardState>): Page {
  const page = useStore(store, s => s.page);
  const t = useT();
  return useMemo(() => localizePage(page, t), [page, t]);
}
