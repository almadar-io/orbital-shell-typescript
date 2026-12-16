/**
 * useSlotFlush — W5b (docs/Almadar_Runtime_Stateless_Stateful_PLAN.md §5.1).
 *
 * Kernel-outcome client effects → UI slots, including a bare `@trait.X`
 * string payload (G-RUNTIME-025) and `navigate`/`navigate-back`. Replaces
 * the old hook's inline `flushSlot` AND `OrbPreview`'s two copy-pasted
 * effect-tuple walkers (`applyServerEffects`'s local-path duplicate) — one
 * owner for "how does a `ClientEffectTuple` become a slot write."
 *
 * Two entry points:
 * - `flushSlot` — a GROUPED per-(trait, slot) pattern list, for a caller
 *   that already has one (`useClientTicks`, `useCallsiteCapture`, and the
 *   composer's own per-dispatch flush of `ClientKernelOutcome.response`).
 * - `applyClientEffects` — the per-trait `clientEffectsByTrait` list
 *   `EventResponse` itself carries; used directly for every kernel
 *   dispatch outcome.
 *
 * @packageDocumentation
 */
import { useRowSetResolverHandle } from '../../providers/RowSetResolverContext';
import { notifyRowsChanged } from '../../lib/rows-changed';
import { answerHostAsk, type HostAskDispatch, type HostAskReport, type HostTraceSource } from '../../lib/host-actions';
import { useCallback, useMemo, useRef } from 'react';
import type { ClientEffectByTrait, EventPayload, PatternNode } from '@almadar/core';
import { paintsInTraitFrame } from '../../lib/slot-definitions';
import { createLogger } from '@almadar/logger';
import { perfStart, perfEnd } from '../../runtime/ui/perf';
import { convertFnFormLambdasInProps } from '../../lib/fn-form-lambda';
import type { SlotPatternEntry, SlotSource } from '../../types/slot-types';
import type { useUISlots, SlotProps } from '../../providers/UISlotContext';

const flushLog = createLogger('almadar:ui:circuit:slot-flush');

export interface FlushSlotSource {
  event?: string;
  state?: string;
  entity?: string;
}

export interface SlotFlushHandle {
  flushSlot: (traitName: string, slot: string, patterns: SlotPatternEntry[], source?: FlushSlotSource) => void;
  applyClientEffects: (
    clientEffectsByTrait: ReadonlyArray<ClientEffectByTrait> | undefined,
    onNavigate?: (path: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => void,
    onNavigateBack?: () => void,
    activeTraits?: ReadonlySet<string>,
  ) => void;
}

export function unwrapPattern(record: PatternNode | string | null): { bareTraitRef?: string; props?: SlotProps; patternType?: string } {
  if (typeof record === 'string') return { bareTraitRef: record };
  if (record === null) return {};
  const { type, children, ...inlineProps } = record as PatternNode;
  const props = { ...(inlineProps as SlotProps), ...(children !== undefined ? { children } : {}) };
  return { patternType: type as string | undefined, props };
}

export function useSlotFlush(
  uiSlots: ReturnType<typeof useUISlots>,
  embeddedTraits: ReadonlySet<string> | undefined,
  returnHostAsk?: HostAskDispatch,
  traceSource?: HostTraceSource,
  report?: HostAskReport,
): SlotFlushHandle {
  const reportRef = useRef(report);
  reportRef.current = report;
  const returnHostAskRef = useRef(returnHostAsk);
  returnHostAskRef.current = returnHostAsk;
  const traceSourceRef = useRef(traceSource);
  traceSourceRef.current = traceSource;
  const uiSlotsRef = useRef(uiSlots);
  uiSlotsRef.current = uiSlots;
  const rowSets = useRowSetResolverHandle();
  const rowSetsRef = useRef(rowSets);
  rowSetsRef.current = rowSets;
  const embeddedTraitsRef = useRef(embeddedTraits);
  embeddedTraitsRef.current = embeddedTraits;

  const flushSlot = useCallback((
    traitName: string,
    slot: string,
    patterns: SlotPatternEntry[],
    source?: FlushSlotSource,
  ): void => {
    const slots = uiSlotsRef.current;
    const embedded = embeddedTraitsRef.current;
    if (patterns.length === 0) {
      flushLog.debug('clear', { traitName, slot });
      slots.clearBySource(slot as Parameters<typeof slots.clearBySource>[0], traitName);
      return;
    }
    const last = patterns[patterns.length - 1];
    const { bareTraitRef, patternType, props: unwrapped } = unwrapPattern(last.pattern as PatternNode | string | null);
    const rawProps: SlotProps | string = bareTraitRef !== undefined
      ? bareTraitRef
      : { ...(unwrapped ?? {}), ...(last.props as SlotProps) };
    const props = convertFnFormLambdasInProps(rawProps, typeof patternType === "string" ? patternType : undefined);
    const isEmbedded = paintsInTraitFrame(embedded?.has(traitName) ?? false, slot);
    if (isEmbedded) {
      const content = {
        pattern: patternType as string,
        props,
        slot,
        priority: 0,
        transitionEvent: source?.event,
        fromState: source?.state,
        entity: source?.entity,
      };
      slots.updateTraitContent(traitName, content);
      if (source?.event !== undefined) slots.notePaint(traitName);
      return;
    }
    const config = {
      target: slot as Parameters<typeof slots.render>[0]['target'],
      pattern: patternType as string,
      props,
      sourceTrait: traitName,
      transitionEvent: source?.event,
      fromState: source?.state,
      entity: source?.entity,
    };
    slots.render(config);
    if (source?.event !== undefined) slots.notePaint(traitName);
  }, []);

  const applyClientEffects = useCallback((
    clientEffectsByTrait: ReadonlyArray<ClientEffectByTrait> | undefined,
    onNavigate?: (path: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => void,
    onNavigateBack?: () => void,
    /**
     * Traits mounted on THIS page (`useCircuitKernel`'s page circuit,
     * the kernel's answer). `applyOrbitalEventResponse`'s fold returns
     * `clientEffectsByTrait` verbatim off the server's
     * response with no page filter of its own (a REAL multi-page stateful
     * server initializes every trait it holds, not just this page's) — this
     * is the client-side half of that scoping (Gap #11's "orbital-granular
     * over-execution": drop an off-page trait's render effect for parity
     * with the local path, which never mounted it). A tagged effect with no
     * `activeTraits` given (or no `traitName`) is never filtered.
     */
    activeTraits?: ReadonlySet<string>,
  ): void => {
    const slots = uiSlotsRef.current;
    const embedded = embeddedTraitsRef.current;
    const applyStart = perfStart('react.applyEffects');
    for (const { effect, traitName, event, fromState, repaint } of clientEffectsByTrait ?? []) {
      if (traitName !== undefined && activeTraits !== undefined && !activeTraits.has(traitName)) {
        flushLog.debug('apply:off-page', { trait: traitName, kind: effect[0] });
        continue;
      }
      const kind = effect[0];
      if (kind === 'render-ui') {
        const [, slot, pattern] = effect;
        const sourceTrait = traitName ?? 'kernel';
        const { bareTraitRef, patternType, props: unwrapped } = unwrapPattern(pattern as PatternNode | null);
        const isEmbedded = paintsInTraitFrame(embedded?.has(sourceTrait) ?? false, slot);
        flushLog.debug('apply:render', { trait: sourceTrait, slot, pattern: patternType ?? bareTraitRef ?? null, embedded: isEmbedded, event, fromState });
        const propsValue: SlotProps | string = bareTraitRef !== undefined
          ? bareTraitRef
          : { ...(unwrapped ?? {}) };
        const convertStart = perfStart('react.convertProps');
        const props = convertFnFormLambdasInProps(propsValue, typeof patternType === "string" ? patternType : undefined);
        perfEnd('react.convertProps', convertStart);
        if (pattern === null) {
          slots.clearBySource(slot as Parameters<typeof slots.clearBySource>[0], sourceTrait);
        } else if (isEmbedded) {
          const content = { pattern: patternType as string, props, slot, priority: 0, transitionEvent: event, fromState };
          slots.updateTraitContent(sourceTrait, content);
        } else {
          const config = { target: slot as Parameters<typeof slots.render>[0]['target'], pattern: patternType as string, props, sourceTrait, transitionEvent: event, fromState };
          slots.render(config);
        }
        if (pattern !== null && event !== undefined) slots.notePaint(sourceTrait);
        if (repaint === 'rows-changed') notifyRowsChanged(rowSetsRef.current, props);
      } else if (kind === 'navigate') {
        const [, route, params, options] = effect;
        // an `external` navigate leaves the app: the kernel admits only http, https and mailto addresses here
        if (options?.external === true) window.open(route, '_blank', 'noopener,noreferrer');
        else onNavigate?.(route, params ?? undefined, options?.crumb, options?.replace);
      } else if (kind === 'navigate-back') {
        onNavigateBack?.();
      } else if (kind === 'host-ask') {
        const [, op, args, completion] = effect;
        void answerHostAsk(op, args, completion, returnHostAskRef.current, traceSourceRef.current, reportRef.current).catch((error: Error) => flushLog.error('host-ask return failed', { op, error: error.message }));
      }
    }
    perfEnd('react.applyEffects', applyStart, { effects: clientEffectsByTrait?.length ?? 0 });
  }, []);

  // The handle object must be identity-stable: `useTraitStateMachine`'s
  // dispatchAndSettle deps on it, and the mount-lifecycle INIT effect deps on
  // dispatchAndSettle — a fresh object per render refires INIT forever
  // (INIT → fetch → notify → re-render → refire storm, verified live
  // 2026-09-23 via init:lifecycle-storm instrumentation).
  return useMemo(() => ({ flushSlot, applyClientEffects }), [flushSlot, applyClientEffects]);
}

export type { SlotSource, EventPayload };
