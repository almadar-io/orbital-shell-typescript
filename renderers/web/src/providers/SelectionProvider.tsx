'use client';
/**
 * SelectionProvider - Manages selected entity state
 *
 * Separates selection state from the EventBusProvider to maintain
 * clean architecture (event bus stays pure pub/sub).
 *
 * This provider:
 * - Listens to the events its `selectEvents` prop names to track the selected entity
 * - Listens to the events its `deselectEvents` prop names to clear the selection
 * - Names no event itself: an embedder that wants selection states the bus names
 * - Provides the selected entity to any component that needs it
 *
 * @packageDocumentation
 */

import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type ReactNode,
} from 'react';
import { type BusEvent } from '@almadar/core';
import { useEventBus } from '../core';
import { createLogger } from '@almadar/logger';
import type { EntityRow } from '@almadar/core';

const log = createLogger('almadar:ui:selection');

// ============================================================================
// Types
// ============================================================================

export interface SelectionContextType<T = EntityRow> {
  /** The currently selected entity */
  selected: T | null;
  /** Manually set the selected entity */
  setSelected: (entity: T | null) => void;
  /** Clear the selection */
  clearSelection: () => void;
  /** Check if an entity is selected */
  isSelected: (entity: T) => boolean;
}

// ============================================================================
// Context
// ============================================================================

const SelectionContext = createContext<SelectionContextType | null>(null);

// ============================================================================
// Provider
// ============================================================================

interface SelectionProviderProps {
  children: ReactNode;
  /** Enable debug logging */
  debug?: boolean;
  /** Custom comparison function for isSelected */
  compareEntities?: (a: EntityRow, b: EntityRow) => boolean;
  /** Bus events (without the `UI:` prefix) whose `row` payload becomes the selection. */
  selectEvents?: readonly string[];
  /** Bus events (without the `UI:` prefix) that clear the selection. */
  deselectEvents?: readonly string[];
}

/**
 * Default entity comparison - compares by id field
 */
const NO_EVENTS: readonly string[] = [];

const defaultCompareEntities = (a: EntityRow, b: EntityRow): boolean => {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.id !== undefined && a.id === b.id;
};

/**
 * Provider component for selection state.
 *
 * Must be used within an EventBusProvider.
 *
 * @example
 * ```tsx
 * function OrderListPage() {
 *   return (
 *     <EventBusProvider>
 *       <SelectionProvider debug={process.env.NODE_ENV === 'development'}>
 *         <OrderTable />
 *         <OrderDetailDrawer />
 *       </SelectionProvider>
 *     </EventBusProvider>
 *   );
 * }
 * ```
 */
export function SelectionProvider({
  children,
  debug = false,
  compareEntities = defaultCompareEntities,
  selectEvents = NO_EVENTS,
  deselectEvents = NO_EVENTS,
}: SelectionProviderProps) {
  const eventBus = useEventBus();
  const [selected, setSelectedState] = useState<EntityRow | null>(null);

  /**
   * Set the selected entity
   */
  const setSelected = useCallback(
    (entity: EntityRow | null) => {
      setSelectedState(entity);
      if (debug) {
        log.debug('Selection set', () => ({
          hasEntity: entity !== null && entity !== undefined,
          entityId: entity ? String(entity.id ?? '') : '',
        }));
      }
    },
    [debug]
  );

  /**
   * Clear the selection
   */
  const clearSelection = useCallback(() => {
    setSelectedState(null);
    if (debug) {
      log.debug('Selection cleared');
    }
  }, [debug]);

  /**
   * Check if an entity is selected
   */
  const isSelected = useCallback(
    (entity: EntityRow): boolean => {
      return selected !== null ? compareEntities(selected, entity) : false;
    },
    [selected, compareEntities]
  );

  /**
   * Listen to event bus for selection events
   */
  useEffect(() => {
    // Handle selection events
    const handleSelect = (event: BusEvent) => {
      const row = event.payload?.row;
      if (row && typeof row === 'object' && !Array.isArray(row)) {
        setSelected(row as EntityRow);
        if (debug) {
          log.debug('event received', () => ({
            type: event.type,
            rowId: row && typeof row === 'object' ? String((row as EntityRow).id ?? '') : '',
          }));
        }
      }
    };

    // Handle deselection events
    const handleDeselect = (event: BusEvent) => {
      clearSelection();
      if (debug) {
        log.debug('event received - clearing selection', { type: event.type });
      }
    };

    const unsubs = [
      ...selectEvents.map((name) => eventBus.on(`UI:${name}`, handleSelect)),
      ...deselectEvents.map((name) => eventBus.on(`UI:${name}`, handleDeselect)),
    ];

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }, [eventBus, setSelected, clearSelection, debug, selectEvents, deselectEvents]);

  const contextValue: SelectionContextType = {
    selected,
    setSelected,
    clearSelection,
    isSelected,
  };

  return (
    <SelectionContext.Provider value={contextValue}>
      {children}
    </SelectionContext.Provider>
  );
}

// ============================================================================
// Hook
// ============================================================================

/**
 * Hook to access selection state.
 *
 * @throws Error if used outside SelectionProvider
 *
 * @example
 * ```tsx
 * function OrderDetailDrawer() {
 *   const { selected, clearSelection } = useSelection<Order>();
 *
 *   if (!selected) return null;
 *
 *   return (
 *     <Drawer onClose={clearSelection}>
 *       <OrderDetail order={selected} />
 *     </Drawer>
 *   );
 * }
 * ```
 */
export function useSelection<T = EntityRow>(): SelectionContextType<T> {
  const context = useContext(SelectionContext);

  if (!context) {
    throw new Error('useSelection must be used within a SelectionProvider');
  }

  return context as SelectionContextType & SelectionContextType<T>;
}

/**
 * Hook to access selection state with fallback for components
 * that may be used outside SelectionProvider.
 *
 * Returns null if no SelectionProvider is found.
 */
export function useSelectionOptional<T = EntityRow>(): SelectionContextType<T> | null {
  const context = useContext(SelectionContext);
  return context as SelectionContextType<T> | null;
}

export { SelectionContext };
