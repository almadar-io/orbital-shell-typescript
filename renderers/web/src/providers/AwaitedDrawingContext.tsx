'use client';
/**
 * AwaitedDrawingContext — what an empty slot or embedded frame paints while a
 * trait's server round trip is in flight: the drawing the kernel names for it
 * (`AwaitingTrait.renders`). With no provider nothing is ever awaiting.
 *
 * @packageDocumentation
 */

import React, { createContext, useContext, useMemo, useSyncExternalStore } from 'react';
import { EventBusContext, type EventBusContextTypeExtended } from '../core/providers/EventBusProvider';
import { useRootEventBus } from '../core/hooks/useEventBus';
import type { SlotContent } from '../hooks/useUISlots';

export interface AwaitedDrawingSource {
  /** The drawing for a top-level slot, from the awaiting traits that paint there. */
  forSlot: (slot: string) => SlotContent | null;
  /** The drawing an embedded trait's frame shows. */
  forTrait: (traitName: string) => SlotContent | null;
  subscribe: (callback: () => void) => () => void;
  getVersion: () => number;
}

export const AwaitedDrawingContext = createContext<AwaitedDrawingSource | null>(null);

/** Set inside an awaited drawing: the bus the page itself has, for a live frame within it. */
const AwaitedPaintContext = createContext<{ page: EventBusContextTypeExtended | null } | null>(null);

export function useInAwaitedDrawing(): boolean {
  return useContext(AwaitedPaintContext) !== null;
}

const NOOP_SUBSCRIBE = (): (() => void) => () => undefined;
const ZERO = (): number => 0;

export function useAwaitedDrawing(target: { slot: string } | { trait: string }): SlotContent | null {
  const source = useContext(AwaitedDrawingContext);
  const version = useSyncExternalStore(source?.subscribe ?? NOOP_SUBSCRIBE, source?.getVersion ?? ZERO, ZERO);
  const slot = 'slot' in target ? target.slot : undefined;
  const trait = 'trait' in target ? target.trait : undefined;
  return useMemo(() => {
    if (source === null) return null;
    if (slot !== undefined) return source.forSlot(slot);
    return trait !== undefined ? source.forTrait(trait) : null;
  }, [source, version, slot, trait]);
}

/** The attributes of an awaited drawing's box: busy, and (when `inert`) nothing in it can be focused or clicked. */
export function awaitedAttributes(busy: boolean, inert: boolean): { inert?: boolean; 'aria-busy'?: boolean } {
  return { ...(busy && { 'aria-busy': true }), ...(inert && { inert: true }) };
}

const noEmit = (): void => undefined;

/**
 * No event leaves an awaited drawing: its components get a bus that sends
 * nothing; a live drawing within it gets the page's bus back.
 */
export function AwaitedPaint({ awaiting, children }: { awaiting: boolean; children: React.ReactNode }): React.ReactElement {
  const held = useContext(EventBusContext);
  const outer = useContext(AwaitedPaintContext);
  const page = outer === null ? held : outer.page;
  const root = useRootEventBus();
  const muted = useMemo(
    () => ({ ...root, emit: noEmit, getSelectedEntity: () => null, clearSelectedEntity: noEmit }),
    [root],
  );
  const drawing = useMemo(() => ({ page }), [page]);
  return (
    <AwaitedPaintContext.Provider value={awaiting ? drawing : null}>
      <EventBusContext.Provider value={awaiting ? muted : page}>{children}</EventBusContext.Provider>
    </AwaitedPaintContext.Provider>
  );
}
