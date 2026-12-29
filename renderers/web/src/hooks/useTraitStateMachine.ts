/**
 * useTraitStateMachine — W5b thin React adapter (docs/Almadar_Runtime_Stateless_Stateful_PLAN.md §5.1).
 *
 * The client's copy of "play this event against this orbital" no longer
 * lives here. It is the Rust client-role kernel (`@almadar/kernel`, through
 * `lib/kernel-client.ts`). This hook is a composer over the single-purpose
 * adapters in `hooks/circuit/`:
 *
 * - `useCircuitKernel`  — the store + trait index + client kernel
 * - `useBusIngress`     — bus key → `dispatchAndSettle`
 * - `useSlotFlush`      — kernel outcome client effects → UI slots
 * - `useClientTicks`    — ticks while the client holds state
 * - `useEntityBindingSource` — the render-time binding surface
 *
 * `commitServerEntity`/`applyServerStates` are GONE from the public return:
 * they existed only to patch around the old two-bus-hop echo problem
 * (G-RUNTIME-022/026 fixes) — `postServerLeg`/`applyOrbitalEventResponse`
 * fold the server's response in-process, with no bus round-trip to patch
 * around. `OrbPreview` (their only caller) no longer needs them.
 *
 * @packageDocumentation
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { TransitionTapContext } from './circuit/transitionTap';
import type {
  ClientEffectByTrait,
  EmittedEvent,
  EntityRow,
  EventPayload,
  EventResponse,
  MountSeed,
  OrbitalDefinition,
  SchemaMetadata,
  ServiceParams,
} from '@almadar/core';
import { TraitMountError } from '@almadar/shell-runtime/client/trait-mount-error';
import { unansweredErrors } from '../lib/unanswered';
import { TransportStatusError } from '@almadar/shell-runtime/client/EventTransport';
import type { HopBatch, LazyAnswer, LegAnswer, PageSurface } from '@almadar/core/kernel-wire';
import type { EventTransport } from '../index';
import type { ClientKernelOutcome, TraitState } from '../index';
import { createLogger } from '@almadar/logger';
import { useEventBus } from '../core';
import { useTranslate } from '../core';
import { useKernelEngine } from '../providers/KernelEngineContext';
import type { EntityBindingSource } from '../providers/EntityBindingContext';
import type { AwaitedDrawingSource } from '../providers/AwaitedDrawingContext';
import { ALL_SLOTS } from './useUISlots';
import { registerTraitSource, type TraitDebugInfo } from '../lib/traitRegistry';
import { bindTraitStateGetter, registerTraitSnapshot } from '../lib/verificationRegistry';
import { createCircuitVerificationObserver, recordDispatchVerdict } from '../lib/circuitVerificationObserver';
import { TRAIT_MOUNT_ERROR_TESTID, type TraitStateSnapshot, type PersistenceAdapter, type TransitionRejection } from '@almadar/core';
import type { SessionViewer } from '../lib/identity-cache';
import type { useUISlots } from '../providers/UISlotContext';
import { getTabClientId, useCircuitKernel, type ProgramStamp } from './circuit/useCircuitKernel';
import type { CircuitState } from './circuit/useCircuitKernel';
import { useBusIngress } from './circuit/useBusIngress';
import { perfEnabled, perfStepsEnabled, addPerfSummarySink, watchFrameStalls } from '../runtime/ui/perf';
import { useSlotFlush } from './circuit/useSlotFlush';
import type { HostAskDispatch } from '../lib/host-actions';
import { useClientTicks } from './circuit/useClientTicks';
import type { FeedOutcome, KernelClient, Opened } from '../lib/kernel-client';
import type { ClientMountHooks as MountHooks, ClientMountOutcome as MountOutcome } from '@almadar/shell-runtime';
import { useEntityBindingSource } from './circuit/useEntityBindingSource';
import { useAwaitedDrawingSource } from './circuit/useAwaitedDrawingSource';

/** The slot source a failed lifecycle step's error renders under, cleared on the next mount. */
const MOUNT_ERROR_SOURCE = '$mount';

const stateLog = createLogger('almadar:ui:state-transitions');

export interface TraitStateMachineResult {
  /** Current state for each trait. */
  traitStates: Map<string, TraitState>;
  getTraitState: (traitName: string) => TraitState | undefined;
  /** Live per-trait binding surface for `EntityBindingContext`. */
  entityBindingSource: EntityBindingSource;
  /** The drawings of traits awaiting the server, for `AwaitedDrawingContext`. */
  awaitedDrawingSource: AwaitedDrawingSource;
  /** The kernel's answer for the page: pending until it answers, failed when it cannot. Nothing mounts before it is ready. */
  circuit: CircuitState;
  /** The theme key the server bound to this session with `theme/set`; `undefined` when none is and the declared themes apply. */
  sessionTheme: string | undefined;
  /** The locale bound to this session with `locale/set`; `undefined` while the address's locale applies. */
  sessionLocale: string | undefined;
  /** The signed-in viewer the kernel mirrors, `@user` for every expression the page evaluates in the browser. */
  sessionViewer: SessionViewer | undefined;
  /** The app's route pages; undefined until the kernel is open. */
  pages: readonly PageSurface[] | undefined;
  /** Counts the mounts whose traits started over: a navigation the kernel answers with no seeds continues the same one. */
  pageMount: number;
  /** The kernel opened a page whose mount has not settled. */
  pageOpening: boolean;
}

export interface UseTraitStateMachineOptions {
  /** The page the kernel answers the circuit of; absent: the initial page (or the page of `routePath`). */
  page?: string;
  /** Called with the route once its traits have mounted: their lifecycle seeds ran and painted, or failed and say so. */
  onMountSettled?: (route: string) => void;
  onEventProcessed?: (eventKey: string, payload?: EventPayload) => void;
  navigate?: (path: string, params?: Record<string, string>, crumb?: string, replace?: boolean) => void;
  navigateBack?: () => void;
  initPayload?: EventPayload;
  /** The route the page is opened at; the kernel's mounts for it are what the hook runs (EXEC-ENDPOINT-3). */
  routePath?: string;
  /** The program's orbitals: the kernel is built from them. */
  orbitals: readonly OrbitalDefinition[];
  /** The program's declared name: the device store is keyed by it. */
  programName?: string;
  /** The navigation that opened this page (EXEC-ENDPOINT-3): its mount is what the page paints; the hook enters nothing itself. */
  opened?: Opened;
  /** Hears the kernel client of each page, through which its host posts navigation to the program's one port. */
  onClient?: (client: KernelClient) => void;
  /** Reads a lazy page's program files as text when the kernel asks for them (EXEC-LOAD-2). */
  readLazy?: (files: readonly string[]) => Promise<LazyAnswer[]>;
  /** The program's `_metadata` (a compiled client program's operator sites and dispatch facts), handed to the kernel. */
  metadata?: SchemaMetadata;
  /** The program's type-contract stamp, carried into the browser kernel's registration. */
  stamp?: ProgramStamp;
  /** Caller-owned transport (server bridge). Omitted + `persistence` set =
   *  offline preview (plan G7); omitted + no `persistence` = fully local,
   *  nothing ever posts. */
  transport?: EventTransport;
  /** The host's register reply (`EventTransportRegisterResult.answer`). */
  registered?: LegAnswer;
  /** Registers with the host again (see `useCircuitKernel`). */
  register?: () => Promise<LegAnswer>;
  /** Hold every post until the host's register reply is known. */
  awaitTopology?: boolean;
  persistence?: PersistenceAdapter;
  /** The browser store for `[persistent: x, browser]` entities (see `useCircuitKernel`). */
  browserStore?: PersistenceAdapter;
  callService?: (service: string, action: string, params?: ServiceParams) => Promise<EventPayload>;
  debug?: boolean;
  logContext?: { behavior?: string; orbitalName?: string };
  /** Hears each batch of hops the kernel traced. */
  onTraced?: (batch: HopBatch) => void;
}

export function useTraitStateMachine(
  uiSlots: ReturnType<typeof useUISlots>,
  options: UseTraitStateMachineOptions,
): TraitStateMachineResult {
  const eventBus = useEventBus();
  const { t } = useTranslate();

  const tap = useContext(TransitionTapContext);
  const tapRef = useRef(tap);
  tapRef.current = tap;
  const observer = useMemo(() => {
    const verification = createCircuitVerificationObserver();
    return {
      onTransition(trace: Parameters<typeof verification.onTransition>[0]): void {
        verification.onTransition(trace);
        tapRef.current?.(trace);
      },
    };
  }, []);
  const tracedRef = useRef(options.onTraced);
  tracedRef.current = options.onTraced;
  const onTraced = useCallback((batch: HopBatch) => tracedRef.current?.(batch), []);

  const engine = useKernelEngine();
  const { kernel, store, traitIndex, busRoute, transport, engine: kernelClient, engineSettled, circuit, pages } = useCircuitKernel({
    orbitals: options.orbitals,
    ...(options.programName !== undefined ? { programName: options.programName } : {}),
    ...(options.page !== undefined ? { page: options.page } : {}),
    ...(options.routePath !== undefined ? { route: options.routePath } : {}),
    ...(options.metadata !== undefined ? { metadata: options.metadata } : {}),
    ...(options.stamp !== undefined ? { stamp: options.stamp } : {}),
    engine,
    ...(options.transport !== undefined ? { transport: options.transport } : {}),
    ...(options.registered !== undefined ? { registered: options.registered } : {}),
    ...(options.register !== undefined ? { register: options.register } : {}),
    ...(options.awaitTopology !== undefined ? { awaitTopology: options.awaitTopology } : {}),
    ...(options.persistence !== undefined ? { persistence: options.persistence } : {}),
    ...(options.browserStore !== undefined ? { browserStore: options.browserStore } : {}),
    ...(options.callService !== undefined ? { callService: options.callService } : {}),
    ...(options.debug !== undefined ? { debug: options.debug } : {}),
    ...(options.logContext !== undefined ? { logContext: options.logContext } : {}),
    ...(options.readLazy !== undefined ? { readLazy: options.readLazy } : {}),
    observer,
    onTraced,
  });
  const onClient = options.onClient;
  useEffect(() => {
    if (engineSettled) onClient?.(kernelClient);
  }, [onClient, kernelClient, engineSettled]);

  const hostAskDispatchRef = useRef<HostAskDispatch | undefined>(undefined);
  // Every trait some sibling embeds through `@trait.X` paints in its frame, never in a top-level slot: the kernel's list.
  const embeddedTraits = useMemo<ReadonlySet<string>>(() => new Set(circuit.status === 'ready' ? circuit.page.embeddedBy : []), [circuit]);
  const slotFlush = useSlotFlush(
    uiSlots,
    embeddedTraits,
    (trait, event, payload, entityId) => hostAskDispatchRef.current?.(trait, event, payload, entityId) ?? Promise.resolve(),
    (traits, onItem, options) => kernelClient.traceStream(traits, onItem, options),
    (op, succeeded) => kernelClient.hostAsked(op, succeeded),
    () => kernelClient.hostAsker(),
  );


  const sessionLocale = useSyncExternalStore(store.subscribe, () => kernelClient.sessionLocale(), () => undefined);
  const entityBindingSource = useEntityBindingSource(store, traitIndex, kernelClient);
  const awaitedDrawingSource = useAwaitedDrawingSource(store, embeddedTraits, circuit.status === 'ready' ? circuit.page.traits : undefined);

  // Register/unregister the per-trait debug registry + verification
  // snapshot getters on every bindings change (page nav) — unchanged in
  // intent from the pre-adapter hook, now reading `store.states` instead
  // of a hook-local manager ref.
  useEffect(() => {
    // Each trait is read when the debugger asks: its guards come from the kernel then (the program surface carries none).
    const traitUnregs = Array.from(traitIndex.byName, ([traitName, surface]) => registerTraitSource(traitName, (): TraitDebugInfo => {
      const guarded = kernelClient.traitSurface(traitName)?.transitions ?? surface.transitions;
      return {
        id: traitName,
        name: traitName,
        currentState: store.states.getState(traitName)?.currentState ?? surface.initial ?? 'unknown',
        states: [...surface.states],
        transitions: guarded.map((t) => ({ from: t.from, to: t.to, event: t.event, ...(t.guard !== undefined ? { guard: JSON.stringify(t.guard) } : {}) })),
        guards: guarded.flatMap((t) => (t.guard !== undefined ? [{ name: JSON.stringify(t.guard) }] : [])),
        transitionCount: 0,
      };
    }));
    bindTraitStateGetter((traitName) => store.states.getState(traitName)?.currentState);
    // The trait's live frame under its entity's name — what a verifier reads to
    // see the entity the trait holds (riya: the body's seeded skateCurve).
    const snapshotData = (traitName: string): Record<string, EntityRow[]> => {
      const entry = traitIndex.byName.get(traitName);
      const frame = entry !== undefined ? store.frames.get(entry.frameKey) : undefined;
      const entityName = entry?.entity;
      return frame !== undefined && entityName !== undefined ? { [entityName]: [{ ...frame }] } : {};
    };
    const snapshotUnregs = Array.from(traitIndex.byName, ([traitName, surface]) => registerTraitSnapshot(traitName, (): TraitStateSnapshot => {
      const currentState = store.states.getState(traitName)?.currentState ?? surface.initial ?? 'unknown';
      return {
        traitName,
        currentState,
        states: [...surface.states],
        events: [...surface.events],
        data: snapshotData(traitName),
        cascadeReceived: [],
      };
    }));
    return () => {
      for (const unreg of traitUnregs) unreg();
      for (const unreg of snapshotUnregs) unreg();
    };
  }, [store, traitIndex, kernelClient]);

  // The kernel's response already carries a composing transition's callsite-capture repaints (EXEC-RENDER-8).
  const afterSettle = useCallback(async (eventKey: string, payload: EventPayload | undefined): Promise<void> => {
    options.onEventProcessed?.(eventKey, payload);
  }, [options.onEventProcessed]);

  // Paint a kernel outcome's settled effects and republish its emits — every dispatch lane ends here.
  const settleOutcome = useCallback(async (
    traitName: string,
    eventKey: string,
    payload: EventPayload | undefined,
    outcome: ClientKernelOutcome,
  ): Promise<void> => {
    recordDispatchVerdict(traitIndex.byName.get(traitName)?.orbital ?? traitName, eventKey, { response: outcome.response });
    const settledEffects = outcome.localPainted && outcome.serverEffects !== undefined ? outcome.serverEffects : outcome.response;
    // Answers painted as they landed (`onServer`) are not painted again.
    if (outcome.serverPainted !== true) {
      slotFlush.applyClientEffects(
        settledEffects.clientEffectsByTrait,
        options.navigate,
        options.navigateBack,
      );
    }
    // A tick lane posts without blocking the drain; what its fold adds (a
    // refetch's render) paints when the post lands.
    void outcome.tickSettled?.then((later) => {
      if (later === undefined) return;
      slotFlush.applyClientEffects(later.clientEffectsByTrait, options.navigate, options.navigateBack);
    });
    // The kernel already delivered these to its own listeners; republish for
    // bus subscribers outside it (providers, components, other hook instances).
    for (const emitted of outcome.response.emittedEvents) {
      eventBus.emit(`UI:${emitted.event}`, emitted.payload, { ...(emitted.source ?? {}), dispatched: true });
    }
    stateLog.debug('dispatch:settled', { traitName, eventKey, mode: outcome.mode, transitioned: outcome.response.transitioned });
    await afterSettle(eventKey, payload);
  }, [slotFlush, traitIndex, eventBus, options.navigate, options.navigateBack, afterSettle]);

  const dispatchAndSettle = useCallback(async (traitName: string, eventKey: string, payload: EventPayload | undefined, entityId?: string): Promise<void> => {
    const orbitalName = traitIndex.byName.get(traitName)?.orbital ?? traitName;
    let outcome: Awaited<ReturnType<typeof kernel.dispatch>>;
    // Paint local first: the transition's own render-ui (its loading
    // skeleton) paints the moment the local arm runs, not after the server
    // round trip. A failed leg keeps it: the browser's state is not rolled back (P-071).
    try {
      outcome = await kernel.dispatch({
        event: eventKey,
        ...(payload !== undefined ? { payload } : {}),
        targetTrait: traitName,
        ...(entityId !== undefined ? { entityId } : {}),
      }, {
        onLocal: (local) => {
          slotFlush.applyClientEffects(
            local.clientEffectsByTrait,
            options.navigate,
            options.navigateBack,
          );
        },
        onServer: (effects) => {
          slotFlush.applyClientEffects(effects, options.navigate, options.navigateBack);
        },
      });
    } catch (err: unknown) {
      recordDispatchVerdict(orbitalName, eventKey, { error: err instanceof Error ? err : String(err) });
      throw err;
    }
    await settleOutcome(traitName, eventKey, payload, outcome);
  }, [kernel, slotFlush, traitIndex, store, options.navigate, options.navigateBack, settleOutcome]);

  hostAskDispatchRef.current = dispatchAndSettle;

  // An emit raised outside every trait (a bare `UI:<EVENT>` key): the kernel delivers it to its listeners.
  const deliverAndSettle = useCallback(async (emitted: EmittedEvent): Promise<void> => {
    const echoes: string[] = [];
    await kernelClient.emit(emitted, (response) => {
      slotFlush.applyClientEffects(response.clientEffectsByTrait, options.navigate, options.navigateBack);
      for (const echoed of response.emittedEvents) {
        echoes.push(echoed.event);
        eventBus.emit(`UI:${echoed.event}`, echoed.payload, { ...(echoed.source ?? {}), dispatched: true });
      }
    });
    stateLog.debug('emit:settled', { event: emitted.event, emitted: echoes });
    await afterSettle(emitted.event, emitted.payload);
  }, [kernelClient, slotFlush, eventBus, options.navigate, options.navigateBack, afterSettle]);

  // One kernel frame's outcomes: the head is the frame's merged response, each following one a tick's
  // listener cascade (its server legs settle on their own and paint when they land).
  const settleFrame = useCallback((outcomes: ClientKernelOutcome[]): void => {
    for (const outcome of outcomes) {
      slotFlush.applyClientEffects(outcome.response.clientEffectsByTrait, options.navigate, options.navigateBack);
      for (const emitted of outcome.response.emittedEvents) {
        eventBus.emit(`UI:${emitted.event}`, emitted.payload, { ...(emitted.source ?? {}), dispatched: true });
      }
      void outcome.tickSettled?.then((later) => {
        if (later === undefined) return;
        slotFlush.applyClientEffects(later.clientEffectsByTrait, options.navigate, options.navigateBack);
      });
    }
  }, [slotFlush, eventBus, options.navigate, options.navigateBack]);

  useClientTicks({
    kernelClient,
    onKernelFrame: settleFrame,
  });

  // The live stream is the session's lifetime (EXEC-DIST-9): the kernel opens it, folds each frame and decides who hears
  // it; this view paints each fold's effects as they land (two frames may end in another order than they drew) and
  // republishes a frame's emits for bus subscribers outside the kernel once it ended.
  const settleFeed = useCallback((outcome: FeedOutcome): void => {
    const item = outcome.item;
    if (item?.kind === 'dispatch') {
      recordDispatchVerdict(item.orbital, item.event, outcome.error !== undefined ? { error: outcome.error } : { response: outcome.response });
    }
    if (outcome.error !== undefined) return;
    for (const emitted of outcome.response.emittedEvents) {
      eventBus.emit(`UI:${emitted.event}`, emitted.payload, { ...(emitted.source ?? {}), dispatched: true });
    }
    if (item !== undefined) void afterSettle(item.event, item.kind === 'dispatch' ? item.payload : undefined);
  }, [eventBus, afterSettle]);
  const paintFeed = useCallback((effects: ClientEffectByTrait[]): void => {
    slotFlush.applyClientEffects(effects, options.navigate, options.navigateBack);
  }, [slotFlush, options.navigate, options.navigateBack]);
  const settleFeedRef = useRef(settleFeed);
  settleFeedRef.current = settleFeed;
  const paintFeedRef = useRef(paintFeed);
  paintFeedRef.current = paintFeed;
  useEffect(() => kernelClient.feed((outcome) => settleFeedRef.current(outcome), (effects) => paintFeedRef.current(effects)), [kernelClient]);

  // Mount in one round trip: every entering trait's lifecycle arm runs and
  // paints at once, then one mount leg is posted and folded.
  // Resolves with the first seed whose lifecycle arm failed (a contained `effect-failed`), so the
  // mount site can name it on the card the same way as a thrown mount error.
  const onMountSettledRef = useRef(options.onMountSettled);
  onMountSettledRef.current = options.onMountSettled;
  const [pageMount, setPageMount] = useState(0);
  const mountAndSettle = useCallback(async (opened: Opened, seeds: readonly MountSeed[], payload: EventPayload): Promise<TransitionRejection | undefined> => {
    let outcome: MountOutcome;
    let counted = false;
    try {
      outcome = await kernelClient.mountOpened(opened, {
        onLocal: (_trait, local) => {
          if (!counted) {
            counted = true;
            setPageMount((n) => n + 1);
          }
          slotFlush.applyClientEffects(local.clientEffectsByTrait, options.navigate, options.navigateBack);
        },
        onServer: (effects) => {
          slotFlush.applyClientEffects(effects, options.navigate, options.navigateBack);
        },
      } satisfies MountHooks);
    } catch (err: unknown) {
      for (const seed of seeds) {
        recordDispatchVerdict(traitIndex.byName.get(seed.trait)?.orbital ?? seed.trait, seed.event, { error: err instanceof Error ? err : String(err) });
      }
      throw err;
    }
    const emitted = [...outcome.seeds.flatMap((seed) => seed.local.emittedEvents), ...outcome.emittedEvents];
    for (const e of emitted) {
      eventBus.emit(`UI:${e.event}`, e.payload, { ...(e.source ?? {}), dispatched: true });
    }
    for (const seed of outcome.seeds) {
      recordDispatchVerdict(traitIndex.byName.get(seed.trait)?.orbital ?? seed.trait, seed.event, {
        response: {
          ...seed.local,
          success: outcome.success,
          ...(outcome.error !== undefined ? { error: outcome.error } : {}),
          rejections: [...(seed.local.rejections ?? []), ...outcome.rejections.filter((r) => r.trait === seed.trait)],
        },
      });
      stateLog.debug('mount:settled', { traitName: seed.trait, eventKey: seed.event, mode: seed.mode, transitioned: seed.local.transitioned });
      await afterSettle(seed.event, payload);
    }
    return [...outcome.seeds.flatMap((seed) => seed.local.rejections ?? []), ...outcome.rejections].find((r) => r.code === 'effect-failed');
  }, [kernelClient, slotFlush, traitIndex, store, eventBus, options.navigate, options.navigateBack, afterSettle]);

  // The ingress's fourth argument is its tick, never a row.
  const settleFromBus = useCallback(
    (traitName: string, eventKey: string, payload: EventPayload | undefined): Promise<void> => dispatchAndSettle(traitName, eventKey, payload),
    [dispatchAndSettle],
  );

  useBusIngress(traitIndex.byName, busRoute, settleFromBus, deliverAndSettle, eventBus);

  // In the page's measuring mode (`?perf=1`) each host timing window is raised as PERF_HOST; who hears it is declared.
  useEffect(() => {
    if (!perfEnabled()) return;
    const releaseStalls = watchFrameStalls();
    const removeSink = addPerfSummarySink((summary) => {
      const payload = {
        windowMs: summary.windowMs,
        rows: summary.rows.map((row) => ({ name: row.name, count: row.count, totalMs: row.totalMs, p50Ms: row.p50Ms, p95Ms: row.p95Ms, maxMs: row.maxMs })),
        steps: perfStepsEnabled(),
      };
      eventBus.emit('UI:PERF_HOST', payload);
    });
    return () => {
      removeSink();
      releaseStalls();
    };
  }, [eventBus]);

  const getTraitState = useCallback((traitName: string) => store.states.getState(traitName), [store]);

  // A page's traits are entered once per mount: the kernel answers the seeds of the traits not entered yet and the traits
  // that left, whose last paint is cleared from every slot before the entering traits paint (a dropped trait emits no
  // empty render of its own, so its content would stack with the new page's writes into the same slot).
  // A mount still settling when the host unmounts must not render into the torn-down tree.
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => { aliveRef.current = false; };
  }, []);
  const pageTraits = circuit.status === 'ready' ? circuit.page.traits : undefined;
  useEffect(() => {
    if (pageTraits !== undefined) uiSlots.setDeclaredTraitOrder(pageTraits);
  }, [pageTraits, uiSlots]);
  const kernelClientRef = useRef(kernelClient);
  kernelClientRef.current = kernelClient;
  useEffect(() => () => {
    void kernelClientRef.current.leave().catch((err: Error) => stateLog.warn('unmount:failed', { error: err.message }));
  }, []);
  // The page paints the mount of the navigation that opened it, once: the kernel decided what enters and what left.
  const opened = options.opened;
  const [mountedFor, setMountedFor] = useState<Opened | undefined>(undefined);
  const pageOpening = opened !== undefined && mountedFor !== opened;
  const paintedOpened = useRef<Opened | undefined>(undefined);
  useEffect(() => {
    // No page will paint a failed circuit's navigation: frames stop waiting behind it.
    if (circuit.status === 'failed' && opened !== undefined && paintedOpened.current !== opened) {
      paintedOpened.current = opened;
      opened.release();
      return;
    }
    if (circuit.status !== 'ready' || opened === undefined || paintedOpened.current === opened) {
      stateLog.debug('mount:skip', { circuit: circuit.status, opened: opened !== undefined, same: paintedOpened.current === opened });
      return;
    }
    paintedOpened.current = opened;
    stateLog.debug('mount:start', { route: circuit.page.route ?? null, seeds: circuit.page.mounts.length });
    const route = circuit.page.route;
    const seeds = circuit.page.mounts;
    // A page the kernel holds as `pending` mounts nothing yet: it is still opening.
    let held = false;
    const settled = (): void => {
      if (!aliveRef.current) return;
      // A navigation left behind may settle after the newer one did.
      if (!held && paintedOpened.current === opened) setMountedFor(opened);
      onMountSettledRef.current?.(route ?? '');
    };
    void opened.page.then((page) => {
      held = page?.access.verdict === 'pending';
      for (const traitName of page?.left ?? []) {
        for (const slot of ALL_SLOTS) uiSlots.clearBySource(slot, traitName);
      }
      uiSlots.clearBySource('main', MOUNT_ERROR_SOURCE);
      return mountAndSettle(opened, seeds, { ...(options.initPayload ?? {}) });
    }).then((failure) => {
      settled();
      if (failure === undefined || !aliveRef.current) return;
      const failed = failure.trait ?? seeds.map((e) => e.trait).join(', ');
      const message = failure.error ?? failure.code;
      stateLog.warn('mount:effect-failed', { failed, event: failure.event, error: message });
      uiSlots.render({
        target: 'main',
        pattern: 'error-state',
        props: { title: t('error.traitMountFailed', { trait: failed }), message, 'data-testid': TRAIT_MOUNT_ERROR_TESTID },
        sourceTrait: MOUNT_ERROR_SOURCE,
      });
    }, (err) => {
      const traits = seeds.map((e) => e.trait);
      const message = err instanceof Error ? err.message : String(err);
      const failed = err instanceof TraitMountError ? err.trait : traits.join(', ');
      const cause = err instanceof TraitMountError ? err.original : err;
      stateLog.warn('mount:failed', { traits, failed, error: message, stack: cause instanceof Error ? cause.stack : undefined });
      settled();
      if (!aliveRef.current) return;
      if (cause instanceof Error && unansweredErrors.has(cause)) {
        for (const trait of traits) {
          for (const slot of ALL_SLOTS) uiSlots.clearBySource(slot, trait);
        }
        return;
      }
      const refused = cause instanceof TransportStatusError ? cause : undefined;
      uiSlots.render({
        target: 'main',
        pattern: 'error-state',
        props: {
          title: refused !== undefined ? t('error.serverRefused') : t('error.traitMountFailed', { trait: failed }),
          message: refused?.refusal?.error ?? message,
          'data-testid': TRAIT_MOUNT_ERROR_TESTID,
        },
        sourceTrait: MOUNT_ERROR_SOURCE,
      });
    });
  }, [circuit, opened, mountAndSettle, uiSlots, t]);

  // Re-render on every committed circuit change (mirrors the old hook's own
  // `setTraitStates(manager.getAllStates())` after each dispatch) — the
  // store's `notify()` is the ONE place `dispatchWithServerLeg`/
  // `applyOrbitalEventResponse` signal "state changed" (plan §4.2 P2).
  useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
  const traitStates = useMemo(() => store.states.getAllStates(), [store, store.getVersion()]);
  const sessionTheme = useSyncExternalStore(store.subscribe, () => kernelClient.sessionTheme(), () => undefined);
  const sessionViewer = useSyncExternalStore(store.subscribe, () => kernelClient.sessionViewer(), () => undefined);

  return { traitStates, getTraitState, entityBindingSource, awaitedDrawingSource, circuit, sessionTheme, sessionLocale, sessionViewer, pages, pageMount, pageOpening };
}
