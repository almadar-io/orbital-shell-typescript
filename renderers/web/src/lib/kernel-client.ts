/**
 * The kernel-backed client role: a `ClientKernel` (the surface `useCircuitKernel` hands every hook)
 * whose decisions are the Rust client-role kernel's, run as WebAssembly. A dispatch, a fold, a rollback
 * and a tick frame are `Kernel` calls; this module only moves their results: server legs go out over the
 * provider's transport and come back through `applyServerResponse`, and each response is mirrored into the
 * `CircuitStore` so the hooks that read it (`useEntityBindingSource`, the awaiting registry, the trait
 * machine's `canHandleEvent`) see the kernel's states and rows.
 *
 * @packageDocumentation
 */
import { isJsonObject, type EmittedEvent, type EventPayload, type JsonObject, type JsonValue, type MountSeed, type EventRequest, type EventResponse, type TraitConfig, type TransitionRejection } from '@almadar/core';
import {
  createLocalFold,
  paintResponse,
  traceResponse,
  type CircuitStore,
  type ClientDispatchHooks,
  type ClientEmitOutcome,
  type ClientKernel,
  type ClientKernelOutcome,
  type EventTransport,
  type FramePostPort,
  type TransitionObserver,
} from '@almadar/shell-runtime';
import {
  createTickDriver,
  runTickFrame,
  type TickDriver,
  type TickFramePorts,
  type VisibilityPort,
} from '../kernel/tick-driver';
import type { CircuitSurface } from './circuit-surface';
import { TraitMountError } from '@almadar/shell-runtime/client/trait-mount-error';
import { SessionEndedError } from '@almadar/shell-runtime/client/EventTransport';
import { createLogger } from '@almadar/logger';
import type { FrameScheduler } from './kernel-frames';
import { getTraitPresence, presenceGroup } from '../core';
import type { AppliedWire, AwaitingTrait, ClientEffectByTrait, DispatchMode, DispatchWire, Entered, FoldedNextWire, FoldProgressWire, FrameDelta, FramesResync, Left, MountWire, PageCircuit, TraitSnapshot, TraitSurface } from '@almadar/core/kernel-wire';
import type { KernelInstance } from './kernel-wire';
import type { KernelGpuHost } from '@almadar/shell-runtime/kernel/wire';
import { decodeHeldCompletion } from '@almadar/shell-runtime/kernel/decode';
import { blobs, handedJson } from '@almadar/shell-runtime/kernel/blobs';
import { HeldValues } from '@almadar/shell-runtime/kernel/held-values';
import { createKvWebPort } from '@almadar/shell-browser/kv';
import { identityKeeper, seedCachedIdentity } from './identity-cache';
import { kvHostAction, registerHostKv } from './host-actions';

const log = createLogger('almadar:ui:kernel-client');

type MountOutcome = Awaited<ReturnType<ClientKernel['dispatchMount']>>;
type MountHooks = Parameters<ClientKernel['dispatchMount']>[1];
type MountBase = Parameters<ClientKernel['dispatchMount']>[2];
type ServerEffects = NonNullable<ClientKernelOutcome['serverEffects']>;

export interface KernelClient extends ClientKernel {
  /** One host frame of the kernel's tick clock; each tick's cascade is an outcome. Never waits on the dispatch queue. */
  frame(nowMs: number): Promise<ClientKernelOutcome[]>;
  framePause(): void;
  frameResume(): void;
  /**
   * Drive the tick clock: one host frame per scheduled frame (`requestAnimationFrame` unless the host gives its own
   * clock), paused while the document is hidden. The kernel decides which ticks are due; `onFrame` paints the outcomes.
   * Returns the stop.
   */
  startFrames(onFrame: (outcomes: ClientKernelOutcome[]) => void, schedule?: FrameScheduler): () => void;
  /**
   * The page `mountKey` holds `traits`, opened at `routePath` when it has one. The kernel answers the seeds to mount (the
   * traits not entered yet, a child awaiting its composer left out) and the traits that left; the legs that release those
   * on their host are posted here. Another key is a new mount: the tick clock runs the ticks of `traits` only.
   */
  enter(routePath: string | undefined, mountKey: string, traits: readonly string[]): Promise<PageEntry>;
  /** The page closes: every trait it entered leaves, and the legs that release them are posted. */
  leave(): Promise<void>;
  /** The kernel's mounts for a client opening `routePath`: the traits to mount and the lifecycle event each runs. */
  routeMounts(routePath: string): Promise<MountSeed[]>;
  /** The kernel's circuit for `page` or `route` (neither: the initial page): the page it resolved, its mounts, and the owner of each trait. */
  pageCircuit(page?: string, route?: string): Promise<PageCircuit>;
  /** The kernel's current state of a trait; `undefined` until the WebAssembly is loaded. */
  traitState(traitName: string): string | undefined;
  /** The theme key the server bound to this session with `theme/set`; `undefined` when none is, or until the WebAssembly is loaded. */
  sessionTheme(): string | undefined;
  /** The locale bound to this session with `locale/set`; `undefined` when none is, or until the WebAssembly is loaded. */
  sessionLocale(): string | undefined;
  /** The config the kernel binds as `@config` for a trait (render markers resolve against it); `undefined` until the WebAssembly is loaded. */
  traitConfig(traitName: string): TraitConfig | undefined;
  /** One trait's whole surface, its transitions' guards included (the program surface leaves them out); `undefined` until the WebAssembly is loaded. */
  traitSurface(traitName: string): TraitSurface | undefined;
  /**
   * A trace stream over this kernel's own steps (EXEC-DIST-14): each dispatch that moved one of `traits` reaches
   * `onItem` as its trace item, after the dispatch settles, until the returned function ends it.
   */
  traceStream(traits: readonly string[], onItem: (item: JsonObject) => void, cost?: boolean): () => void;
}

/** What entering a page's traits answered: the seeds to mount, and the names of the traits that left. */
export interface PageEntry {
  seeds: MountSeed[];
  left: string[];
}

let nextClientSerial = 0;

export interface KernelClientOptions {
  instance: Promise<KernelInstance>;
  store: CircuitStore;
  traitIndex: CircuitSurface;
  transport?: EventTransport;
  /** The transport's confirmed topology: a stateful host is posted legs without the circuit state they carry. */
  topology: Promise<{ carriesCircuitState: boolean }>;
  /** Hears every executed hop of every response the kernel produces (the verification timeline). */
  observer?: TransitionObserver;
  /** The GPU answerer installed into the kernel before its first dispatch; absent, a `gpu/` ask answers `unsupported`. */
  gpu?: Promise<KernelGpuHost | undefined>;
  /** The program and locale whose browser kv store (IndexedDB) answers the kernel's `kv/` host asks; absent, they answer `unavailable`. A locale getter is read per ask. */
  kvStore?: { app: string; locale: string | (() => string) };
}

const defaultFrameScheduler: FrameScheduler = (callback) => {
  if (typeof requestAnimationFrame === 'function') {
    const handle = requestAnimationFrame(callback);
    return () => cancelAnimationFrame(handle);
  }
  const timer = setTimeout(() => callback(performance.now()), 16);
  return () => clearTimeout(timer);
};

function parse<T>(text: string): T {
  return JSON.parse(text);
}

const heldByKernel = new WeakMap<KernelInstance, HeldValues>();

function heldOf(k: KernelInstance): HeldValues {
  let held = heldByKernel.get(k);
  if (held === undefined) {
    held = new HeldValues();
    heldByKernel.set(k, held);
  }
  return held;
}

/** A kernel answer, its held render values (EXEC-DIST-16) read from this kernel's table; released ids go first. */
function readAnswer<T>(k: KernelInstance, text: string): T {
  const held = heldOf(k);
  held.release(k.heldReleased());
  blobs.release(k.blobsReleased());
  return held.read<T>(text);
}

function payloadJson(payload: EventPayload | undefined): string | undefined {
  return payload === undefined ? undefined : JSON.stringify(payload);
}

/** One waiting answer: the fold the kernel queued under a ticket (EXEC-CONC-8). */
interface FoldTurn {
  ran(applied: AppliedWire): void;
  failed(error: Error): void;
}

// The kernel owns the fold queue, so its waiters are kept per kernel: every client over one kernel settles the same tickets.
const foldTurnsByKernel = new WeakMap<KernelInstance, Map<number, FoldTurn>>();

function foldTurnsOf(k: KernelInstance): Map<number, FoldTurn> {
  let turns = foldTurnsByKernel.get(k);
  if (turns === undefined) {
    turns = new Map();
    foldTurnsByKernel.set(k, turns);
  }
  return turns;
}

// A route change gives the page a new store over the same kernel; an answer still in flight from the page before
// paints the kernel's newest store, never the one its page left behind.
const liveStoreByKernel = new WeakMap<KernelInstance, CircuitStore>();

/** The completion route a kernel keeps on its Rust side: it reaches `deliver` weakly, since a strong route would be a
 *  cycle through the wasm boundary that holds the kernel, its program and its rows past the collector for good. */
function weakRoute(deliver: (json: string) => void): (json: string) => void {
  const route = new WeakRef(deliver);
  return (json) => route.deref()?.(json);
}

export function createKernelClient(opts: KernelClientOptions): KernelClient {
  const { traitIndex, transport } = opts;
  let loaded: KernelInstance | undefined;
  const liveStore = (): CircuitStore => (loaded === undefined ? opts.store : liveStoreByKernel.get(loaded) ?? opts.store);
  const store: CircuitStore = new Proxy(opts.store, { get: (_own, key) => Reflect.get(liveStore(), key) });
  const configs = new Map<string, TraitConfig>();
  let gpuCompletion: ((json: string) => void) | undefined;
  let keepIdentity: (() => Promise<boolean>) | undefined;
  const ready = Promise.all([opts.instance, opts.gpu]).then(async ([k, gpu]) => {
    loaded = k;
    liveStoreByKernel.set(k, opts.store);
    if (opts.kvStore !== undefined) {
      const { app, locale } = opts.kvStore;
      const kv = createKvWebPort({ app, locale });
      // The kernel asks only what the asking orbital's `kv` grant covers (EXEC-DIST-13), so the store answers every ask it is handed.
      registerHostKv(kvHostAction(kv));
      keepIdentity = identityKeeper(k, kv);
      await seedCachedIdentity(k, kv);
    }
    if (gpu !== undefined) {
      gpuCompletion = (json) => deliverGpuCompletion(k, json);
      k.installGpu(gpu, weakRoute(gpuCompletion));
    }
    return k;
  });
  // The load failure reaches every call that awaits `ready`; a client nothing dispatches through stays quiet.
  ready.catch(() => undefined);

  // A `[visible]` tick's trait with the traits whose output it follows.
  const visibleGroups: Array<[string, string[]]> = [...traitIndex.byName]
    .filter(([, entry]) => entry.ticks.some((tick) => tick.whileVisible))
    .map(([name]) => [name, presenceGroup(traitIndex, name)]);

  // The kernel orders the answers of the dispatches that owe the host a leg (EXEC-CONC-8): an answer that
  // arrives ahead of an older flight is queued by the kernel under a ticket and folded when that flight ends.
  const runQueuedFolds = (k: KernelInstance): void => {
    const foldTurns = foldTurnsOf(k);
    for (let json = k.nextFold(); json !== undefined; json = k.nextFold()) {
      const next = readAnswer<FoldedNextWire>(k, json);
      const turn = foldTurns.get(next.ticket);
      if (turn === undefined) throw new Error(`kernel wire: the kernel folded ticket ${next.ticket}, which nothing waits on`);
      foldTurns.delete(next.ticket);
      if (next.outcome === 'failed') turn.failed(new Error(next.error));
      else turn.ran(next.fold);
    }
    void keepIdentity?.();
  };

  const utf8 = new TextEncoder();
  const foldInOrder = (k: KernelInstance, flight: number, answer: EventResponse, alreadyDeliveredJson: string): Promise<AppliedWire> => {
    const progress = readAnswer<FoldProgressWire>(k, k.foldInOrder(flight, utf8.encode(JSON.stringify(answer)), alreadyDeliveredJson, handedJson(answer)));
    void keepIdentity?.();
    return settleProgress(k, progress);
  };

  const deliverInOrder = (k: KernelInstance, flight: number, emitted: EmittedEvent): Promise<AppliedWire> =>
    settleProgress(k, readAnswer<FoldProgressWire>(k, k.deliverEmitToListeners(flight, JSON.stringify(emitted))));

  const deliverOriginInOrder = (k: KernelInstance, flight: number, emitted: EmittedEvent): Promise<AppliedWire> =>
    settleProgress(k, readAnswer<FoldProgressWire>(k, k.deliverOriginEmit(flight, JSON.stringify(emitted))));

  const settleProgress = (k: KernelInstance, progress: FoldProgressWire): Promise<AppliedWire> => {
    if (progress.status === 'applied') return Promise.resolve(progress.fold);
    const turn = new Promise<AppliedWire>((ran, failed) => {
      foldTurnsOf(k).set(progress.ticket, { ran, failed });
    });
    // A waiter never relies on one flight's end alone: if the older flights have already ended, its turn runs now.
    queueMicrotask(() => runQueuedFolds(k));
    return turn;
  };

  /** The orbital each flight posted to: where the resync its end may owe is posted. */
  const flightOrbitals = new Map<number, string>();

  /** End `flight`; when no flight is left open and the kernel holds a delta behind a gap, post the `$FRAMES` it owes (EXEC-DIST-7). */
  const endFlight = (k: KernelInstance, flight: number | null | undefined): void => {
    if (flight === null || flight === undefined) return;
    k.endFlight(flight);
    runQueuedFolds(k);
    const orbital = flightOrbitals.get(flight);
    flightOrbitals.delete(flight);
    if (orbital === undefined || transport === undefined) return;
    const owed = k.framesResync();
    if (owed === undefined) return;
    const resync = readAnswer<FramesResync>(k, owed);
    const resyncFlight = k.openFlight();
    resyncFrames(k, resyncFlight, orbital, resync.session, resync.since, {})
      .then((resynced) => { if (resynced !== undefined) store.notify(); })
      .catch((err: Error) => log.warn('frames-resync-failed', { orbital, since: resync.since, error: err.message }))
      .finally(() => endFlight(k, resyncFlight));
  };

  const flightOf = (wire: DispatchWire): number => {
    if (wire.flight === null || wire.flight === undefined) throw new Error(`kernel wire: ${wire.seed.trait}.${wire.seed.event} owes a leg and carries no flight`);
    return wire.flight;
  };
  // Mount declarations apply in call order and before any frame that follows them.
  let scopeTail: Promise<void> = Promise.resolve();

  const framesSince = (since: number): FrameDelta => {
    if (loaded === undefined) throw new Error('the kernel is not loaded');
    return readAnswer<FrameDelta>(loaded, loaded.framesSince(since));
  };
  /** A response the in-process kernel produced: its states, payloads and frame delta are painted. */
  const mirror = (response: EventResponse): void => paintResponse(store, framesSince, response);
  const traceStreams = new Set<{ traits: ReadonlySet<string>; onItem: (item: JsonObject) => void; cost: boolean }>();
  const costed = (): boolean => [...traceStreams].some((stream) => stream.cost);
  const movedTraits = (item: JsonObject): string[] => {
    const dispatch = item['dispatch'];
    const outcomes: JsonValue = dispatch !== undefined && dispatch !== null && isJsonObject(dispatch) ? (dispatch['outcomes'] ?? null) : null;
    if (!Array.isArray(outcomes)) return [];
    return outcomes.flatMap((o) => (o !== null && isJsonObject(o) && typeof o['trait'] === 'string' ? [o['trait']] : []));
  };
  const publishTrace = (k: KernelInstance): void => {
    if (traceStreams.size === 0) return;
    const views = parse<JsonValue>(k.takeTraceViews());
    if (!Array.isArray(views)) return;
    for (const view of views) {
      if (view === null || !isJsonObject(view)) continue;
      const plain = view['plain'];
      if (plain === undefined || plain === null || !isJsonObject(plain)) continue;
      const measured = view['costed'];
      const costedItem = measured !== undefined && measured !== null && isJsonObject(measured) ? measured : plain;
      const moved = movedTraits(plain);
      for (const stream of traceStreams) {
        const item = stream.cost ? costedItem : plain;
        if (moved.some((t) => stream.traits.has(t))) queueMicrotask(() => stream.onItem(item));
      }
    }
  };
  const trace = (k: KernelInstance, response: EventResponse): void => {
    traceResponse(opts.observer, response);
    publishTrace(k);
  };
  const localFold = createLocalFold({ store, framesSince, ...(opts.observer !== undefined ? { observer: opts.observer } : {}) });

  const syncStates = (k: KernelInstance, traits: readonly string[]): void => {
    for (const trait of traits) {
      const state = k.getState(trait);
      if (state !== '' && store.states.getState(trait)?.currentState !== state) store.states.seedState(trait, state);
    }
  };

  const restore = (k: KernelInstance, wire: DispatchWire, entityId: string | undefined): ServerEffects => {
    const snapshot: TraitSnapshot | null = wire.snapshot;
    if (snapshot === null) return { clientEffectsByTrait: [] };
    const trait = wire.seed.trait;
    const repaint = readAnswer<EventResponse>(k, k.restore(trait, entityId, JSON.stringify(snapshot)));
    if (snapshot.state !== '') store.states.rollbackState(trait, snapshot.state, entityId, 'server-rejected');
    mirror(repaint);
    store.notify();
    return { clientEffectsByTrait: repaint.clientEffectsByTrait ?? [] };
  };

  interface Posted {
    response: EventResponse;
    serverEffects: ServerEffects;
    success: boolean;
    error?: string;
    rejections: TransitionRejection[];
    foldedEmits: EventResponse['emittedEvents'];
    rolledBack?: ServerEffects;
  }

  /** One request to post and what folding its answer needs. */
  interface PlannedLeg {
    orbital: string;
    leg: EventRequest;
    /** The leg keeps the circuit state it carries (a stateless host, or a seed no host holds). */
    keepsState: boolean;
    alreadyDelivered: Array<[string, string]>;
    /** The dispatches this leg answers for: rolled back when it fails. */
    wires: DispatchWire[];
    /** The flight whose turn the leg's answers fold in. */
    flight: number;
  }

  const planDispatch = (wire: DispatchWire, carriesCircuitState: boolean): { legs: PlannedLeg[]; awaiting: AwaitingTrait[] } => {
    if (wire.serverLegs.length > 0) {
      return {
        awaiting: wire.awaiting,
        legs: wire.serverLegs.map(({ orbital, leg }) => ({
          orbital,
          leg,
          keepsState: carriesCircuitState || wire.mode === 'hybridClientOnly',
          alreadyDelivered: wire.alreadyDelivered,
          wires: [wire],
          flight: flightOf(wire),
        })),
      };
    }
    // A host that holds the circuit state is posted the event itself, so it advances its copy.
    if (!carriesCircuitState && wire.statefulLeg !== null) {
      return {
        awaiting: wire.statefulLeg.awaiting,
        legs: [{ orbital: wire.statefulLeg.orbital, leg: wire.statefulLeg.leg, keepsState: true, alreadyDelivered: wire.alreadyDelivered, wires: [wire], flight: flightOf(wire) }],
      };
    }
    return { legs: [], awaiting: [] };
  };

  // The mount seeds this client ran, per orbital: what a reconnect mounts again.
  const mountedSeeds = new Map<string, MountSeed[]>();
  /** The latest mount each orbital took (its payload, route and crumb): a re-mount after the session ended opens the same page with the same parameters. */
  const mountedBase = new Map<string, NonNullable<MountBase>>();
  /** The route this client last opened and its crumb, for the empty mount that sets its session up when it holds nothing to mount (G-CROSS-706). */
  let openedRoute: { route: string; crumb?: string } | undefined;

  /** Fold a host answer through the kernel and paint what the kernel reports: its own frame delta, then the states it holds (EXEC-DIST-4: a client trait's state is never the host's report). */
  const foldAnswer = async (k: KernelInstance, flight: number, answer: EventResponse): Promise<AppliedWire> => {
    const applied = await foldInOrder(k, flight, answer, '[]');
    mirror(applied.response);
    syncStates(k, Object.keys(answer.states));
    return applied;
  };

  /** The host numbered frames past the version the kernel holds: fetch the snapshot and fold it (EXEC-DIST-7). */
  const resyncFrames = async (
    k: KernelInstance,
    flight: number,
    orbital: string,
    clientId: string | undefined,
    since: number,
    request: Pick<EventRequest, 'locale' | 'entityId'>,
  ): Promise<{ hostPaints: ClientEffectByTrait[]; fold: EventResponse } | undefined> => {
    if (clientId === undefined) throw new Error('a frame resync needs the client id the leg was posted under');
    const answer = await sendReseeding(k, flight, orbital, { ...readAnswer<EventRequest>(k, k.framesSinceLeg(since)), clientId }, request);
    if (!answer.success) return undefined;
    const applied = await foldAnswer(k, flight, answer);
    return { hostPaints: applied.hostPaints, fold: applied.response };
  };

  /** Mount `orbital` again with the frames and states the client holds for it, opening the page it last mounted there. */
  const remount = async (k: KernelInstance, flight: number, orbital: string, seeds: readonly MountSeed[], request: Pick<EventRequest, 'locale' | 'entityId'>): Promise<void> => {
    if (transport === undefined) throw new Error('no transport');
    const base = mountedBase.get(orbital);
    const reseed: EventRequest = {
      ...readAnswer<EventRequest>(k, k.reseedLeg(JSON.stringify(seeds), request.entityId)),
      ...(base?.payload !== undefined ? { payload: base.payload } : {}),
      ...(base?.route !== undefined ? { route: base.route } : {}),
      ...(base?.crumb !== undefined ? { crumb: base.crumb } : {}),
    };
    const mounted = await transport.send(orbital, request.locale !== undefined ? { ...reseed, locale: request.locale } : reseed);
    await foldAnswer(k, flight, mounted);
    store.notify();
  };

  /** Set the session up on `orbital` when this client holds nothing to mount (G-CROSS-706): a `$MOUNT` of no traits naming the route it last opened. */
  const mountOpenedRoute = async (k: KernelInstance, flight: number, orbital: string, clientId: string | undefined, request: Pick<EventRequest, 'locale' | 'entityId'>): Promise<void> => {
    if (transport === undefined) throw new Error('no transport');
    const empty: EventRequest = {
      ...readAnswer<EventRequest>(k, k.reseedLeg('[]')),
      event: '$MOUNT',
      ...(clientId !== undefined ? { clientId } : {}),
      ...(openedRoute !== undefined ? { route: openedRoute.route } : {}),
      ...(openedRoute?.crumb !== undefined ? { crumb: openedRoute.crumb } : {}),
      ...(request.locale !== undefined ? { locale: request.locale } : {}),
    };
    const mounted = await transport.send(orbital, empty);
    if (!mounted.success) return;
    await foldAnswer(k, flight, mounted);
    store.notify();
  };

  /**
   * Send `sent`; when the host refuses it because this client's session ended or was never set up there (EXEC-DIST-9,
   * G-CROSS-706), mount again and send it once more: the seeds mounted on `orbital` with the frames the client holds, else
   * those of every orbital it mounted, else an empty mount of the route it last opened. A second refusal is thrown.
   */
  const sendReseeding = async (
    k: KernelInstance,
    flight: number,
    orbital: string,
    sent: EventRequest,
    request: Pick<EventRequest, 'locale' | 'entityId'>,
  ): Promise<EventResponse> => {
    if (transport === undefined) throw new Error('no transport');
    try {
      return await transport.send(orbital, sent);
    } catch (err) {
      if (!(err instanceof SessionEndedError)) throw err;
      const seeds = mountedSeeds.get(orbital);
      const held = [...mountedSeeds].filter(([, kept]) => kept.length > 0);
      if (seeds !== undefined && seeds.length > 0) await remount(k, flight, orbital, seeds, request);
      else if (held.length > 0) for (const [mountedOrbital, kept] of held) await remount(k, flight, mountedOrbital, kept, request);
      else await mountOpenedRoute(k, flight, orbital, sent.clientId, request);
      return transport.send(orbital, sent);
    }
  };

  /** Send each planned leg and fold each answer through the kernel. */
  const sendLegs = async (
    k: KernelInstance,
    legs: readonly PlannedLeg[],
    request: Pick<EventRequest, 'locale' | 'entityId'>,
    flags: { rollback: boolean; mount: boolean },
    initial: EventResponse,
    paint?: (effects: ClientEffectByTrait[]) => void,
  ): Promise<Posted> => {
    const out: Posted = {
      response: initial,
      serverEffects: { clientEffectsByTrait: [] },
      success: true,
      rejections: [],
      foldedEmits: [],
    };
    if (transport === undefined) return out;
    // A fold can owe the host more (a refetch after a browser-stored write): those legs follow, in order.
    const queue = [...legs];
    for (let planned = queue.shift(); planned !== undefined; planned = queue.shift()) {
      const shaped: EventRequest = planned.keepsState ? planned.leg : readAnswer<EventRequest>(k, k.statefulLeg(JSON.stringify(planned.leg)));
      const sent: EventRequest = request.locale !== undefined ? { ...shaped, locale: request.locale } : shaped;
      flightOrbitals.set(planned.flight, planned.orbital);
      let posted: EventResponse;
      try {
        posted = await sendReseeding(k, planned.flight, planned.orbital, sent, request);
      } catch (err) {
        if (flags.rollback || flags.mount) for (const wire of planned.wires) restore(k, wire, request.entityId);
        throw err instanceof Error ? err : new Error(String(err));
      }
      if (!posted.success) {
        const optimistic = planned.wires.filter((wire) => wire.mode === 'runtimeOptimistic');
        if (flags.rollback && optimistic.length > 0) {
          return { ...out, response: posted, success: false, rolledBack: restore(k, optimistic[0]!, request.entityId) };
        }
        if (flags.mount) for (const wire of optimistic) restore(k, wire, request.entityId);
      }
      const applied = await foldInOrder(k, planned.flight, posted, JSON.stringify(planned.alreadyDelivered));
      // The kernel reconciles the server's states and rows but hands back only the cascade it ran: the
      // server's own renders and emits are the host's to carry, and the states are read back from the kernel.
      log.debug('fold', { orbital: planned.orbital, event: sent.event, posted: { success: posted.success, states: posted.states, emitted: posted.emittedEvents.map((e) => e.event) }, applied: applied.applied, cascadeEmitted: applied.response.emittedEvents.map((e) => e.event) });
      trace(k, applied.response);
      for (const routed of applied.serverLegs) {
        queue.push({ orbital: routed.orbital, leg: routed.leg, keepsState: true, alreadyDelivered: [], wires: [], flight: planned.flight });
      }
      mirror(applied.response);
      const resynced = applied.resync != null ? await resyncFrames(k, planned.flight, planned.orbital, sent.clientId, applied.resync.since, request) : undefined;
      syncStates(k, [...Object.keys(posted.states), ...applied.applied.map(([trait]) => trait)]);
      store.notify();
      const fold = applied.response;
      const delivered = new Set(planned.alreadyDelivered.map(([trait, event]) => `${trait}\u0000${event}`));
      const serverEmits = posted.emittedEvents.filter((e) => !delivered.has(`${e.source?.trait ?? ''}\u0000${e.event}`));
      const byTrait = [
        ...applied.hostPaints,
        ...(fold.clientEffectsByTrait ?? []),
        ...(resynced?.hostPaints ?? []),
        ...(resynced?.fold.clientEffectsByTrait ?? []),
      ];
      paint?.(byTrait);
      out.serverEffects.clientEffectsByTrait?.push(...byTrait);
      out.foldedEmits.push(...serverEmits, ...fold.emittedEvents);
      out.response = {
        ...out.response,
        emittedEvents: [...out.response.emittedEvents, ...serverEmits, ...fold.emittedEvents],
        clientEffectsByTrait: [...(out.response.clientEffectsByTrait ?? []), ...byTrait],
        effectResults: [...(out.response.effectResults ?? []), ...(fold.effectResults ?? [])],
      };
      out.success = out.success && posted.success;
      if (posted.error !== undefined) out.error = posted.error;
      out.rejections.push(...(fold.rejections ?? []).filter((r) => r.code === 'effect-failed' || r.code === 'repaint-failed' || r.code === 'cascade-capped'));
    }
    return out;
  };

  /** Post every leg of one dispatch (the awaiting window spans the sends). */
  const post = async (
    k: KernelInstance,
    wire: DispatchWire,
    request: Pick<EventRequest, 'locale' | 'entityId'>,
    flags: { rollback: boolean; awaiting: boolean },
    paint?: (effects: ClientEffectByTrait[]) => void,
  ): Promise<Posted> => {
    const topology = await opts.topology;
    const plan = planDispatch(wire, topology.carriesCircuitState);
    const awaiting = flags.awaiting ? plan.awaiting : [];
    store.awaiting.begin(awaiting);
    try {
      return await sendLegs(k, plan.legs, request, { rollback: flags.rollback, mount: false }, wire.response, paint);
    } finally {
      store.awaiting.end(awaiting.map((a) => a.trait));
    }
  };

  /** The frame's post port: each owed post is performed through the same send/fold path a command takes. */
  const framePost = (k: KernelInstance): FramePostPort | undefined => {
    if (transport === undefined) return undefined;
    return {
      postDispatch: async (wire) => {
        try {
          return (await post(k, wire, {}, { rollback: false, awaiting: false })).serverEffects;
        } finally {
          endFlight(k, wire.flight);
        }
      },
      sendBrowserLeg: async (routed, frameResponse) => {
        const flight = k.openFlight();
        try {
          const planned: PlannedLeg = { orbital: routed.orbital, leg: routed.leg, keepsState: true, alreadyDelivered: [], wires: [], flight };
          return (await sendLegs(k, [planned], {}, { rollback: false, mount: false }, frameResponse)).serverEffects;
        } finally {
          endFlight(k, flight);
        }
      },
    };
  };

  const tickPorts = (k: KernelInstance): TickFramePorts => ({
    kernel: {
      frame: (nowMs) => {
        const presence = getTraitPresence();
        for (const [traitName, group] of visibleGroups) k.setTraitOnScreen(traitName, presence.state(group) !== 'off-screen');
        const frame = k.frame(nowMs);
        heldOf(k).release(k.heldReleased());
        return frame;
      },
      framePause: () => k.framePause(),
      frameResume: () => k.frameResume(),
      tickCount: () => k.tickCount(),
    },
    client: localFold,
    post: framePost(k),
    held: heldOf(k),
  });

  const dispatchOne = async (request: EventRequest, hooks: ClientDispatchHooks[], progress: boolean): Promise<ClientKernelOutcome> => {
    const traitName = request.targetTrait;
    if (traitName === undefined) throw new Error('dispatch requires request.targetTrait (the seed trait)');
    const k = await ready;
    await scopeTail;
    if (request.runTick !== undefined) {
      const response = readAnswer<EventResponse>(k, k.tick(request.runTick.trait, request.runTick.tick, request.entityId));
      publishTrace(k);
      mirror(response);
      store.notify();
      return { response, mode: parse<DispatchMode>(k.dispatchMode(request.runTick.trait)) };
    }
    const wire = readAnswer<DispatchWire>(k, request.heldPayload !== undefined
      ? k.dispatchHeld(traitName, request.entityId, request.event, request.heldPayload)
      : k.dispatch(traitName, request.entityId, request.event, payloadJson(request.payload)));
    try {
      return await settleDispatch(k, wire, request, hooks, progress);
    } finally {
      endFlight(k, wire.flight);
    }
  };

  /** The painters of the running frame clocks (`startFrames`): a dispatch no view started is painted as a frame is. */
  const framePainters = new Set<(outcomes: ClientKernelOutcome[]) => void>();
  // The running clocks: a page that enters or mounts later brings ticks, and a clock that found none must start then.
  const tickDrivers = new Set<TickDriver>();
  const startTickDrivers = (): void => { tickDrivers.forEach((driver) => driver.start()); };

  /** A held gpu ask finished in the kernel: its route event runs as a dispatch of its own, with the payload the kernel holds, painted as a frame. */
  const deliverGpuCompletion = (k: KernelInstance, json: string): void => {
    const completion = decodeHeldCompletion(json);
    if (completion === null) return;
    const request: EventRequest = {
      event: completion.event,
      targetTrait: completion.traitName,
      heldPayload: completion.heldPayload,
      ...(completion.entityId !== undefined ? { entityId: completion.entityId } : {}),
    };
    dispatchOne(request, [], false).then((outcome) => {
      for (const paint of framePainters) paint([outcome]);
    }).catch((error: Error) => {
      k.dropHeldPayload(completion.heldPayload);
      log.error('gpu-completion-failed', { trait: completion.traitName, event: completion.event, error: error.message });
    });
  };

  const settleDispatch = async (k: KernelInstance, wire: DispatchWire, request: EventRequest, hooks: ClientDispatchHooks[], progress: boolean): Promise<ClientKernelOutcome> => {
    log.debug('dispatch', { trait: wire.seed.trait, event: request.event, mode: wire.mode, legs: wire.serverLegs.length, success: wire.response.success, states: wire.response.states, effects: (wire.response.clientEffectsByTrait ?? []).map((e) => `${e.traitName}:${e.effect[0]}:${e.effect[1] ?? ''}`), emitted: wire.response.emittedEvents.map((e) => e.event) });
    trace(k, wire.response);
    mirror(wire.response);
    store.notify();
    if (transport === undefined || (wire.serverLegs.length === 0 && wire.statefulLeg === null)) return { response: wire.response, mode: wire.mode };
    const painters = hooks.filter((h) => h.onLocal !== undefined);
    for (const h of painters) h.onLocal?.(wire.response);
    const streamers = hooks.filter((h) => h.onServer !== undefined);
    const paint = streamers.length > 0 ? (effects: ClientEffectByTrait[]) => { for (const h of streamers) h.onServer?.(effects); } : undefined;
    const posted = await post(k, wire, request, { rollback: true, awaiting: !progress }, paint);
    const localPainted = painters.length > 0;
    const serverPainted = paint !== undefined ? { serverPainted: true } : {};
    if (posted.rolledBack !== undefined) {
      return { response: posted.response, mode: wire.mode, ...(localPainted ? { localPainted, serverEffects: posted.rolledBack } : {}) };
    }
    return localPainted
      ? { response: posted.response, mode: wire.mode, localPainted, serverEffects: posted.serverEffects, ...serverPainted }
      : { response: posted.response, mode: wire.mode, ...serverPainted };
  };

  const settleMount = async (k: KernelInstance, mount: MountWire, seeds: readonly MountSeed[], hooks: MountHooks | undefined, baseRequest: NonNullable<MountBase>): Promise<MountOutcome> => {
    if (mount.failed !== null) {
      const failed = mount.failed;
      throw new TraitMountError(failed.trait, failed.event, new Error(failed.message));
    }
    const wires = mount.seeds;
      for (const wire of wires) {
        const kept = mountedSeeds.get(wire.orbital) ?? [];
        if (!kept.some((s) => s.trait === wire.seed.trait)) mountedSeeds.set(wire.orbital, [...kept, { trait: wire.seed.trait, event: seeds.find((s) => s.trait === wire.seed.trait)?.event ?? 'INIT' }]);
        mountedBase.set(wire.orbital, baseRequest);
      }
      const announced = mount.announced;
      for (const wire of announced !== null ? [announced, ...wires] : wires) {
        log.debug('mount', { trait: wire.seed.trait, event: wire.seed.event, mode: wire.mode, legs: wire.serverLegs.length, success: wire.response.success });
        trace(k, wire.response);
        mirror(wire.response);
      }
      store.notify();
      if (announced !== null) hooks?.onLocal?.(announced.seed.trait, announced.response);
      for (const wire of wires) hooks?.onLocal?.(wire.seed.trait, wire.response);
      const outcome: MountOutcome = {
        seeds: wires.map((w) => ({ trait: w.seed.trait, event: w.seed.event, mode: w.mode, local: w.response })),
        posted: false,
        success: true,
        rejections: [],
        serverEffects: { clientEffectsByTrait: [] },
        emittedEvents: [],
      };
      if (transport === undefined) return outcome;
      // The browser's own $MOUNT ran before the seeds, so the server work its listeners reached leaves first (EXEC-SEED-7).
      if (announced !== null && announced.serverLegs.length > 0) {
        let posted: Posted;
        try {
          posted = await post(k, announced, baseRequest, { rollback: false, awaiting: false }, hooks?.onServer);
        } finally {
          endFlight(k, announced.flight);
        }
        outcome.posted = true;
        outcome.success = outcome.success && posted.success;
        if (posted.error !== undefined) outcome.error = posted.error;
        outcome.rejections.push(...posted.rejections);
        outcome.serverEffects.clientEffectsByTrait?.push(...(posted.serverEffects.clientEffectsByTrait ?? []));
        outcome.emittedEvents.push(...posted.foldedEmits);
      }
      const topology = await opts.topology;
      // A group folds under its oldest seed's flight, so the groups go in flight order and each ends its flights before the next.
      const groups = (topology.carriesCircuitState ? mount.legs : mount.statefulLegs)
        .map((group) => {
          const answered = wires.filter((w) => group.seeds.some((s) => s.trait === w.seed.trait && s.event === w.seed.event));
          // A client-only seed the host replays for a held emit (EXEC-SEED-2) owed nothing when it ran, so it opened no flight.
          const flown = answered.filter((w) => w.flight !== null && w.flight !== undefined);
          const owners = flown.length > 0 ? flown : answered;
          // A route-only leg (EXEC-SEED-7) answers no seed: it folds under a flight of its own, opened when it is posted.
          return { group, answered, flight: owners.length > 0 ? Math.min(...owners.map(flightOf)) : undefined };
        })
        .sort((a, b) => (a.flight ?? Infinity) - (b.flight ?? Infinity));
      // A seed this topology posts in no group owes the host nothing: its flight ends before the posts, or the groups' folds
      // queue behind it while `dispatchMount` only ends it once they settle.
      for (const wire of wires) if (!groups.some(({ answered }) => answered.includes(wire))) endFlight(k, wire.flight);
      for (const { group, answered, flight: answeredFlight } of groups) {
        const flight = answeredFlight ?? k.openFlight();
        const planned: PlannedLeg = { orbital: group.orbital, leg: group.leg, keepsState: true, alreadyDelivered: group.alreadyDelivered, wires: answered, flight };
        store.awaiting.begin(group.awaiting);
        let posted: Posted;
        try {
          const initial = answered[0]?.response ?? outcome.seeds[0]?.local ?? { success: true, transitioned: false, states: {}, emittedEvents: [] };
          posted = await sendLegs(k, [planned], baseRequest, { rollback: false, mount: true }, initial, hooks?.onServer);
        } finally {
          store.awaiting.end(group.awaiting.map((a) => a.trait));
          for (const wire of answered) endFlight(k, wire.flight);
          if (answeredFlight === undefined) endFlight(k, flight);
        }
        outcome.posted = true;
        outcome.success = outcome.success && posted.success;
        if (posted.error !== undefined) outcome.error = posted.error;
        outcome.rejections.push(...posted.rejections);
        outcome.serverEffects.clientEffectsByTrait?.push(...(posted.serverEffects.clientEffectsByTrait ?? []));
        outcome.emittedEvents.push(...posted.foldedEmits);
      }
      // The hops the host's replay of the mount cannot reach leave after it, each folded as a dispatch's leg (EXEC-DIST-10).
      for (const hop of mount.hops) {
        const flight = k.openFlight();
        let posted: Posted;
        try {
          const planned: PlannedLeg = { orbital: hop.orbital, leg: hop.leg, keepsState: true, alreadyDelivered: [], wires: [], flight };
          posted = await sendLegs(k, [planned], baseRequest, { rollback: false, mount: false }, outcome.seeds[0]!.local, hooks?.onServer);
        } finally {
          endFlight(k, flight);
        }
        outcome.posted = true;
        outcome.success = outcome.success && posted.success;
        if (posted.error !== undefined) outcome.error = posted.error;
        outcome.rejections.push(...posted.rejections);
        outcome.serverEffects.clientEffectsByTrait?.push(...(posted.serverEffects.clientEffectsByTrait ?? []));
        outcome.emittedEvents.push(...posted.foldedEmits);
      }
      return outcome;
  };

  /** An emit that happened outside the kernel, folded in flight order by `fold`; what the fold owes the host is posted. */
  const deliver = async (emitted: EmittedEvent, fold: (k: KernelInstance, flight: number) => Promise<AppliedWire>): Promise<ClientEmitOutcome> => {
    const k = await ready;
    await scopeTail;
    const flight = k.openFlight();
    try {
      const applied = await fold(k, flight);
      trace(k, applied.response);
      mirror(applied.response);
      syncStates(k, applied.applied.map(([trait]) => trait));
      store.notify();
      const owed = applied.serverLegs.map((routed): PlannedLeg => ({ orbital: routed.orbital, leg: routed.leg, keepsState: true, alreadyDelivered: [], wires: [], flight }));
      const posted = await sendLegs(k, owed, {}, { rollback: false, mount: false }, applied.response);
      return { response: posted.response };
    } finally {
      endFlight(k, flight);
    }
  };

  const clientSerial = nextClientSerial++;
  let enteredKey: string | undefined;
  /** The legs that release the traits a page left, posted once the transport's topology is known. */
  const release = async (left: readonly Left[]): Promise<void> => {
    if (transport === undefined || left.length === 0) return;
    await opts.topology;
    for (const { traits, orbital, leg } of left) {
      transport.send(orbital, leg).catch((err: Error) => log.warn('unmount-post-failed', { traits, orbital, error: String(err) }));
    }
  };

  const client: KernelClient = {
    store: opts.store,
    dispatch: (request, hooks) => dispatchOne(request, hooks !== undefined ? [hooks] : [], false),
    dispatchProgress: (request) => dispatchOne(request, [], true),
    foldHostDispatch: async (request, response, orbital) => {
      const k = await ready;
      if (request.targetTrait === undefined) throw new Error('foldHostDispatch requires request.targetTrait (the seed trait)');
      const mode = parse<DispatchMode>(k.hostDispatchMode(request.targetTrait));
      if (!response.success) return { response: { ...response, clientEffectsByTrait: [] }, mode };
      const flight = k.openFlight();
      if (orbital !== undefined) flightOrbitals.set(flight, orbital);
      try {
        const applied = await foldInOrder(k, flight, response, '[]');
        trace(k, applied.response);
        mirror(applied.response);
        syncStates(k, [...Object.keys(response.states), ...applied.applied.map(([trait]) => trait)]);
        store.notify();
        // The host ran the dispatch, but the fold's own arms can owe it more (a client trait emitting to a server trait).
        const owed = applied.serverLegs.map((routed): PlannedLeg => ({ orbital: routed.orbital, leg: routed.leg, keepsState: true, alreadyDelivered: [], wires: [], flight }));
        const posted = await sendLegs(k, owed, request, { rollback: false, mount: false }, applied.response);
        // The host pushed this delta ahead of an older one: the session's frames since the version held replace the gap (EXEC-DIST-7).
        const resynced = applied.resync != null && orbital !== undefined && transport !== undefined
          ? await resyncFrames(k, flight, orbital, applied.resync.session, applied.resync.since, request)
          : undefined;
        if (resynced !== undefined) store.notify();
        return {
          response: {
            ...response,
            clientEffectsByTrait: [...applied.hostPaints, ...(posted.response.clientEffectsByTrait ?? []), ...(resynced?.hostPaints ?? []), ...(resynced?.fold.clientEffectsByTrait ?? [])],
          },
          mode,
        };
      } finally {
        endFlight(k, flight);
      }
    },
    deliverEmit: (emitted: EmittedEvent, hostRan?: EventResponse['transitions']) => deliver(emitted, (k, flight) => foldInOrder(k, flight, { success: true, transitioned: false, states: {}, emittedEvents: [emitted], ...(hostRan !== undefined ? { transitions: hostRan } : {}) }, '[]')),
    deliverToListeners: (emitted: EmittedEvent) => deliver(emitted, (k, flight) => deliverInOrder(k, flight, emitted)),
    deliverOriginEmit: (emitted: EmittedEvent) => deliver(emitted, (k, flight) => deliverOriginInOrder(k, flight, emitted)),
    dispatchMount: async (seeds, hooks?: MountHooks, base?: MountBase): Promise<MountOutcome> => {
      const k = await ready;
      await scopeTail;
      const baseRequest = base ?? {};
      if (baseRequest.route !== undefined) openedRoute = { route: baseRequest.route, ...(baseRequest.crumb !== undefined ? { crumb: baseRequest.crumb } : {}) };
      k.mount(JSON.stringify(seeds.map((s) => s.trait)));
      startTickDrivers();
      const mount = readAnswer<MountWire>(k, k.dispatchMount(JSON.stringify(seeds), baseRequest.entityId, payloadJson(baseRequest.payload), baseRequest.route, baseRequest.crumb));
      try {
        return await settleMount(k, mount, seeds, hooks, baseRequest);
      } finally {
        if (mount.announced !== null) endFlight(k, mount.announced.flight);
        for (const wire of mount.seeds) endFlight(k, wire.flight);
      }
    },
    routeMounts: async (routePath) => parse<MountSeed[]>((await ready).routeMounts(routePath)),
    pageCircuit: async (page, route) => parse<PageCircuit>((await ready).pageCircuit(page, route)),
    enter: (routePath, mountKey, traits) => {
      const key = `${clientSerial}\u0000${mountKey}`;
      enteredKey = key;
      if (routePath !== undefined && openedRoute?.route !== routePath) openedRoute = { route: routePath };
      const entered = scopeTail.then(() => ready).then((k) => readAnswer<Entered>(k, k.enter(routePath, key, JSON.stringify(traits))));
      scopeTail = entered.then(() => undefined, () => undefined);
      return entered.then((answer) => {
        startTickDrivers();
        void release(answer.left);
        return { seeds: answer.seeds, left: answer.left.flatMap((l) => l.traits) };
      });
    },
    leave: async () => {
      // The kernel may be the program's, shared with the page that entered after this one: only this client's page leaves.
      const key = enteredKey;
      const left = scopeTail.then(() => ready).then((k) => readAnswer<Left[]>(k, key === undefined ? k.leave() : k.leaveMount(key)));
      scopeTail = left.then(() => undefined, () => undefined);
      await release(await left);
    },
    frame: async (nowMs) => {
      const k = await ready;
      await scopeTail;
      const ran = await runTickFrame(tickPorts(k), () => nowMs);
      publishTrace(k);
      return ran.outcomes;
    },
    framePause: () => loaded?.framePause(),
    frameResume: () => loaded?.frameResume(),
    startFrames: (onFrame, schedule = defaultFrameScheduler) => {
      framePainters.add(onFrame);
      const presence = getTraitPresence();
      const releases = visibleGroups.map(([, group]) => presence.watch(group));
      let stopped = false;
      let latestMs = 0;
      let nextHandle = 0;
      const cancels = new Map<number, () => void>();
      const visibility: VisibilityPort = {
        hidden: () => document.visibilityState === 'hidden',
        onChange: (listener) => {
          document.addEventListener('visibilitychange', listener);
          return () => document.removeEventListener('visibilitychange', listener);
        },
      };
      let driver: TickDriver | undefined;
      ready.then(async (k) => {
        await scopeTail;
        if (stopped) return;
        driver = createTickDriver({
          ...tickPorts(k),
          now: () => latestMs,
          requestFrame: (callback) => {
            nextHandle += 1;
            const handle = nextHandle;
            cancels.set(handle, schedule((nowMs) => {
              cancels.delete(handle);
              latestMs = nowMs;
              callback(nowMs);
            }));
            return handle;
          },
          cancelFrame: (handle) => {
            cancels.get(handle)?.();
            cancels.delete(handle);
          },
          visibility,
          onApplied: (applied) => {
            publishTrace(k);
            if (!stopped && applied.outcomes.length > 0) onFrame(applied.outcomes);
          },
          onError: (error) => log.error('kernel-frame-failed', { error: error.message }),
        });
        tickDrivers.add(driver);
        driver.start();
      }).catch((error: Error) => log.error('kernel-frame-failed', { error: error.message }));
      return () => {
        stopped = true;
        framePainters.delete(onFrame);
        if (driver !== undefined) tickDrivers.delete(driver);
        driver?.stop();
        releases.forEach((release) => release());
      };
    },
    traceStream: (traits, onItem, cost = false) => {
      const stream = { traits: new Set(traits), onItem, cost };
      traceStreams.add(stream);
      void ready.then((k) => { k.setTraceOn(true); k.setTraceCost(costed()); }).catch((error: Error) => log.error('trace-stream-failed', { error: error.message }));
      return () => {
        traceStreams.delete(stream);
        loaded?.setTraceCost(costed());
        if (traceStreams.size === 0) loaded?.setTraceOn(false);
      };
    },
    traitState: (traitName) => loaded?.getState(traitName),
    sessionTheme: () => loaded?.sessionTheme(),
    sessionLocale: () => loaded?.sessionLocale(),
    traitConfig: (traitName) => {
      if (loaded === undefined) return undefined;
      const held = configs.get(traitName);
      if (held !== undefined) return held;
      const config = parse<TraitConfig>(loaded.traitConfig(traitName));
      configs.set(traitName, config);
      return config;
    },
    traitSurface: (traitName) => (loaded === undefined ? undefined : parse<TraitSurface>(loaded.contractQuery(JSON.stringify({ kind: 'traitSurface', trait: traitName })))),
  };
  return client;
}
