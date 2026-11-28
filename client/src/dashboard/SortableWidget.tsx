// A widget cell in a section grid that can be dragged by its handle (edit mode only).
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { ComponentProps } from 'react';
import { WidgetCard, widgetTitle } from './WidgetCard';
import { useT } from '../i18n';

type Props = ComponentProps<typeof WidgetCard> & { dropBefore: boolean; dropAfter: boolean };

export function SortableWidget({ dropBefore, dropAfter, ...card }: Props) {
  const { widget, catalog, editing } = card;
  const t = useT();
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: widget.id, disabled: !editing });
  const handle = editing ? <button type="button" ref={setActivatorNodeRef} className="db-drag-handle" {...attributes} {...listeners}
    aria-label={t.dnd.handleAria(widgetTitle(widget, catalog))} title={t.dnd.handle}>⠿<span>{t.dnd.handle}</span></button> : null;
  return <div ref={setNodeRef} data-widget-id={widget.id}
    className={`db-cell db-w-${widget.size} ${widget.type === 'kpi' ? 'db-cell--kpi' : ''} ${isDragging ? 'db-cell--dragging' : ''} ${dropBefore ? 'db-cell--drop-before' : ''} ${dropAfter ? 'db-cell--drop-after' : ''}`}
    style={{ transform: CSS.Translate.toString(transform), transition }}>
    <WidgetCard {...card} handle={handle}/>
  </div>;
}
