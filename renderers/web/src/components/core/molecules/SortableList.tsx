'use client';

/**
 * SortableList — drag-to-reorder list (distinct from DataList).
 * DataList is a read/action list with no drag. SortableList owns drag
 * handles and emits a REORDER event with the drop fact { id, sourceGroup, targetGroup, overId } — use it
 * when item ordering is user-controlled. The program orders the rows.
 */
import React, { useCallback } from 'react';
import type { A11yProps, EntityRow, EventEmit, EventPayload, ClassString } from "@almadar/core";
import { cn } from '../../../core';
import { useEventBus } from '../../../core';
import { useDragReorder } from '../../../hooks/useDragReorder';
import { createLogger } from '@almadar/logger';
import { dropFact } from './useDataDnd';
import { Box } from '../../../core';
import { domPassthrough } from '../../../core';
import { HStack } from '../../../core';
import { VStack } from '../../../core';
import { Icon } from '../../../core';

const EMPTY_ITEMS: readonly EntityRow[] = [];
const sortableListLog = createLogger('almadar:ui:sortable-list');

/**
 * SortableList — a drag-and-drop reorderable list of items.
 *
 * @capabilities checklist, task list, to-do list, priority list, ranked list, drag-to-reorder queue
 */
export interface SortableListProps extends A11yProps {
  items: readonly EntityRow[];
  /** Render function for each item. In .lolo: renderItem: (fn item <Component …={@item.field}/>), binding per-item fields via @item.field. */
  renderItem: (item: EntityRow, index: number) => React.ReactNode;
  reorderEvent: EventEmit<{ id: string; sourceGroup: string; targetGroup: string; overId?: string }>;
  /** @payloadFor reorderEvent */
  reorderPayload?: EventPayload;
  dragHandlePosition?: 'left' | 'right';
  className?: ClassString;
}

function useSafeEventBus() {
  try {
    return useEventBus();
  } catch {
    return { emit: () => {}, on: () => () => {}, once: () => {} };
  }
}

function SortableListInner({
  items: initialItemsProp = EMPTY_ITEMS,
  renderItem,
  reorderEvent,
  reorderPayload,
  dragHandlePosition = 'left',
  className,
  ...rest
}: SortableListProps) {
  const eventBus = useSafeEventBus();

  const items = Array.isArray(initialItemsProp) ? initialItemsProp : initialItemsProp ? [initialItemsProp] : [];
  const zoneId = React.useId();

  const handleDrop = useCallback(
    (item: EntityRow, over: EntityRow) => {
      if (item.id === undefined || over.id === undefined) {
        sortableListLog.warn('drop:row-without-id', { hasId: item.id !== undefined, hasOverId: over.id !== undefined });
        return;
      }
      eventBus.emit(`UI:${reorderEvent}`, {
        ...dropFact(item.id, zoneId, zoneId, over.id),
        ...reorderPayload,
      });
    },
    [eventBus, reorderEvent, reorderPayload, zoneId],
  );

  const {
    dragIndex,
    dragOverIndex,
    isDragging,
    getDragHandleProps,
    getItemProps,
  } = useDragReorder<EntityRow>(items, handleDrop);

  return (
    <VStack {...domPassthrough(rest)} gap="none" className={cn('w-full', className)}>
      {items.map((item, index) => {
        const { 'aria-dropeffect': ariaDropEffect, ...itemProps } = getItemProps(index);
        const { 'aria-grabbed': ariaGrabbed, ...handleRest } = getDragHandleProps(index);
        const isBeingDragged = dragIndex === index;
        const showDropIndicator =
          isDragging &&
          dragOverIndex === index &&
          dragOverIndex !== dragIndex;

        const dragHandle = (
          <Box
            className={cn(
              'flex items-center justify-center',
              'text-muted-foreground',
              'hover:text-foreground',
              'transition-colors duration-instant',
              'px-1',
            )}
            aria-grabbed={ariaGrabbed}
            {...handleRest}
          >
            <Icon name="grip-vertical" size="sm" />
          </Box>
        );

        return (
          <Box
            key={index}
            aria-dropeffect={ariaDropEffect as React.AriaAttributes['aria-dropeffect']}
            {...itemProps}
          >
            {/* Drop indicator line above this item */}
            {showDropIndicator && (
              <Box
                className="h-0.5 bg-primary rounded-full"
                style={{ margin: '0 8px' }}
              />
            )}

            <HStack
              gap="sm"
              align="center"
              className={cn(
                'transition-opacity duration-fast',
                isBeingDragged && 'opacity-50',
              )}
            >
              {dragHandlePosition === 'left' && dragHandle}

              <Box className="flex-1 min-w-0">
                {typeof renderItem === 'function' ? renderItem(item, index) : JSON.stringify(item)}
              </Box>

              {dragHandlePosition === 'right' && dragHandle}
            </HStack>
          </Box>
        );
      })}
    </VStack>
  );
}

export const SortableList = SortableListInner;

(SortableList as React.FC).displayName = 'SortableList';
