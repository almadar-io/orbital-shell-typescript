/**
 * The kernel-backed client role: a `ClientKernel` (the surface `useCircuitKernel` hands every hook) whose decisions are the
 * Rust client-role kernel's, run as WebAssembly behind its port (P-058 W12). Every dispatch, mount, page entry, tick, live
 * frame and GPU completion is a message posted into the port; this module answers the port's outs with raw I/O and moves
 * what it paints into the `CircuitStore`, so the hooks that read it (`useEntityBindingSource`, the awaiting registry, the
 * trait machine's `canHandleEvent`) see the kernel's states and rows.
 *
 * @packageDocumentation
 */
import { isJsonObject, type ClientEffectByTrait, type JsonObject, type JsonValue, type MountSeed, type EventResponse, type TraitConfig, type TransitionRejection } from '@almadar/core';
import type { AwaitingTrait, ClientIn, ClientOut, DispatchMode, EmittedEvent, FeedFolded, HopBatch, LazyAnswer,LegAnswer, MountedSeed, PageCircuit, TrailEntry, TraitSurface, Crumb, NavItem } from '@almadar/core/kernel-wire';
import { decodeClientOut, decodeDispatchMode, decodeFrameDelta, decodeMountSeed, decodePageCircuit, decodeTraitConfigWire, decodeTraitSurface } from '@almadar/core/kernel-wire';
import { TraitMountError } from '@almadar/shell-runtime/client/trait-mount-error';
import {
  paintResponse,
  traceResponse,
  type CircuitStore,
  type ClientKernel,
  type ClientKernelOutcome,
  type EventTransport,
  type TransitionObserver,
} from '@almadar/shell-runtime';
import { pagePresence, TransportStatusError, type PushPresence } from '@almadar/shell-runtime/client/EventTransport';
import { createLogger } from '@almadar/logger';
import { pageClock, type KernelClock } from './kernel-frames';
import { perfTime } from '../runtime/ui/perf';
import { getTraitPresence, reportOutputs } from '../core';
import type { FrameDelta } from '@almadar/core/kernel-wire';
import type { FrameAdmits } from '@almadar/shell-runtime/client/circuit-store';
import type { KernelInstance } from './kernel-wire';
import type { KernelGpuHost } from '@almadar/shell-runtime/kernel/wire';
import { decodeHeldCompletion } from '@almadar/shell-runtime/kernel/decode';
import { blobs } from '@almadar/shell-runtime/kernel/blobs';
import { HeldValues } from '@almadar/shell-runtime/kernel/held-values';
import { createKvWebPort, type KvHostPort } from '@almadar/shell-browser/kv';
import { keepIdentity, keepLocale, readKept, viewerReader, type SessionViewer } from './identity-cache';
import { closeHostStreams, hostStreams, kvHostAction, type HostAsker, type HostStreams, type TraceStreamOptions } from './host-actions';
import { PortDriver, trapGuarded, type InputOut, type InputSink, type PortHost } from './kernel-port';
import { unansweredErrors } from './unanswered';

const log = createLogger('almadar:ui:kernel-client');

const paintsOf = (r: EventResponse): string => (r.clientEffectsByTrait ?? []).map((e) => `${e.traitName ?? ''}.${e.event ?? ''}`).join(',');
const statesOf = (r: EventResponse): string => Object.entries(r.states).map(([t, st]) => `${t}=${st}`).join(',');

/** Reports every rejection a dispatch response carried, so a cascade the kernel cut is never silent. */
export function reportRejections(rejections: readonly TransitionRejection[]): void {
  for (const rejection of rejections) {
    log.warn('transition-rejected', {
      reason: rejection.code,
      ...(rejection.trait !== undefined ? { trait: rejection.trait } : {}),
      ...(rejection.event !== undefined ? { event: rejection.event } : {}),
      ...(rejection.from !== undefined ? { from: rejection.from } : {}),
      ...(rejection.transition !== undefined ? { transition: rejection.transition } : {}),
      ...(rejection.statesDeclaringEvent !== undefined ? { statesDeclaringEvent: rejection.statesDeclaringEvent } : {}),
      ...(rejection.guard !== undefined ? { guard: rejection.guard } : {}),
      ...(rejection.error !== undefined ? { error: rejection.error } : {}),
      ...(rejection.slot !== undefined ? { slot: rejection.slot } : {}),
    });
  }
}

type MountOutcome = Awaited<ReturnType<ClientKernel['dispatchMount']>>;
type MountHooks = Parameters<ClientKernel['dispatchMount']>[1];
type MountBase = Parameters<ClientKernel['dispatchMount']>[2];

/** A live frame the kernel folded, with what it painted. */
export interface FeedOutcome {
  response: EventResponse;
  rejections: TransitionRejection[];
  /** What the frame was: a dispatch the host ran, or a peer's emit; absent for a frame that folded nothing. */
  item?: FeedFolded;
  /** The frame's fold failed here. */
  error?: string;
}

export interface KernelClient extends ClientKernel {
  /**
   * Paint the tick clock's outcomes: while a view holds this, the kernel's ticks run and each tick's cascade reaches
   * `onFrame`, its server work's paint as it lands. Returns the stop.
   */
  startFrames(onFrame: (outcomes: ClientKernelOutcome[]) => void): () => void;
  /**
   * The page `mountKey` holds `traits`, opened at `routePath` when it has one. The kernel answers the seeds to mount (the
   * traits not entered yet, a child awaiting its composer left out) and the traits that left; it posts the legs that release
   * those. Another key is a new mount: the tick clock runs the ticks of `traits` only.
   */
  enter(routePath: string | undefined, mountKey: string, traits: readonly string[]): Promise<PageEntry>;
  /** The page closes: every trait it entered leaves, and the kernel posts the legs that release them. */
  leave(): Promise<void>;
  /** An emit raised outside every trait: the kernel runs its source's own arm when the source is a trait here, then every listener. Each response reaches `onResponse` once, an answered leg's as it lands. */
  emit(emitted: EmittedEvent, onResponse: (response: EventResponse) => void): Promise<void>;
  /** The viewer's locale for every leg queued from now on; absent, the program's default. */
  viewerLocale(locale: string | undefined): Promise<void>;
  /**
   * Hear the live stream while held: the kernel opens it and folds each frame. `onServer` hears each fold's paint as it
   * lands, `onFolded` the frame's whole outcome once it ended. Returns the stop.
   */
  feed(onFolded: (outcome: FeedOutcome) => void, onServer: (effects: ClientEffectByTrait[]) => void): () => void;
  /** The kernel's mounts for a client opening `routePath`: the traits to mount and the lifecycle event each runs. */
  routeMounts(routePath: string): Promise<MountSeed[]>;
  /** The kernel's circuit for `page` or `route` (neither: the initial page): the page it resolved, its mounts, and the owner of each trait. */
  pageCircuit(page?: string, route?: string): Promise<PageCircuit>;
  /** The kernel's current state of a trait; `undefined` until the WebAssembly is loaded. */
  traitState(traitName: string): string | undefined;
  /** What this kernel's host asks reach that is its own: its program's browser kv store (none without a `kvStore`) and the streams it opened. */
  hostAsker(): HostAsker;
  /** The theme key the server bound to this session with `theme/set`; `undefined` when none is, or until the WebAssembly is loaded. */
  sessionTheme(): string | undefined;
  /** The locale bound to this session with `locale/set`; `undefined` when none is, or until the WebAssembly is loaded. */
  sessionLocale(): string | undefined;
  /** The viewer the kernel mirrors from the server's identity frames (EXEC-IDENTITY-4): its `@user` and the kernel's signed-in fact; the same object while unchanged. */
  sessionViewer(): SessionViewer | undefined;
  /** The config the kernel binds as `@config` for a trait (render markers resolve against it); `undefined` until the WebAssembly is loaded. */
  traitConfig(traitName: string): TraitConfig | undefined;
  /** One trait's whole surface, its transitions' guards included (the program surface leaves them out); `undefined` until the WebAssembly is loaded. */
  traitSurface(traitName: string): TraitSurface | undefined;
  /**
   * A trace stream over this kernel's own steps (EXEC-DIST-14): each dispatch that moved one of `traits` reaches
   * `onItem` as its trace item, after the dispatch settles, until the returned function ends it.
   */
  traceStream(traits: readonly string[], onItem: (item: JsonObject) => void, options: TraceStreamOptions): () => void;
  /** Post a navigation: the kernel resolves the page, its access, history and trail, enters and mounts it (EXEC-ENDPOINT-3). */
  open(message: NavigationIn): Opened;
  /** Paint the mount of a page `open` (or the kernel on its own) opened, through this client's store. */
  mountOpened(opened: Opened, hooks?: MountHooks): Promise<MountOutcome>;
  /** Hear each page the kernel opens on its own (the open page entering again); returns the stop. */
  onOpened(listener: (opened: Opened) => void): () => void;
  /** The open page names itself `label` in its trail; `onTrail` hears the trail it changes. */
  navLabel(label: string): void;
  /** The app shell's navigation items (nested items beside their parents); `onTrail` hears the trail they relabel. */
  navItems(items: readonly NavItem[]): void;
  /** The viewer is about to open `path`: the kernel asks for its lazy page's program now, once. */
  prefetch(path: string): void;
  /** The host finished answering the host ask `op`; the kernel decides what that means (EXEC-IDENTITY-4). */
  hostAsked(op: string, succeeded: boolean): void;
  onTrail(listener: (trail: Crumb[]) => void): () => void;
  /** Hear the kernel say the settled viewer changed, with the path to start the program at (none: its first page). */
  onViewerChanged(listener: (path: string | undefined) => void): () => void;
  /** Hear each notice the kernel states for a post that got no usable answer, and `undefined` once it clears it. */
  onUnanswered(listener: (notice: UnansweredNotice | undefined) => void): () => void;
}

/** The inputs that open a page. */
export type NavigationIn = Extract<ClientIn, { kind: 'start' | 'navigate' | 'location' | 'back' | 'navigateBack' | 'viewerChanged' | 'credential' | 'reopen' }>;
export type UnansweredNotice = NonNullable<Extract<ClientOut, { kind: 'failed' }>['notice']>;
export type PageOut = Extract<ClientOut, { kind: 'page' }>;

/** One navigation's answer: the page it showed, and its mount for the page that renders it to paint. */
export interface Opened {
  /** The page shown last, once its mount begins or the navigation ends; undefined when it opened none. */
  readonly page: Promise<PageOut | undefined>;
  /** The outside address the navigation's `done` named, for the host to open. */
  readonly external: Promise<string | undefined>;
  /** Why the kernel could not open it, once `page` settles; absent when it opened or named no page. */
  failure(): string | undefined;
  /** Hand the rest of the navigation to `sink`: what came already at once, then each out as it lands. */
  attach(sink: InputSink): void;
  /** No page will paint this navigation: what waits behind it goes on. */
  release(): void;
  /** No page took it and nobody let it go. */
  waiting(): boolean;
}

/** Hold a navigation's outs until a page attaches to paint them. */
interface OpenedRecorder {
  sink: InputSink;
  opened: Opened;
  /** Its outs wait for a sink: later work queues behind them to keep the kernel's order. */
  pending(): boolean;
  attached(): boolean;
  defer(run: () => void): void;
  /** Runs when this navigation holds its first out: that, not when it was asked for, is its place in the kernel's order. */
  onHeld: (() => void) | undefined;
  /** Runs first when this navigation attaches: older ones no page attached stop holding frames. */
  onAttach: (() => void) | undefined;
  /** Takes the work that waited behind this navigation when it is let go: an older one may still wait for its page. */
  handOn: (run: () => void) => void;
}

function openedRecorder(): OpenedRecorder {
  // One queue in the order the kernel made them: this navigation's outs, and other inputs' work that came between them.
  const queue: Array<{ out: InputOut } | { run: () => void }> = [];
  let flushing = false;
  let live: InputSink | undefined;
  let released = false;
  let shown: PageOut | undefined;
  let failure: string | undefined;
  let settle: (page: PageOut | undefined) => void = () => undefined;
  let settled = false;
  const page = new Promise<PageOut | undefined>((resolve) => { settle = resolve; });
  let settleExternal: (address: string | undefined) => void = () => undefined;
  const external = new Promise<string | undefined>((resolve) => { settleExternal = resolve; });
  const sink: InputSink = (out) => {
    if (out.kind === 'page') {
      shown = out;
      log.debug('opened:page', { input: out.input, path: out.path });
      return;
    }
    log.debug('opened:out', { kind: out.kind, input: out.input, attached: live !== undefined, held: queue.length });
    if (out.kind === 'done') settleExternal(out.external);
    if (!settled && (out.kind === 'mounted' || out.kind === 'done' || out.kind === 'failed')) {
      settled = true;
      if (out.kind === 'failed' && shown === undefined) failure = out.message;
      settle(shown);
    }
    if (live !== undefined && !flushing) live(out);
    else if (!released) {
      const first = queue.length === 0;
      queue.push({ out });
      if (first) recorder.onHeld?.();
    }
  };
  const flush = (hear: InputSink, go: (run: () => void) => void): void => {
    flushing = true;
    const own: Error[] = [];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      try {
        if ('run' in next) go(next.run);
        else hear(next.out);
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        log.error('opened-replay-failed', { error: error.message });
        if ('out' in next) own.push(error);
      }
    }
    flushing = false;
    // The page that took this navigation hears that its own drawing failed.
    if (own[0] !== undefined) throw own[0];
  };
  const release = (): void => {
    if (released || live !== undefined) return;
    released = true;
    flush(() => undefined, (run) => recorder.handOn(run));
  };
  const recorder: OpenedRecorder = {
    sink,
    pending: () => queue.length > 0 || flushing,
    attached: () => !flushing && (live !== undefined || released),
    defer: (run) => { queue.push({ run }); },
    onHeld: undefined,
    onAttach: undefined,
    handOn: (run) => run(),
    opened: {
      page,
      external,
      failure: () => failure,
      attach: (next) => {
        log.debug('opened:attach', { held: queue.length });
        if (!released) recorder.onAttach?.();
        live = next;
        flush(next, (run) => run());
      },
      release,
      waiting: () => live === undefined && !released,
    },
  };
  return recorder;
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
  transport?: EventTransport;
  /** Answers the kernel's register ask with the host's reply, which the kernel reads for the host's topology. */
  registered: () => Promise<LegAnswer>;
  /** Hears every executed hop of every response the kernel produces (the verification timeline). */
  observer?: TransitionObserver;
  /** Hears each batch of hops the kernel traced. */
  onTraced?: (batch: HopBatch) => void;
  /** The GPU answerer installed into the kernel before its first dispatch; absent, a `gpu/` ask answers `unsupported`. */
  gpu?: Promise<KernelGpuHost | undefined>;
  /** The program, by its declared name, whose browser kv store (IndexedDB) answers the kernel's `kv/` host asks; absent, they answer `unavailable`. The viewer's locale is no part of the key. */
  kvStore?: { app: string };
  /** The clock the kernel's port runs on; absent, the page's. */
  clock?: KernelClock;
  /** This tab's client id, which addresses its live stream. */
  clientId: string;
  /** Reads the lazy programs the kernel asks for, as text, one answer per file; absent, the ask answers unreadable. */
  readLazy?: (files: readonly string[]) => Promise<LazyAnswer[]>;
  /** Keeps the kernel's trails where the next start reads them; absent, they last as long as the kernel. */
  keepTrails?: (trails: Record<string, TrailEntry[]>) => void;
  /** The kernel trapped (a panic aborted it): the owner fails the page and uses its module no more. */
  onTrap?: (error: Error) => void;
}

function parse<T>(text: string, decode: (value: JsonValue) => T): T {
  return decode(JSON.parse(text));
}

function listOf<T>(decode: (value: JsonValue) => T): (value: JsonValue) => T[] {
  return (value) => {
    if (!Array.isArray(value)) throw new Error('kernel wire: expected a list');
    return value.map(decode);
  };
}

const anyJson = (value: JsonValue): JsonValue => value;

const heldByKernel = new WeakMap<KernelInstance, HeldValues>();

function heldOf(k: KernelInstance): HeldValues {
  let held = heldByKernel.get(k);
  if (held === undefined) {
    held = new HeldValues(k, blobs);
    heldByKernel.set(k, held);
  }
  return held;
}

/** A kernel answer, its held render values (EXEC-DIST-16) read from this kernel's table; released ids go first. A blob it names is bound before the released ones go: one answer may paint a value and let go of it. */
function readAnswer<T>(k: KernelInstance, text: string, decode: (value: JsonValue) => T): T {
  return perfTime('kernel.decode', () => {
    const held = heldOf(k);
    held.release(k.heldReleased());
    const answer = held.read<JsonValue>(text);
    blobs.release(k.blobsReleased());
    return decode(answer);
  }, { bytes: text.length });
}

/** The completion route a kernel keeps on its Rust side: it reaches `deliver` weakly, since a strong route would be a
 *  cycle through the wasm boundary that holds the kernel, its program and its rows past the collector for good. */
function weakRoute(deliver: (json: string) => void): (json: string) => void {
  const route = new WeakRef(deliver);
  return (json) => route.deref()?.(json);
}

const EMPTY: EventResponse = { success: true, transitioned: false, states: {}, emittedEvents: [] };

/** Several responses one input painted, as the one outcome a view settles. */
function merged(responses: readonly EventResponse[]): EventResponse {
  const [first, ...rest] = responses;
  if (first === undefined) return EMPTY;
  let out: EventResponse = first;
  for (const next of rest) {
    out = {
      ...out,
      success: out.success && next.success,
      ...(next.error !== undefined ? { error: next.error } : {}),
      emittedEvents: [...out.emittedEvents, ...next.emittedEvents],
      clientEffectsByTrait: [...(out.clientEffectsByTrait ?? []), ...(next.clientEffectsByTrait ?? [])],
      effectResults: [...(out.effectResults ?? []), ...(next.effectResults ?? [])],
      rejections: [...(out.rejections ?? []), ...(next.rejections ?? [])],
      states: { ...out.states, ...next.states },
    };
  }
  return out;
}

/** What every client over one kernel shares: the port, and the painters of its unasked work. */
/** One open `program/live { kind: "trace" }` stream (EXEC-DIST-14). */
interface TraceStream {
  readonly traits: ReadonlySet<string>;
  readonly onItem: (item: JsonObject) => void;
  readonly options: TraceStreamOptions;
}

interface KernelShared {
  driver: PortDriver;
  /** The kernel's trace has one reader list whichever client opened a stream: a page change replaces the client, not the kernel. */
  traceStreams: Set<TraceStream>;
  framePainters: Set<(outcomes: ClientKernelOutcome[]) => void>;
  recorders: OpenedRecorder[];
  feedListeners: Set<(outcome: FeedOutcome) => void>;
  /** Each view's painter of what a live frame drew, as it lands. */
  feedPainters: Set<(effects: ClientEffectByTrait[]) => void>;
  /** Who hears a page the kernel opens on its own, and each trail a label changes. */
  openedListeners: Set<(opened: Opened) => void>;
  trailListeners: Set<(trail: Crumb[]) => void>;
  viewerListeners: Set<(path: string | undefined) => void>;
  noticeListeners: Set<(notice: UnansweredNotice | undefined) => void>;
  /** The newest client's store: a route change gives the page a new store over the same kernel. */
  store: CircuitStore;
  /** Move to a successor client's store, seeded with what the kernel holds now, so a trait that stays mounted keeps its state and rows. */
  adopt(store: CircuitStore): void;
  paint(response: EventResponse, openedBy: ClientIn['kind']): void;
  /** What the kernel was last told the views hold. */
  sent: { frames: boolean; feed: boolean };
  /** A stop is checked once the commit that may hand the views to a successor client is over. */
  stopCheck: boolean;
  /** Report what the views now hold. */
  reconcile(): void;
}

function movedTraits(item: JsonObject): string[] {
  const dispatch = item['dispatch'];
  const outcomes: JsonValue = dispatch !== undefined && dispatch !== null && isJsonObject(dispatch) ? (dispatch['outcomes'] ?? null) : null;
  if (!Array.isArray(outcomes)) return [];
  return outcomes.flatMap((o) => (o !== null && isJsonObject(o) && typeof o['trait'] === 'string' ? [o['trait']] : []));
}

/** Hand what the kernel recorded to its open streams: a dispatch to those that name a trait it moved, what the graphics card took to those that asked for cost. */
function publishTrace(k: KernelInstance, traceStreams: ReadonlySet<TraceStream>): void {
  if (traceStreams.size === 0) return;
  const views = parse(k.takeTraceViews(), anyJson);
  if (!Array.isArray(views)) return;
  for (const view of views) {
    if (view === null || !isJsonObject(view)) continue;
    const graphics = view['graphics'];
    if (graphics !== undefined && graphics !== null && isJsonObject(graphics)) {
      for (const stream of traceStreams) if (stream.options.cost) queueMicrotask(() => stream.onItem(graphics));
      continue;
    }
    const plain = view['plain'];
    if (plain === undefined || plain === null || !isJsonObject(plain)) continue;
    const measured = view['costed'];
    const costedItem = measured !== undefined && measured !== null && isJsonObject(measured) ? measured : plain;
    const steps = view['steps'];
    const moved = movedTraits(plain);
    for (const stream of traceStreams) {
      const chosen = stream.options.cost ? costedItem : plain;
      const dispatched = chosen['dispatch'];
      const item = stream.options.steps && Array.isArray(steps) && dispatched !== undefined && dispatched !== null && isJsonObject(dispatched)
        ? { ...chosen, dispatch: { ...dispatched, steps } }
        : chosen;
      if (moved.some((t) => stream.traits.has(t))) queueMicrotask(() => stream.onItem(item));
    }
  }
}

/** Tell the kernel what its open streams ask it to record; with none it records nothing. */
function switchTrace(k: KernelInstance, traceStreams: ReadonlySet<TraceStream>): void {
  const open = [...traceStreams];
  k.setTraceCost(open.some((stream) => stream.options.cost));
  k.setTraceSteps(open.some((stream) => stream.options.steps));
  k.setTraceOn(open.length > 0);
}

const sharedByKernel = new WeakMap<KernelInstance, KernelShared>();
/** The shared state of each kernel promise a client was made over: a successor client over the same kernel joins it at once. */
const sharedByInstance = new WeakMap<Promise<KernelInstance>, KernelShared>();

/** A kernel's browser kv ports, shared by every client over it, so one database has one lane. */
interface KvPorts {
  app: string;
  page: KvHostPort;
  session: KvHostPort;
}
const kvByInstance = new WeakMap<Promise<KernelInstance>, KvPorts>();
const streamsByInstance = new WeakMap<Promise<KernelInstance>, HostStreams>();

function kvPortsOf(instance: Promise<KernelInstance>, app: string): KvPorts {
  const known = kvByInstance.get(instance);
  if (known !== undefined && known.app === app) return known;
  const ports: KvPorts = {
    app,
    page: createKvWebPort({ app, locale: 'device' }),
    // The kept locale chooses the language, so it lives in the app's store that no locale owns.
    session: createKvWebPort({ app, locale: 'session' }),
  };
  kvByInstance.set(instance, ports);
  return ports;
}

function streamsOf(instance: Promise<KernelInstance>): HostStreams {
  let streams = streamsByInstance.get(instance);
  if (streams === undefined) {
    streams = hostStreams();
    streamsByInstance.set(instance, streams);
  }
  return streams;
}

/** Instances whose kernel trapped: nothing calls into them again. */
const trappedInstances = new WeakSet<Promise<KernelInstance>>();

/** Ends the streams `instance`'s host asks opened: its owner discarded it. */
export function closeInstanceStreams(instance: Promise<KernelInstance>): void {
  const streams = streamsByInstance.get(instance);
  if (streams !== undefined) closeHostStreams(streams);
}

export function createKernelClient(opts: KernelClientOptions): KernelClient {
  const { transport } = opts;
  const clock = opts.clock ?? pageClock;
  let loaded: KernelInstance | undefined;
  // No identity yet is pending; past that the kernel's `@user` is the viewer, and a failure to read it throws.
  const sessionViewer = viewerReader(() => (loaded?.sessionIdentity() === undefined ? undefined : loaded.sessionViewer()));
  const configs = new Map<string, TraitConfig>();
  const kvPorts = opts.kvStore === undefined ? undefined : kvPortsOf(opts.instance, opts.kvStore.app);
  const streams = streamsOf(opts.instance);
  const { onTrap } = opts;

  const host = (): PortHost => ({
    now: () => clock.now(),
    wakeAfter: (inMs, fire) => clock.wakeAfter(inMs, fire),
    wakeAtPicture: (fire) => clock.wakeAtPicture(fire),
    registered: opts.registered,
    post: (orbital, leg) => {
      if (transport === undefined) return Promise.resolve({ kind: 'unreachable', message: `no transport reaches ${orbital}` });
      return transport.post(orbital, leg);
    },
    feeds: transport?.openFeed !== undefined,
    openFeed: (since, sink) => {
      if (transport?.openFeed === undefined) {
        sink.closed(true);
        return () => undefined;
      }
      return transport.openFeed(since, { clientId: opts.clientId }, sink);
    },
    keepIdentity: (identity) => {
      if (kvPorts !== undefined) keepIdentity(kvPorts.page, identity).catch((err: Error) => log.warn('keep-identity-failed', { error: err.message }));
    },
    keepTrails: (trails) => opts.keepTrails?.(trails),
    readLazy: (files) => opts.readLazy?.(files) ?? Promise.resolve(files.map((file): LazyAnswer => ({ kind: 'unreadable', message: `no reader for the lazy program ${file}` }))),
    keepLocale: (locale) => {
      if (kvPorts !== undefined) keepLocale(kvPorts.session, locale).catch((err: Error) => log.warn('keep-locale-failed', { error: err.message }));
    },
  });

  const shareOf = (k: KernelInstance): KernelShared => {
    const known = sharedByKernel.get(k);
    if (known !== undefined) {
      known.driver.host = host();
      known.driver.tracedSink = opts.onTraced;
      known.adopt(opts.store);
      return known;
    }
    const presence: PushPresence | undefined = typeof document === 'undefined' ? undefined : pagePresence(document, window);
    const framePainters = new Set<(outcomes: ClientKernelOutcome[]) => void>();
    const feedListeners = new Set<(outcome: FeedOutcome) => void>();
    const feedPainters = new Set<(effects: ClientEffectByTrait[]) => void>();
    const framesSince = (since: number): FrameDelta => readAnswer(k, k.framesSince(since), decodeFrameDelta);
    const frameAdmits: FrameAdmits = (painted, delta) => {
      const answer = k.frameAdmits(JSON.stringify(painted), JSON.stringify({ ...delta, ops: delta.ops.slice(0, 1) }));
      if (answer === 'applied' || answer === 'stale' || answer === 'gap') return answer;
      throw new Error(`kernel: frameAdmits answered ${answer}`);
    };
    const outputs = reportOutputs(getTraitPresence(), (trait, output) => { shared.driver.send({ kind: 'shown', trait, output }); });
    const holding = () => ({ frames: framePainters.size > 0, feed: feedListeners.size > 0 && shared.driver.host.feeds });
    const report = (next: { frames: boolean; feed: boolean }): void => {
      if (next.frames === shared.sent.frames && next.feed === shared.sent.feed) return;
      if (next.frames !== shared.sent.frames) outputs.report(next.frames);
      shared.sent = next;
      shared.driver.send({ kind: 'views', ...next });
    };
    const traceStreams = new Set<TraceStream>();
    const shared: KernelShared = {
      traceStreams,
      framePainters,
      recorders: [],
      feedListeners,
      feedPainters,
      openedListeners: new Set(),
      trailListeners: new Set(),
      viewerListeners: new Set(),
      noticeListeners: new Set(),
      store: opts.store,
      adopt: (store) => {
        if (shared.store === store) return;
        shared.store = store;
        store.states.readFrom((trait, entity) => k.getState(trait, entity));
        store.followNewKernel(frameAdmits);
        store.applyFrames(framesSince(0));
        store.notify();
      },
      paint: (response, openedBy) => {
        traceResponse(opts.observer, response, openedBy);
        paintResponse(shared.store, framesSince, response);
        shared.store.notify();
      },
      sent: { frames: true, feed: false },
      stopCheck: false,
      reconcile: () => {
        const held = holding();
        const rising = { frames: shared.sent.frames || held.frames, feed: shared.sent.feed || held.feed };
        report(rising);
        if (rising.frames === held.frames && rising.feed === held.feed) return;
        // A page change replaces its client in one commit: the old client lets go before the new one holds on, so a
        // stop waits for the commit to end and the stream and the ticks run on through the hand-over (EXEC-DIST-9).
        if (shared.stopCheck) return;
        shared.stopCheck = true;
        queueMicrotask(() => {
          shared.stopCheck = false;
          report(holding());
        });
      },
      driver: new PortDriver(onTrap === undefined ? k : trapGuarded(k, (error) => { trappedInstances.add(opts.instance); closeHostStreams(streams); onTrap(error); }), host(), (text) => readAnswer(k, text, listOf(decodeClientOut)), {
        unclaimed: (out) => {
          log.debug('port:unclaimed', { kind: out.kind, input: out.input, ...(out.kind === 'folded' ? { paints: paintsOf(out.response), states: statesOf(out.response) } : {}) });
          if (out.kind === 'folded' || out.kind === 'done') log.error('port-output-unclaimed', { kind: out.kind, input: out.input });
          if (out.kind === 'failed') log.error('port-input-failed', { input: out.input, ...(out.orbital !== undefined ? { orbital: out.orbital } : {}), message: out.message });
          if (out.kind === 'viewerChanged') publishViewer(shared, out.path);
          publishNotice(shared, out);
        },
        drained: () => publishTrace(k, traceStreams),
      }),
    };
    opts.store.states.readFrom((trait, entity) => k.getState(trait, entity));
    opts.store.followNewKernel(frameAdmits);
    presence?.onChange((leaving) => shared.driver.send({ kind: 'presence', away: leaving || presence.away(), leaving }));
    shared.driver.wakeSink = () => frameSink(shared, 'hybridClientOnly', 'wake');
    shared.driver.feedSink = () => feedSink(shared);
    shared.driver.watchSink = outputs.watch;
    shared.driver.noticeClearedSink = () => {
      for (const listener of shared.noticeListeners) listener(undefined);
    };
    shared.driver.tracedSink = opts.onTraced;
    shared.driver.pageSink = () => {
      const recorder = openedRecorder();
      if (shared.openedListeners.size > 0) track(shared, recorder);
      for (const listener of shared.openedListeners) listener(recorder.opened);
      return recorder.sink;
    };
    sharedByKernel.set(k, shared);
    if (presence?.away()) shared.driver.send({ kind: 'presence', away: true, leaving: false });
    shared.reconcile();
    return shared;
  };

  const publishViewer = (shared: KernelShared, path: string | undefined): void => {
    for (const listener of shared.viewerListeners) listener(path);
  };

  const publishNotice = (shared: KernelShared, out: InputOut): void => {
    if (out.kind !== 'failed' || out.notice === undefined) return;
    for (const listener of shared.noticeListeners) listener(out.notice);
  };

  /** A navigation's sink, its viewer changes told to whoever hears them, never held for a page. */
  const viewerSink = (shared: KernelShared, next: InputSink): InputSink => (out) => {
    if (out.kind === 'viewerChanged') publishViewer(shared, out.path);
    else next(out);
  };

  /** Frames wait behind `recorder` until a page attaches it; attaching it ends the wait behind every older one. */
  const track = (shared: KernelShared, recorder: OpenedRecorder): void => {
    const older = (): OpenedRecorder[] => {
      const place = shared.recorders.indexOf(recorder);
      return place === -1 ? [...shared.recorders] : shared.recorders.slice(0, place);
    };
    recorder.onHeld = () => {
      if (!shared.recorders.includes(recorder)) shared.recorders.push(recorder);
    };
    recorder.onAttach = () => {
      for (const earlier of older()) earlier.opened.release();
    };
    recorder.handOn = (run) => {
      const behind = older().reverse().find((earlier) => earlier.pending());
      if (behind === undefined) run();
      else behind.defer(run);
    };
  };

  /** `sink`, hearing its outs in the order the kernel made them: behind an opened page's mount until a page took it. */
  const inKernelOrder = (shared: KernelShared, sink: InputSink): InputSink => (out) => {
    shared.recorders = shared.recorders.filter((recorder) => !recorder.attached());
    const behind = [...shared.recorders].reverse().find((recorder) => recorder.pending());
    if (behind === undefined) sink(out);
    else behind.defer(() => sink(out));
  };

  /** The sink of unasked work a view paints as frames: a tick, a GPU completion. */
  const frameSink = (shared: KernelShared, mode: DispatchMode, openedBy: ClientIn['kind']): InputSink =>
    inKernelOrder(shared, (out) => paintFrame(shared, mode, openedBy, out));

  const paintFrame = (shared: KernelShared, mode: DispatchMode, openedBy: ClientIn['kind'], out: InputOut): void => {
    const responses = out.kind === 'local' ? out.responses : out.kind === 'folded' ? [out.response] : out.kind === 'done' ? out.responses : [];
    if (out.kind === 'failed') {
      publishNotice(shared, out);
      log.error('kernel-frame-failed', { ...(out.orbital !== undefined ? { orbital: out.orbital } : {}), error: out.message });
      return;
    }
    if (responses.length === 0) return;
    for (const response of responses) log.debug('frame:paint', { kind: out.kind, paints: paintsOf(response), states: statesOf(response) });
    for (const response of responses) shared.paint(response, openedBy);
    const outcomes = responses.map((response): ClientKernelOutcome => ({ response, mode }));
    for (const onFrame of shared.framePainters) onFrame(outcomes);
  };

  const feedSink = (shared: KernelShared): InputSink => {
    const painted: EventResponse[] = [];
    const paint = (response: EventResponse): void => {
      shared.paint(response, 'feedFrame');
      painted.push(response);
      for (const onServer of shared.feedPainters) onServer(response.clientEffectsByTrait ?? []);
    };
    return inKernelOrder(shared, (out) => {
      if (out.kind === 'failed') {
        publishNotice(shared, out);
        log.warn('feed-frame-failed', { ...(out.orbital !== undefined ? { orbital: out.orbital } : {}), error: out.message });
        if (out.item === undefined) return;
        const failure: FeedOutcome = { response: merged(painted), rejections: [], item: out.item, error: out.message };
        for (const listener of shared.feedListeners) listener(failure);
        return;
      }
      if (out.kind === 'folded') {
        log.debug('feed:folded', { paints: paintsOf(out.response), states: statesOf(out.response) });
        paint(out.response);
        return;
      }
      if (out.kind !== 'done') return;
      for (const response of out.responses) log.debug('feed:done', { paints: paintsOf(response), states: statesOf(response) });
      for (const response of out.responses) paint(response);
      reportRejections(out.rejections);
      if (painted.length === 0 && out.rejections.length === 0 && out.item === undefined) return;
      const outcome: FeedOutcome = { response: merged(painted), rejections: out.rejections, ...(out.item !== undefined ? { item: out.item } : {}) };
      for (const listener of shared.feedListeners) listener(outcome);
    });
  };

  let gpuCompletion: ((json: string) => void) | undefined;
  const ready = Promise.all([opts.instance, opts.gpu]).then(([k, gpu]) => {
    loaded = k;
    const fresh = !sharedByKernel.has(k);
    const shared = shareOf(k);
    sharedByInstance.set(opts.instance, shared);
    if (fresh || opts.observer !== undefined) k.setObservesTransitions(opts.observer !== undefined);
    if (!fresh) return { k, shared };
    if (kvPorts !== undefined) {
      // An unreadable store is the kernel's to decide, so it goes in raw, never as nothing kept.
      // The kernel holds the page until the answer or its own deadline (G-CROSS-1302): nothing here waits on the store.
      const heard: InputSink = (out) => {
        if (out.kind === 'failed') log.error('kept-store-failed', { error: out.message });
      };
      shared.driver.send({ kind: 'keptPending' }, heard);
      readKept(kvPorts.page, kvPorts.session)
        .catch((err: Error) => ({ unread: err.message }))
        .then((kept) => shared.driver.send({ kind: 'kept', ...kept }, heard))
        .catch((err: Error) => log.error('kept-store-failed', { error: err.message }));
    }
    if (gpu !== undefined) {
      gpuCompletion = (json) => {
        const completion = decodeHeldCompletion(json);
        if (completion === null) return;
        shared.driver.send({
          kind: 'dispatchHeld',
          trait: completion.traitName,
          event: completion.event,
          held: completion.heldPayload,
          ...(completion.entityId !== undefined ? { entityId: completion.entityId } : {}),
        }, frameSink(shared, 'hybridClientOnly', 'dispatchHeld'));
      };
      k.installGpu(gpu, weakRoute(gpuCompletion));
    }
    return { k, shared };
  });
  // The load failure reaches every call that awaits `ready`; a client nothing dispatches through stays quiet.
  ready.catch(() => undefined);

  /** What a failed input rejects with: a refused leg is the host's status and body, anything else its message. */
  const failedError = (failed: Extract<ClientOut, { kind: 'failed' }>): Error => {
    const error = failed.cause?.kind === 'refused' ? new TransportStatusError(failed.cause.status, failed.cause.body) : new Error(failed.message);
    if (failed.notice !== undefined) unansweredErrors.add(error);
    return error;
  };

  /** Post `message` and settle once its input is `done`; `failed` rejects with what `failure` makes of it. */
  const settle = <T>(
    shared: KernelShared,
    message: ClientIn,
    hear: (out: InputOut) => void,
    finish: (done: Extract<ClientOut, { kind: 'done' }>) => T,
    failure: (failed: Extract<ClientOut, { kind: 'failed' }>) => Error = failedError,
  ): Promise<T> => new Promise<T>((resolve, reject) => {
    shared.driver.send(message, inKernelOrder(shared, (out) => {
      if (out.kind === 'failed') {
        publishNotice(shared, out);
        reject(failure(out));
        return;
      }
      hear(out);
      if (out.kind === 'done') resolve(finish(out));
    }));
  });

  /** Run `join` on the kernel's shared state: at once when a client over the same kernel already made it, else once it loads. */
  const whenShared = (join: (shared: KernelShared) => void, failed: string): void => {
    const known = sharedByInstance.get(opts.instance);
    if (known !== undefined) {
      known.driver.host = host();
      known.driver.tracedSink = opts.onTraced;
      known.adopt(opts.store);
      join(known);
      return;
    }
    ready.then(({ shared }) => join(shared)).catch((error: Error) => log.error(failed, { error: error.message }));
  };

  /** A mount's outs, wherever they come from: what each seed painted, then each answered leg, settled at its last. */
  const mountInput = (shared: KernelShared, hooks: MountHooks | undefined, attach: (sink: InputSink) => void): Promise<MountOutcome> => {
    let mounted: MountedSeed[] = [];
    const served: EventResponse[] = [];
    let folds = 0;
    let awaiting: AwaitingTrait[] = [];
    const release = (): void => shared.store.awaiting.end(awaiting.map((a) => a.trait));
    return new Promise<MountOutcome>((resolve, reject) => {
      attach((out) => {
        if (out.kind === 'failed') {
          release();
          publishNotice(shared, out);
          const original = failedError(out);
          reject(out.trait !== undefined && out.event !== undefined ? new TraitMountError(out.trait, out.event, original) : original);
          return;
        }
        if (out.kind === 'mounted') {
          mounted = out.seeds;
          for (const seed of mounted) shared.paint(seed.response, 'mount');
          awaiting = out.awaiting;
          shared.store.awaiting.begin(awaiting);
          for (const seed of mounted) hooks?.onLocal?.(seed.trait, seed.response);
        } else if (out.kind === 'awaiting') {
          awaiting = [...awaiting, ...out.awaiting];
          shared.store.awaiting.begin(out.awaiting);
        } else if (out.kind === 'folded') {
          folds += 1;
          log.debug('mount:folded', { input: out.input, paints: paintsOf(out.response), states: statesOf(out.response) });
          shared.paint(out.response, 'mount');
          served.push(out.response);
          hooks?.onServer?.(out.response.clientEffectsByTrait ?? []);
        } else if (out.kind === 'done') {
          for (const response of out.responses) {
            shared.paint(response, 'mount');
            hooks?.onServer?.(response.clientEffectsByTrait ?? []);
          }
          served.push(...out.responses);
          release();
          const answered = merged(served);
          reportRejections(out.rejections);
          resolve({
            seeds: mounted.map((seed) => ({ trait: seed.trait, event: seed.event, mode: seed.mode, local: seed.response })),
            // Each leg the mount posted is answered with one fold.
            posted: folds > 0,
            success: answered.success,
            ...(answered.error !== undefined ? { error: answered.error } : {}),
            rejections: out.rejections,
            serverEffects: { clientEffectsByTrait: answered.clientEffectsByTrait ?? [] },
            emittedEvents: answered.emittedEvents,
          });
        }
      });
    });
  };

  const trailSink = (shared: KernelShared): InputSink => (out) => {
    if (out.kind !== 'trail') return;
    for (const listener of shared.trailListeners) listener(out.trail);
  };

  const clientSerial = nextClientSerial++;
  let enteredKey: string | undefined;

  const client: KernelClient = {
    store: opts.store,
    dispatch: async (request, hooks) => {
      const traitName = request.targetTrait;
      if (traitName === undefined) throw new Error('dispatch requires request.targetTrait (the seed trait)');
      const { k, shared } = await ready;
      const mode = parse(k.dispatchMode(traitName), decodeDispatchMode);
      const painted: EventResponse[] = [];
      const served: EventResponse[] = [];
      let awaiting: AwaitingTrait[] = [];
      const release = (): void => shared.store.awaiting.end(awaiting.map((a) => a.trait));
      try {
        return await settle<ClientKernelOutcome>(shared, {
          kind: 'dispatch',
          trait: traitName,
          event: request.event,
          ...(request.entityId !== undefined ? { entityId: request.entityId } : {}),
          ...(request.payload !== undefined ? { payload: request.payload } : {}),
        }, (out) => {
          if (out.kind === 'local') {
            for (const response of out.responses) log.debug('dispatch:local', { trait: traitName, event: request.event, paints: paintsOf(response), states: statesOf(response) });
            for (const response of out.responses) shared.paint(response, 'dispatch');
            painted.push(...out.responses);
            awaiting = out.awaiting;
            shared.store.awaiting.begin(awaiting);
            for (const response of out.responses) hooks?.onLocal?.(response);
          } else if (out.kind === 'awaiting') {
            // A stateful host awaits more traits than both topologies do: named once register answers.
            awaiting = [...awaiting, ...out.awaiting];
            shared.store.awaiting.begin(out.awaiting);
          } else if (out.kind === 'folded') {
            log.debug('dispatch:folded', { input: out.input, trait: traitName, paints: paintsOf(out.response), states: statesOf(out.response) });
            shared.paint(out.response, 'dispatch');
            served.push(out.response);
            hooks?.onServer?.(out.response.clientEffectsByTrait ?? []);
          } else if (out.kind === 'done') {
            for (const response of out.responses) {
              shared.paint(response, 'dispatch');
              hooks?.onServer?.(response.clientEffectsByTrait ?? []);
            }
            served.push(...out.responses);
          }
        }, () => {
          const response = merged([...painted, ...served]);
          const serverEffects = { clientEffectsByTrait: served.flatMap((r) => r.clientEffectsByTrait ?? []) };
          if (hooks?.onLocal === undefined) return { response, mode, ...(hooks?.onServer !== undefined ? { serverPainted: true } : {}) };
          return { response, mode, localPainted: true, serverEffects, ...(hooks.onServer !== undefined ? { serverPainted: true } : {}) };
        });
      } finally {
        release();
      }
    },
    dispatchMount: async (seeds, hooks?: MountHooks, base?: MountBase): Promise<MountOutcome> => {
      const { shared } = await ready;
      const baseRequest = base ?? {};
      return mountInput(shared, hooks, (sink) => shared.driver.send({
        kind: 'mount',
        seeds: [...seeds],
        ...(baseRequest.route !== undefined ? { route: baseRequest.route } : {}),
        ...(baseRequest.crumb !== undefined ? { crumb: baseRequest.crumb } : {}),
        ...(baseRequest.payload !== undefined ? { payload: baseRequest.payload } : {}),
      }, inKernelOrder(shared, sink)));
    },
    open: (message) => {
      const recorder = openedRecorder();
      const { sink } = recorder;
      ready.then(({ shared }) => {
        track(shared, recorder);
        shared.driver.send(message, viewerSink(shared, sink));
      }).catch((error: Error) => sink({ kind: 'failed', input: -1, message: error.message }));
      return recorder.opened;
    },
    mountOpened: async (opened, hooks) => {
      const { shared } = await ready;
      return mountInput(shared, hooks, (sink) => opened.attach(sink));
    },
    onOpened: (listener) => {
      let stopped = false;
      let joined: KernelShared | undefined;
      whenShared((shared) => {
        if (stopped) return;
        joined = shared;
        shared.openedListeners.add(listener);
      }, 'opened-listen-failed');
      return () => {
        stopped = true;
        joined?.openedListeners.delete(listener);
      };
    },
    navLabel: (label) => {
      void ready.then(({ shared }) => shared.driver.send({ kind: 'navLabel', label }, trailSink(shared))).catch((error: Error) => log.error('nav-label-failed', { error: error.message }));
    },
    navItems: (items) => {
      void ready.then(({ shared }) => shared.driver.send({ kind: 'navItems', items: [...items] }, trailSink(shared))).catch((error: Error) => log.error('nav-items-failed', { error: error.message }));
    },
    prefetch: (path) => {
      void ready.then(({ shared }) => shared.driver.send({ kind: 'prefetch', path }, () => undefined)).catch((error: Error) => log.error('prefetch-failed', { path, error: error.message }));
    },
    // The kernel asks only what the asking orbital's `kv` grant covers (EXEC-DIST-13), so the store answers every ask it is handed.
    hostAsker: () => ({ kv: kvPorts === undefined ? undefined : kvHostAction(kvPorts.page), streams }),
    hostAsked: (op, succeeded) => {
      void ready.then(({ shared }) => shared.driver.send({ kind: 'hostAsked', op, succeeded }, () => undefined)).catch((error: Error) => log.error('host-asked-failed', { op, error: error.message }));
    },
    onTrail: (listener) => {
      let stopped = false;
      let joined: KernelShared | undefined;
      whenShared((shared) => {
        if (stopped) return;
        joined = shared;
        shared.trailListeners.add(listener);
      }, 'trail-listen-failed');
      return () => {
        stopped = true;
        joined?.trailListeners.delete(listener);
      };
    },
    onUnanswered: (listener) => {
      let stopped = false;
      let joined: KernelShared | undefined;
      whenShared((shared) => {
        if (stopped) return;
        joined = shared;
        shared.noticeListeners.add(listener);
      }, 'notice-listen-failed');
      return () => {
        stopped = true;
        joined?.noticeListeners.delete(listener);
      };
    },
    onViewerChanged: (listener) => {
      let stopped = false;
      let joined: KernelShared | undefined;
      whenShared((shared) => {
        if (stopped) return;
        joined = shared;
        shared.viewerListeners.add(listener);
      }, 'viewer-listen-failed');
      return () => {
        stopped = true;
        joined?.viewerListeners.delete(listener);
      };
    },
    routeMounts: async (routePath) => parse((await ready).k.routeMounts(routePath), listOf(decodeMountSeed)),
    pageCircuit: async (page, route) => parse((await ready).k.pageCircuit(page, route), decodePageCircuit),
    enter: async (routePath, mountKey, traits) => {
      const key = `${clientSerial}\u0000${mountKey}`;
      enteredKey = key;
      const { shared } = await ready;
      return new Promise<PageEntry>((resolve, reject) => {
        shared.driver.send({
          kind: 'enter',
          mountKey: key,
          traits: [...traits],
          ...(routePath !== undefined ? { route: routePath } : {}),
        }, (out) => {
          if (out.kind === 'entered') resolve({ seeds: out.seeds, left: out.left });
          else if (out.kind === 'failed') reject(new Error(out.message));
        });
      });
    },
    leave: async () => {
      const { shared } = await ready;
      // The kernel may be the program's, shared with the page that entered after this one: only this client's page leaves.
      await settle<void>(shared, { kind: 'leave', ...(enteredKey !== undefined ? { mountKey: enteredKey } : {}) }, () => undefined, () => undefined);
    },
    emit: async (emitted, onResponse) => {
      const { shared } = await ready;
      const hand = (response: EventResponse): void => {
        shared.paint(response, 'emit');
        onResponse(response);
      };
      await settle<void>(shared, {
        kind: 'emit',
        event: emitted.event,
        ...(emitted.payload !== undefined ? { payload: emitted.payload } : {}),
        ...(emitted.source !== undefined ? { source: emitted.source } : {}),
      }, (out) => {
        if (out.kind === 'folded') hand(out.response);
        else if (out.kind === 'done') for (const response of out.responses) hand(response);
      }, () => undefined);
    },
    viewerLocale: async (locale) => {
      const { shared } = await ready;
      await settle<void>(shared, { kind: 'viewerLocale', ...(locale !== undefined ? { locale } : {}) }, () => undefined, () => undefined);
    },
    startFrames: (onFrame) => {
      let stopped = false;
      let joined: KernelShared | undefined;
      whenShared((shared) => {
        if (stopped) return;
        joined = shared;
        shared.framePainters.add(onFrame);
        shared.reconcile();
      }, 'kernel-frame-failed');
      return () => {
        stopped = true;
        if (joined === undefined) return;
        joined.framePainters.delete(onFrame);
        joined.reconcile();
      };
    },
    feed: (onFolded, onServer) => {
      let stopped = false;
      let joined: KernelShared | undefined;
      whenShared((shared) => {
        if (stopped) return;
        joined = shared;
        shared.feedListeners.add(onFolded);
        shared.feedPainters.add(onServer);
        shared.reconcile();
      }, 'feed-start-failed');
      return () => {
        stopped = true;
        if (joined === undefined) return;
        joined.feedListeners.delete(onFolded);
        joined.feedPainters.delete(onServer);
        joined.reconcile();
      };
    },
    traceStream: (traits, onItem, options) => {
      const stream: TraceStream = { traits: new Set(traits), onItem, options };
      let stopped = false;
      let joined: { k: KernelInstance; shared: KernelShared } | undefined;
      void ready.then(({ k, shared }) => {
        if (stopped) return;
        joined = { k, shared };
        shared.traceStreams.add(stream);
        switchTrace(k, shared.traceStreams);
      }).catch((error: Error) => log.error('trace-stream-failed', { error: error.message }));
      return () => {
        stopped = true;
        if (joined === undefined || !joined.shared.traceStreams.delete(stream)) return;
        if (!trappedInstances.has(opts.instance)) switchTrace(joined.k, joined.shared.traceStreams);
      };
    },
    traitState: (traitName) => loaded?.getState(traitName),
    sessionTheme: () => loaded?.sessionTheme(),
    sessionLocale: () => loaded?.sessionLocale(),
    sessionViewer,
    traitConfig: (traitName) => {
      if (loaded === undefined) return undefined;
      const held = configs.get(traitName);
      if (held !== undefined) return held;
      const config: TraitConfig = decodeTraitConfigWire(JSON.parse(loaded.traitConfig(traitName)));
      configs.set(traitName, config);
      return config;
    },
    traitSurface: (traitName) => (loaded === undefined ? undefined : parse(loaded.contractQuery(JSON.stringify({ kind: 'traitSurface', trait: traitName })), decodeTraitSurface)),
  };
  return client;
}
