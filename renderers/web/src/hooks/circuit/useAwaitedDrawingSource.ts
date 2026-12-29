/**
 * The `AwaitedDrawingSource` over a circuit store: each awaiting trait's entry
 * (`store.awaiting`, kept by the client kernel from server-leg send until fold
 * or error) carries the drawings the kernel names for it. Embedded traits paint
 * in their frames, never in a top-level slot; a portal slot never opens for one.
 *
 * @packageDocumentation
 */
import { useMemo } from 'react';
import type { AwaitingTrait, PatternNode } from '@almadar/core';
import type { CircuitStore } from '../../index';
import type { AwaitedDrawingSource } from '../../providers/AwaitedDrawingContext';
import { stackSlotContents, type SlotContent } from '../useUISlots';
import { unwrapPattern } from './useSlotFlush';
import { convertFnFormLambdasInProps } from '../../lib/fn-form-lambda';
import { isPortalSlot, paintsInTraitFrame } from '../../lib/slot-definitions';

type AwaitedRender = AwaitingTrait['renders'][number];

function contentOf(render: AwaitedRender, id: string): SlotContent | null {
  const { bareTraitRef, patternType, props } = unwrapPattern(render.drawing as PatternNode | string);
  if (patternType === undefined && bareTraitRef === undefined) return null;
  return {
    id,
    pattern: patternType as string,
    props: convertFnFormLambdasInProps(bareTraitRef ?? props ?? {}, patternType),
    priority: 0,
    sourceTrait: render.trait,
    slot: render.slot,
  };
}

export function useAwaitedDrawingSource(
  store: CircuitStore,
  embeddedTraits: ReadonlySet<string> | undefined,
  declaredTraits: readonly string[] | undefined,
): AwaitedDrawingSource {
  return useMemo<AwaitedDrawingSource>(() => {
    const order = new Map((declaredTraits ?? []).map((trait, index) => [trait, index]));
    // Only the traits of the page on screen: a leg begun on another page paints nothing here.
    const awaited = (): AwaitedRender[] =>
      store.awaiting.list().flatMap((awaiting) => awaiting.renders).filter((r) => !isPortalSlot(r.slot) && order.has(r.trait));
    // Its own id, so the real drawing that takes its place mounts fresh.
    const asAwaited = (content: SlotContent | null): SlotContent | null =>
      content === null ? null : { ...content, id: `awaited:${content.id}` };
    return {
      forSlot: (slot) => {
        const bySource = new Map<string, SlotContent>();
        for (const render of awaited()) {
          if (render.slot !== slot || bySource.has(render.trait)) continue;
          if (paintsInTraitFrame(embeddedTraits?.has(render.trait) ?? false, slot)) continue;
          const content = contentOf(render, `slot-content-${slot}-${render.trait}`);
          if (content !== null) bySource.set(render.trait, content);
        }
        return asAwaited(stackSlotContents(Object.fromEntries(bySource), order));
      },
      forTrait: (traitName) => {
        const render = awaited().find((r) => r.trait === traitName && paintsInTraitFrame(true, r.slot));
        return render === undefined ? null : asAwaited(contentOf(render, `slot-content-trait-${traitName}`));
      },
      subscribe: (callback) => store.awaiting.subscribeAll(callback),
      getVersion: () => store.awaiting.getVersion(),
    };
  }, [store, embeddedTraits, declaredTraits]);
}
