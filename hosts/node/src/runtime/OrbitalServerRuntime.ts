/**
 * OrbitalServerRuntime: the Node host that runs a registered program on the kernel. It answers the kernel's asks
 * (rows, services, secrets, `os` through the given os host, live streams), drives its ticks and mounts; it serves no
 * HTTP routes (a served program composes std-http-server for that).
 *
 * @packageDocumentation
 */

// Type-only: the VALUE is loaded lazily inside `withRegistrationMutation`
// via dynamic import — same keep-it-out-of-the-browser-bundle idiom as
// `@almadar/server` below.
import type { AsyncLocalStorage as BracketAsyncLocalStorage } from "node:async_hooks";
import { EventBus } from "@almadar/shell-runtime";
import { eventRouteKey } from "@almadar/shell-runtime";
import { evaluateOnKernel, kernelRequest } from "@almadar/shell-runtime";
import { toPayloadValue } from "@almadar/core";
import { createLogger } from '@almadar/logger';
import type { createProgramHandlers as CreateProgramHandlersFn } from "../program/createProgramHandlers.js";
import { refusalOf } from "./kernelRefusal.js";
import { WakeClock } from "../wake-clock.js";


const effectLog = createLogger("almadar:runtime:effects");
const busLog = createLogger("almadar:runtime:bus");
// Render-ui-side observability for the runtime path. Lit up via
// `ALMADAR_DEBUG=almadar:runtime:render-ui` (or `localStorage.ALMADAR_DEBUG`
// in the browser). Tracks every render-ui clientEffect push so we can tell
// when the runtime re-fires `render-ui` for the modal slot during a typing
// session — the suspected reason form fields snap back to pre-fill on the
// runtime path while the compiled path holds them stable.
const renderLog = createLogger("almadar:runtime:render-ui");
// Gap #11 (Almadar_Std_Verification.md): cross-orbital cascade tracing.
// Logs per processOrbitalEvent entry and per emit so the runtime-verify
// console capture shows which orbital's traits actually fired during a
// dispatch. Pairs with the UI-side `almadar:runtime:cross-orbital` channel
// in OrbPreview / ServerBridge / SlotsContext.
const xOrbitalLog = createLogger("almadar:runtime:cross-orbital");
const persistLog = createLogger("almadar:runtime:persist");

const registerLog = createLogger("almadar:runtime:register");

import type { TraitState } from "@almadar/shell-runtime";
import type {
  EffectHandlers,
  EventPayload,
  EvaluationContextExtensions,
} from "@almadar/shell-runtime";
import type {
  OrbitalSchema,
  OrbitalDefinition,
  BusEventSource,
  UserContext,
  ServiceHostPorts,
  DispatchRequestOutcome,
  EventStreamItem,
} from "@almadar/core";
import { RowSetRefSchema, type EmittedEvent, type RowQueryPage } from "@almadar/core";

// Single upstream owner (`@almadar/core`'s `types/bus.ts`) — both execution
// paths (this runtime and orbital-shell-typescript's generated handlers,
// mirrored 1:1 in orbital-core) carry the same wire shapes, so they cannot
// drift. Re-exported here so every existing importer of these names from
// `@almadar/runtime` keeps working unchanged.
export type {
  EventRequest,
  EventResponse,
  ClientEffectTuple,
  ClientRenderUITuple,
  ClientNavigateTuple,
  ClientNavigateBackTuple,
  TransitionRejection,
} from "@almadar/core";
import { inlineTraitRefs, installKernelEvaluator } from "@almadar/core";
import type {
  EventRequest,
  EventResponse,
  ClientEffectTuple,
  ExternalInput,
  ExternalInputRequest,
  InboundAnswer,
  InboundDelivery,
} from "@almadar/core";
import type { LiveBroadcastItem, ProgramSurface, TraitSurface } from "@almadar/core/kernel-wire";
import { decodeEventRequest, decodeEventResponse } from "@almadar/core/kernel-wire";
import { dispatchInbound, InboundWaits } from "@almadar/shell-runtime";
import { orbitalInlineEntities } from "@almadar/core";
import { defaultCallService } from "@almadar/shell-runtime";
import { KernelEngine, type KernelHostPorts, type KernelHostRan, type KernelLiveDispatch, type KernelLiveItem, type KernelReleased, type KernelRequestCaller } from "@almadar/shell-runtime";
import { nativeOsHost } from "../os-native.js";
import { kernelEventRequestParser, kernelOsCompletions, kernelOsGrants, kernelOsTls, type OsGrantPort, type OsHostPort } from "@almadar/shell-runtime";
import { createSecretPorts, createSecretStore, InFlightCalls, type SecretPorts, type SecretPortsOptions, type KernelModule } from "@almadar/shell-runtime";
import { installNodeHostPorts } from "../host-ports.js";
import { nativeMemoryOf } from "../kernel-loader.js";
import { createNodeTokenPost } from "../token-post.js";
import { bindDeclaredCollections } from "@almadar/shell-runtime";
// Node-detection helper. Used to guard call sites of express, fs/path/net,
// and child_process — those modules are stubbed by the package.json `browser`
// field in browser bundles, so calling them would crash. Browser consumers
// (e.g. `<BrowserPlayground>` from @almadar/ui) skip these
// paths entirely.
function isNodeEnv(): boolean {
  return typeof process !== "undefined" && Boolean(process.versions?.node);
}

// ============================================================================
// Types
// ============================================================================

// Uses OrbitalSchema, OrbitalDefinition, Trait from @almadar/core directly.
// No redundant runtime-specific types.

/** @deprecated Use OrbitalSchema from @almadar/core */
export type RuntimeOrbitalSchema = OrbitalSchema;
/** @deprecated Use OrbitalDefinition from @almadar/core */
export type RuntimeOrbital = OrbitalDefinition;


/**
 * Incremental-push item streamed to an SSE client mid-dispatch (an emitted
 * event or a client effect), before the response resolves.
 */
export type PushItem =
  | { type: 'event'; data: { event: string; payload?: EventPayload; source?: BusEventSource }; timestamp?: number }
  | { type: 'effect'; data: ClientEffectTuple; timestamp?: number }
  | { type: 'error'; data: { message: string }; timestamp?: number };

/**
 * Registered orbital with runtime state
 */
export interface RegisteredOrbital {
  schema: OrbitalDefinition;
}

// `EventRequest` — event sent from client to server — is owned by
// `@almadar/core` (re-exported above).

/** One item the kernel pushes live: the kernel's wire type. */
export type { LiveBroadcastItem };

/**
 * The result of a dispatch the host ran on its own — a follow-on step's `call-service`
 * outcome, run after the request that started the call had answered — for the tab that
 * asked (`originClientId`). Handed to the host-dispatch sink (`setHostDispatchSink`).
 */
export interface HostDispatchItem {
  orbitalName: string;
  request: EventRequest;
  response: EventResponse;
  originClientId?: string;
}

// `EventResponse` — response from event processing — is owned by
// `@almadar/core` (re-exported above).

/**
 * Loader configuration for resolving `uses` imports
 */
export interface LoaderConfig {
  /** Where `orb` resolves a registered program's imports from, when no `programHost` names it. */
  basePath: string;
}

/**
 * Runtime configuration
 */
export interface OrbitalServerRuntimeConfig {
  /** Enable debug logging */
  debug?: boolean;
  /**
   * Snapshot cadence (ms) for relaying tick-stamped broadcasts to other
   * clients — newest-per-(client, orbital, event) wins between flushes
   * (T6, docs/Almadar_Tick_Loop.md §3a). Default 50 (≈20Hz).
   */
  tickRelayIntervalMs?: number;
  /** Custom effect handlers (for integrating with your data layer) */
  effectHandlers?: Partial<EffectHandlers>;
  /** Persistence adapter for entity data */
  persistence?: PersistenceAdapter;
  /** Where a registered program with imports is resolved from (`orb resolve`). */
  loaderConfig?: LoaderConfig;
  /**
   * Additional fields to spread onto every EvaluationContext.
   * Use this to inject module contexts (e.g., { agent: AgentContext }).
   * The evaluator dispatches agent/* operators to ctx.agent.
   */
  contextExtensions?: EvaluationContextExtensions;
  /**
   * The program host behind behavior/catalog|describe|source and
   * program/read|print|eval: the project root `orb` runs from. Absent means
   * those effects fail explicitly ("no program host configured").
   */
  programHost?: { cwd: string; orbBin?: string };
  /**
   * The initialised `@almadar/kernel` module that decides execution and whose I/O this runtime answers with its
   * persistence, service and program-host adapters. Absent, the runtime loads the installed `@almadar/kernel` itself
   * (`loadInstalledKernel`) when a program is first registered.
   */
  kernel?: KernelModule;
  /**
   * What the kernel's secret, random and credential asks run on: optionally the secret store, the CSPRNG and the
   * credential administration port. Absent, those asks fail as unavailable.
   */
  secretPorts?: SecretPortsOptions;
  /**
   * Builds the `os` host of the kernel engine from the grant port backed by the kernel. Absent, the native add-on's `OsHost` answers (`orbital-core`'s `os_host`, in Rust); a wasm kernel has none and answers every `os` ask `unsupported`.
   */
  osHost?: (grants: OsGrantPort) => OsHostPort;
  /** The clock the kernel's `clock` ask is answered from, in epoch milliseconds; absent, the system clock. */
  clock?: () => number;
}

/**
 * Adapter for persisting entity data
 */
import type { PersistenceAdapter, RowSetRef } from '@almadar/core';

// ============================================================================
// OrbitalServerRuntime
// ============================================================================

/**
 * Check whether a schema needs preprocessing (has `uses` declarations or
 * un-inlined cross-orbital trait references).
 *
 * Cross-orbital refs are trait entries like
 * `{ ref: "Modal.traits.ModalRecordModal", ... }` with no inline
 * `stateMachine`. If these aren't resolved before `register()` runs, the
 * trait binder produces an empty state machine and all interactions
 * targeting the trait are silently dropped.
 */
/**
 * Walk a trait's DECLARED config schema (`{ icon: { type, default }, ... }`)
 * and collect a flat `{ icon: <default>, ... }` map of just the default
 * values. Used to seed the `@config.X` binding context with the atom's
 * own declared defaults before any call-site override is applied. Mirrors
 * the compiled path's `DEFAULT_<TRAIT>_CONFIG` constant emitted by
 * backend.rs's Solution-1 plumbing.
 *
 * Returns `undefined` when the trait has no config schema or none of its
 * fields declare a default — keeps the caller's existing fast-path.
 */
/**
 * Structural shape that both `@almadar/core`'s `Trait` and
 * `ResolvedTrait` satisfy: a `config?` map keyed by field name whose
 * values either carry a `default` (the declared-schema form loaded
 * from `.orb`) or are bare values (the runtime-resolved form).
 *
 * Widening to a structural parameter lets callers from the resolved
 * side (e.g., `@almadar/ui`'s `useTraitStateMachine`) pass their own
 * `ResolvedTrait` without an `as unknown as` cast.
 */
/**
 * Read the `default` from each field of a trait's declared
 * `config { }` schema and return the flat `{ key: default, ... }`
 * map. Used to seed `@config.X` binding context with the atom's
 * own declared defaults before any call-site override is applied.
 *
 * Mirrors the compiled path's `DEFAULT_<TRAIT>_CONFIG` constant
 * emitted by `backend.rs` Solution-1.
 */
/** A program with imports registered where `orb` cannot run (a browser): resolve it first (`orb resolve`). */
export class UnresolvedProgramError extends Error {
  constructor(schemaName: string) {
    super(`program "${schemaName}" has unresolved imports and this host cannot run orb: register its resolved form (orb resolve)`);
    this.name = 'UnresolvedProgramError';
  }
}

/** A resolved program keeps its `uses` declarations; only a trait still carried as a bare reference is unresolved. */
function needsResolving(schema: OrbitalSchema): boolean {
  for (const orbital of schema.orbitals) {
    for (const t of orbital.traits ?? []) {
      if (typeof t === 'object' && 'ref' in t && t.ref.includes('.') && t._resolved === undefined) {
        return true;
      }
    }
  }
  return false;
}


/** What `register` takes beside the schema: the folder its `uses lazy` behaviors sit beside (EXEC-LOAD-1). The program carries its own messages. */
export interface RegisterOptions {
  lazyDir?: string;
  /** The program document the schema was read from, as written; the kernel opens on it when the schema still is that program. */
  programText?: string;
}

/** The answer without the browser view its requester alone is handed: what the host fans out from. */
function withoutClientView(response: EventResponse): EventResponse {
  const own = { ...response };
  delete own.clientView;
  return own;
}

/** Whether the request names a client or arrives on a client channel: the kernel answers it with a `clientView`. */
function toldAsClient(request: EventRequest, wire: boolean, client: boolean | undefined): boolean {
  return wire || client === true || request.clientId !== undefined;
}

export class OrbitalServerRuntime {
  protected orbitals = new Map<string, RegisteredOrbital>();
  private eventBus: EventBus;
  private config: OrbitalServerRuntimeConfig;
  /** The row store a host-supplied `persistence` replaces: the kernel's own `MemoryStore`, opened by the first `register()`. */
  private ownedStore: ReturnType<typeof nativeMemoryOf> | undefined;
  /**
   * The bound persistence adapter (host-supplied, else the kernel's own memory store). Public so a test can
   * inspect committed rows honestly. A runtime that owns its store has one from the first `register()`.
   */
  get persistence(): PersistenceAdapter {
    const store = this.config.persistence ?? this.ownedStore;
    if (store === undefined) throw new Error('OrbitalServerRuntime: the runtime opens its store when a program is registered; none is registered yet');
    return store;
  }

  /** The kernel running the registered program; null before a program is registered. */
  private kernelEngine: KernelEngine | null = null;
  /** What the kernel holds of every trait of the registered program, read once when the kernel opens. */
  private programSurface: ProgramSurface | undefined;
  /** The `os` handles of the program the kernel runs; closed when that program is replaced, reset or dropped. */
  private kernelOs: OsHostPort | undefined;
  /** The inbound deliveries the kernel keeps open; the one wake timer settles them. */
  private readonly inboundWaits = new InboundWaits(() => this.armWake());
  /** Wakes the kernel's clock at the instant it last named (`KernelEngine.nextWakeInMs`); the host keeps no tick or relay cadence of its own. */
  private readonly wakeClock = new WakeClock(
    () => this.kernelEngine,
    (orbital, request) => this.executeTick(orbital, request),
    (items) => { for (const item of items) this.publishLiveItem({ ...item, target: 'peers' }); },
    this.inboundWaits,
  );
  private programHandlersPromise: Promise<void> | null = null;
  private resolvedSchema: OrbitalSchema | null = null;

  /** The folder the program's lazy files sit beside; the pages that name them are on `resolvedSchema.lazyPages`. */
  private lazyDir: string | undefined;
  private readonly liveSubscribers = new Set<(item: LiveBroadcastItem) => void>();
  /** The sockets of the kernel's open client live streams, by stream id. */
  private readonly liveStreams = new Map<number, { message: (frame: ReturnType<typeof toPayloadValue>) => void; failed: (error: Error) => void }>();
  /** The completions this host runs as their own dispatch, by the request that runs them. */
  private readonly completionRuns = new WeakMap<EventRequest, KernelHostRan>();
  private hostDispatchSink: ((item: HostDispatchItem) => void) | null = null;
  constructor(config: OrbitalServerRuntimeConfig) {
    installNodeHostPorts();
    this.config = { ...config };
    this.eventBus = new EventBus();


  }

  /**
   * Lazily wire the program host handlers (behavior/* and program/* effects),
   * merging them UNDER any user-provided handlers. Only when `programHost`
   * is configured; otherwise the effects fail explicitly.
   */
  private async ensureProgramHandlers(): Promise<void> {
    if (!isNodeEnv()) return;
    const host = this.config.programHost;
    if (host === undefined) return;
    if (!this.programHandlersPromise) {
      this.programHandlersPromise = (async () => {
        const { createProgramHandlers } = (await import('../program/createProgramHandlers.js')) as {
          createProgramHandlers: typeof CreateProgramHandlersFn;
        };
        this.config.effectHandlers = {
          ...createProgramHandlers(host),
          ...this.config.effectHandlers,
        };
      })();
    }
    return this.programHandlersPromise;
  }

  // ==========================================================================
  // Schema Registration
  // ==========================================================================

  /**
   * Register an OrbitalSchema for execution.
   *
   * Auto-preprocesses the schema when it contains `uses` declarations or
   * unresolved cross-orbital trait references (e.g. a trait with
   * `ref: "Modal.traits.ModalRecordModal"` and no inline `stateMachine`).
   * Without preprocessing, those refs arrive empty at the state machine and
   * button clicks silently do nothing — see Phase 9.5.H.
   *
   * Preprocessing needs a loader. If `loaderConfig` is set, that loader is
   * used. Otherwise, a default loader is constructed that points at
   * `<cwd>` (for `basePath`) and the nearest `node_modules/@almadar/std` (for
   * `stdLibPath`), which matches how every caller in this monorepo has the
   * std registry on disk.
   */
  /**
   * The in-flight (or last-completed) app mutation — `register()` chains its
   * body onto this, and `unregisterAll()` stamps a marker after clearing.
   * `processOrbitalEvent` consults it when the requested orbital is missing:
   * during a catalog-style app swap the new schema's registration is already
   * in flight while a client's first events arrive, and answering those with
   * an immediate `Orbital not found` 404 (the pre-fix behavior) races the
   * swap — big multi-orbital organisms lost their mount INITs intermittently
   * while single-orbital ones almost always won. Awaiting the epoch and
   * re-reading the map turns the race into a brief wait. `BrowserPlayground`
   * gated dispatches on registration ad hoc for the same race; the epoch is
   * the canonical, host-wide fix.
   */
  private registrationEpoch: Promise<unknown> | null = null;

  /**
   * Reentrancy guard for `withRegistrationMutation`. While a bracket is
   * open, `register()`/`unregisterAll()` must NOT chain/stamp the epoch:
   * the callback's sequential awaits already order them, and chaining a
   * `register()` awaited by the callback onto the bracket's gate would
   * deadlock (callback → register → epoch → gate → callback's finally).
   */
  private registrationMutationDepth = 0;

  async register(schema: OrbitalSchema, options: RegisterOptions = {}): Promise<void> {
    if (this.registrationMutationDepth > 0) {
      // Inside a withRegistrationMutation bracket — ordering is guaranteed
      // by the callback's awaits; chaining onto the bracket epoch would
      // deadlock. See registrationMutationDepth.
      await this.doRegister(schema, options);
      return;
    }
    const previous = this.registrationEpoch ?? Promise.resolve();
    // Chain on BOTH fulfillment and rejection: a failed previous mutation
    // must not wedge the queue for the next schema.
    const epoch = previous.then(
      () => this.doRegister(schema, options),
      () => this.doRegister(schema, options),
    );
    this.registrationEpoch = epoch;
    await epoch;
  }

  private async doRegister(schema: OrbitalSchema, options: RegisterOptions): Promise<void> {
    const kernel = await this.kernelModule();
    installKernelEvaluator(kernel);
    this.openOwnedStore(kernel);
    if (this.config.debug) {
      registerLog.debug('register:schema', { name: schema.name });
    }

    // A program with imports is resolved by `orb`, the one resolver, from the configured base path; a host with
    // no `orb` to run (a browser) registers only resolved programs.
    let programText = options.programText;
    if (needsResolving(schema)) {
      schema = await this.resolveWithOrb(schema);
      programText = undefined;
    }

    // Register all orbitals (await to ensure instance seeding completes). A `uses lazy` orbital is registered by the
    // kernel on its first dispatch (EXEC-LOAD-2) and here when its first request names it.
    this.lazyDir = options.lazyDir;
    if ((schema.lazyPages ?? []).length > 0 && this.lazyDir === undefined) {
      throw new Error(`OrbitalServerRuntime: program "${schema.name}" lists lazy pages and no folder their files sit beside was given; register it from its file`);
    }
    for (const orbital of schema.orbitals) {
      await this.registerOrbitalAsync(orbital);
    }

    await this.openKernel(schema, programText);

    // Stash the post-preprocessing schema so HTTP layers (e.g. a playground
    // server's /api/schema handler) can serve the fully-resolved copy instead
    // of re-reading the raw .orb from disk. See getResolvedSchema().
    this.resolvedSchema = schema;
  }

  /** The kernel's own row store, opened once in the register phase when the host supplied none. */
  private openOwnedStore(kernel: KernelModule): void {
    if (this.config.persistence !== undefined || this.ownedStore !== undefined) return;
    this.ownedStore = nativeMemoryOf(kernel);
  }

  /**
   * One-call entry point: read an `.orb` file from disk, parse it, preprocess
   * cross-orbital imports, and register the result. Callers never touch raw
   * `.orb` bytes — `register()` handles preprocessing internally.
   *
   * Node only. Browsers must receive already-resolved schemas from their
   * server (see `getResolvedSchema()`).
   */
  async registerFromFile(path: string): Promise<void> {
    if (typeof process === 'undefined' || !process.versions?.node) {
      throw new Error(
        'registerFromFile is Node-only. Browsers should receive resolved schemas from their server.',
      );
    }
    const { readFile } = await import('node:fs/promises');
    const raw = await readFile(path, 'utf-8');
    let schema: OrbitalSchema;
    try {
      schema = JSON.parse(raw) as OrbitalSchema;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`registerFromFile: ${path} is not valid JSON: ${msg}`);
    }
    const { dirname } = await import('node:path');
    await this.register(schema, { lazyDir: dirname(path), programText: raw });
  }

  /** A program with imports resolved by `orb` from the configured base path (Node only: the one resolver is the compiler). */
  private async resolveWithOrb(schema: OrbitalSchema): Promise<OrbitalSchema> {
    if (!isNodeEnv()) throw new UnresolvedProgramError(schema.name);
    const { programResolveSchema } = await import('../program/index.js');
    const cwd = this.programRoot();
    if (this.config.debug) registerLog.debug('register:resolve-with-orb', { name: schema.name, cwd });
    return programResolveSchema(schema, { cwd, ...(this.config.programHost?.orbBin !== undefined ? { orbBin: this.config.programHost.orbBin } : {}) });
  }

  /**
   * Register a single orbital
   */
  private async registerOrbitalAsync(orbital: OrbitalDefinition): Promise<void> {
    this.orbitals.set(orbital.name, { schema: orbital });
    bindDeclaredCollections(this.persistence, orbitalInlineEntities(orbital));

    if (this.config.debug) {
      registerLog.debug('register:orbital', {
        name: orbital.name,
        traitCount: (orbital.traits || []).length,
      });
    }
  }

  /** The adapters the kernel's I/O is answered with: this runtime's persistence, services and program host. */
  private secretPorts(): SecretPorts | undefined {
    const options = this.config.secretPorts;
    if (options === undefined) return undefined;
    const kernel = this.config.kernel;
    if (kernel === undefined || options.tokenPost !== undefined) return createSecretPorts(options);
    const tokenPost = createNodeTokenPost({ egressAllows: (url) => this.requireKernelEngine().egressAllows(url), isPublicAddress: (ip) => kernel.isPublicAddress(ip) });
    return createSecretPorts({ tokenPost, ...options });
  }

  private kernelPorts(): KernelHostPorts {
    const secretPorts = this.secretPorts();
    return {
      ...(secretPorts !== undefined ? { secretPorts } : {}),
      ...(this.config.clock !== undefined ? { now: this.config.clock } : {}),
      ...(this.kernelOs !== undefined ? { os: this.kernelOs } : {}),
      ...(this.kernelOs !== undefined && this.config.kernel !== undefined ? { osCompletions: kernelOsCompletions(this.config.kernel) } : {}),
      ...(this.kernelOs !== undefined ? { osTls: kernelOsTls(() => this.requireKernelEngine()) } : {}),
      ...(this.config.kernel !== undefined ? { parseEventRequest: kernelEventRequestParser(this.config.kernel) } : {}),
      persistence: this.persistence,
      inFlightCalls: this.inFlightCalls,
      callService: (service, action, params, context) => {
        const provider = this.config.effectHandlers?.callService;
        if (provider !== undefined) return provider(service, action, params, context);
        return defaultCallService(service, action, params, context);
      },
      programEffect: () => this.config.effectHandlers?.programEffect,
      substrateStream: (op, args) => {
        if (op !== 'program/live') return undefined;
        const first = args[0];
        const options = first !== null && typeof first === 'object' && !Array.isArray(first) ? first : {};
        const clientId = typeof options['clientId'] === 'string' ? options['clientId'] : undefined;
        const since = typeof options['since'] === 'string' ? options['since'] : undefined;
        const unserved = options['guest'] !== undefined || options['kind'] === 'guest' ? 'guest' : options['kind'] === 'trace' ? 'trace' : undefined;
        if (unserved !== undefined) {
          return {
            subscribe: (_message, _ended, failed) => {
              failed(new Error(`program/live: this host serves no ${unserved} stream`));
              return () => {};
            },
          };
        }
        return {
          subscribe: (message, _ended, failed) => {
            const engine = this.requireKernelEngine();
            if (clientId === undefined) {
              const receive = (item: LiveBroadcastItem): void => {
                let frame: ReturnType<typeof engine.liveItemForClient>;
                try {
                  frame = engine.liveItemForClient(item);
                } catch (error) {
                  failed(error instanceof Error ? error : new Error(String(error)));
                  return;
                }
                if (frame !== undefined) message(frame);
              };
              this.liveSubscribers.add(receive);
              return () => { this.liveSubscribers.delete(receive); };
            }
            const stream = engine.openLiveStream(clientId, since);
            this.liveStreams.set(stream, { message, failed });
            this.drainLive(engine, stream);
            return () => {
              this.liveStreams.delete(stream);
              engine.closeLiveStream(stream);
            };
          },
        };
      },
      servicePorts: (caller, user, message) => this.servicePorts(caller, user, message),
      deliverLive: (site, payload, originClientId) => this.deliverLiveMessage(site, payload, originClientId),
      deferCallOutcome: (keyed) => !keyed && this.hostDispatchSink === null ? undefined : (call) => this.runDeferredOutcome(call.orbital, call.request),
      clockMoved: () => this.armWake(),
    };
  }

  /** One live message of a running `call-service`: the kernel stamps it as its calling trait, for the requesting tab only. */
  private deliverLiveMessage(site: { orbital: string; trait: string; event: string; ranAsRef?: string }, payload: EventPayload, originClientId: string | undefined): void {
    const item = this.requireKernelEngine().liveMessageItem(site.trait, site.event, payload, originClientId, site.ranAsRef);
    this.eventBus.emit(item.event, item.payload, item.source, eventRouteKey(item.event, item.source.eventId));
    this.publishLiveItem({ ...item, target: 'origin' });
  }

  /** The traits of one orbital as the kernel holds them. */
  private traitsOf(orbital: string): TraitSurface[] {
    return (this.programSurface?.traits ?? []).filter((trait) => trait.orbital === orbital);
  }

  /** The project root this runtime hands `orb` and the kernel's language data: the program host's cwd, else the loader base path. */
  private programRoot(): string {
    return this.config.programHost?.cwd ?? this.config.loaderConfig?.basePath ?? process.cwd();
  }

  /** The kernel module this runtime runs on: the one the host handed in, else the installed `@almadar/kernel`. */
  private async kernelModule(): Promise<KernelModule> {
    if (this.config.kernel !== undefined) return this.config.kernel;
    const { loadInstalledKernel } = await import('../kernel-loader.js');
    this.config.kernel = await loadInstalledKernel(this.programRoot());
    return this.config.kernel;
  }

  /** (Re)open the kernel on the program just registered. */
  private async openKernel(registered: OrbitalSchema, programText?: string): Promise<void> {
    const kernel = await this.kernelModule();
    const wrapsTraits = registered.orbitals.some((orbital) => (orbital.traits ?? []).some((trait) => typeof trait === 'object' && 'ref' in trait));
    const schema: OrbitalSchema = { ...registered, orbitals: inlineTraitRefs(registered.orbitals) };
    for (const orbital of schema.orbitals) {
      for (const trait of orbital.traits ?? []) {
        if (typeof trait === 'object' && 'ref' in trait && !('stateMachine' in trait)) {
          throw new Error(`OrbitalServerRuntime: the kernel takes an orb-resolved program, but trait "${trait.ref}" of orbital "${orbital.name}" is still a reference`);
        }
      }
    }
    this.inFlightCalls.cancelAll();
    this.kernelEngine?.dispose();
    this.kernelOs?.close();
    this.kernelOs = this.config.osHost?.(kernelOsGrants(kernel, () => this.requireKernelEngine())) ?? nativeOsHost(kernel, () => this.requireKernelEngine().serverHandle());
    this.kernelEngine = programText !== undefined && !wrapsTraits
      ? KernelEngine.openDocument(kernel, programText, this.kernelPorts(), this.lazyDir)
      : KernelEngine.open(kernel, schema, this.kernelPorts(), this.lazyDir);
    this.kernelEngine.setStateful();
    this.programSurface = this.kernelEngine.programSurface();
    if (this.config.tickRelayIntervalMs !== undefined) this.kernelEngine.setTickRelayInterval(this.config.tickRelayIntervalMs);
    this.armWake();
    await this.mountBootEndpoints();
    this.armWake();
  }

  /** Run the kernel's boot mounts for the server side (EXEC-ENDPOINT-3): the host sends what the kernel lists and chooses nothing. */
  private async mountBootEndpoints(): Promise<void> {
    for (const { orbital, request } of this.requireKernelEngine().bootRequests('server')) {
      const response = await this.evaluateForOrbital(orbital, request);
      if (!response.success) {
        throw new Error(`OrbitalServerRuntime: the boot mount of orbital "${orbital}" failed: ${response.error ?? 'the kernel refused it'}`);
      }
    }
  }

  /** What answers the declared contract: the registered program's kernel, else the kernel's own program-less answers, which refuse every input and hook. */
  private async contractEngine(): Promise<Pick<KernelEngine, 'admitInput' | 'dispatchRefusal' | 'findInbound'>> {
    return this.kernelEngine ?? KernelEngine.withoutProgram(await this.kernelModule());
  }

  private requireKernelEngine(): KernelEngine {
    if (this.kernelEngine === null) throw new Error('OrbitalServerRuntime: an os ask arrived with no kernel program registered');
    return this.kernelEngine;
  }

  /** Sleep until the next instant the kernel's clock names: asked again after every request, which may arm a deadline or open a relay window. */
  private armWake(): void {
    this.wakeClock.arm();
  }

  /** A tick: the host owns the timer, the kernel decides whether and over which rows it fires; what it emitted goes back to the kernel to settle the deliveries it holds. */
  private async executeTick(orbitalName: string, request: EventRequest): Promise<EmittedEvent[]> {
    const response = await this.processOrbitalEvent(orbitalName, request);
    if (!response.success) {
      effectLog.error('tick:execute-error', { tick: request.tick, error: response.error ?? 'the kernel refused the tick' });
    }
    return response.emittedEvents;
  }

  /** Stop the host's wake timer. */
  private cleanupTicks(): void {
    this.wakeClock.stop();
  }

  /**
   * Unregister all orbitals and clean up
   */
  unregisterAll(): void {
    // Clean up ticks
    this.cleanupTicks();

    this.orbitals.clear();
    this.inFlightCalls.cancelAll();
    this.kernelEngine?.dispose();
    this.kernelEngine = null;
    this.programSurface = undefined;
    this.kernelOs?.close();
    this.kernelOs = undefined;
    this.eventBus.clear();

    this.programHandlersPromise = null;

    // Stamp the mutation epoch AFTER the clear completes: a concurrent
    // processOrbitalEvent that finds an orbital missing consults
    // `registrationEpoch`, and a marker here (rather than nothing) keeps a
    // just-cleared runtime from answering stale lookups while the matching
    // register() is still chaining behind it. NOTE: this marker only covers
    // the clear itself — hosts that unregister → resolve → register as a swap
    // must bracket the WHOLE sequence in `withRegistrationMutation`, or the
    // resolve window between this marker and the upcoming register() answers
    // dispatches with a premature 404 (G-RUNTIME-039). Inside such a bracket
    // the stamp is skipped (the bracket's own epoch covers the swap, and
    // stamping here would deadlock it — see registrationMutationDepth).
    if (this.registrationMutationDepth === 0) {
      this.registrationEpoch = (this.registrationEpoch ?? Promise.resolve())
        .then(() => undefined, () => undefined);
    }
  }

  /**
   * Bracket a multi-step app mutation (the classic swap is
   * `unregisterAll()` → resolve next schema → `register()`) as ONE
   * registration epoch. `register()` alone chains only its own body onto
   * the epoch, so between `unregisterAll()` and the `register()` call the
   * runtime's map is empty while the epoch marker has already resolved —
   * any `processOrbitalEvent` that lands in that gap (the resolve of a big
   * organism takes real time) 404s `Orbital not found` even though the
   * requested orbital is milliseconds away from landing. Inside this
   * bracket the epoch stays pending for the WHOLE callback, so mid-swap
   * dispatches await the completed swap and then resolve against the new
   * app. A failed callback still releases the epoch (chained on both
   * branches), so a failed swap falls through to the honest 404 instead of
   * wedging the queue. Callbacks SERIALIZE: each bracket awaits the previous
   * epoch before running `fn`, so two hosts swapping at once (a catalog
   * select racing a preview remount's `/register`) cannot interleave their
   * unregister/register sequences into a mixed registry. A bracket opened
   * from INSIDE another bracket's callback runs `fn` directly — detected
   * via the AsyncLocalStorage context below (a depth counter alone can't
   * tell a true nest from a concurrent caller) — because the outer
   * callback's awaits already serialize it and queueing on the outer gate
   * would deadlock. Deadlock-free otherwise: `doRegister` never dispatches
   * events, so awaiting dispatches never block registration progress.
   */
  /**
   * Reentrancy context for `withRegistrationMutation`. A depth counter alone
   * cannot distinguish "called from inside a bracket callback" (must run
   * directly — queueing on the outer gate would deadlock) from "called
   * concurrently while another bracket is in flight" (must queue — running
   * directly would interleave two swaps). The ALS marks the callback's async
   * context, which separates the two exactly.
   */
  private bracketAls: Promise<BracketAsyncLocalStorage<symbol>> | null = null;
  private ensureBracketAls(): Promise<BracketAsyncLocalStorage<symbol>> {
    this.bracketAls ??= import('node:async_hooks').then(
      ({ AsyncLocalStorage }) => new AsyncLocalStorage<symbol>(),
    );
    return this.bracketAls;
  }

  async withRegistrationMutation<T>(fn: () => Promise<T>): Promise<T> {
    // Publish the gate SYNCHRONOUSLY: a dispatch arriving in the same tick
    // as the bracket call must see a pending epoch, not a resolved one —
    // any await (including the ALS load below) before this publication
    // would reopen the 404 window the bracket exists to close.
    const previous = this.registrationEpoch ?? Promise.resolve();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.registrationEpoch = previous.then(() => gate, () => gate);
    this.registrationMutationDepth++;
    try {
      const als = await this.ensureBracketAls();
      if (als.getStore() !== undefined) {
        // Called from inside an open bracket's callback — the outer
        // callback's awaits already serialize us; queueing on the epoch
        // would deadlock. Our transient gate released here is harmless.
        release();
        return await fn();
      }
      await previous.catch(() => undefined);
      const nestingToken = Symbol('withRegistrationMutation');
      return await als.run(nestingToken, fn);
    } finally {
      this.registrationMutationDepth--;
      release();
    }
  }

  /**
   * Return every registered orbital's circuit to boot: trait states to their
   * initial states, frames and row cache emptied, and a fresh mount (no trait
   * awaiting INIT, nothing held).
   */
  resetCircuitState(): void {
    this.inFlightCalls.cancelAll();
    this.kernelEngine?.reset();
    this.kernelOs?.close();
  }

  private publishLiveItem(item: LiveBroadcastItem): void {
    const engine = this.kernelEngine;
    if (engine === null) {
      this.sendLive([item]);
      return;
    }
    this.sendReleased(engine, engine.liveRelease(item));
  }

  /** Send exactly the items the kernel released, in the order it released them, and drain the windows with a frame to read. */
  private sendReleased(engine: KernelEngine, released: KernelReleased): void {
    this.sendLive(released.items);
    for (const stream of released.streams) this.drainLive(engine, stream);
  }

  private sendLive(items: LiveBroadcastItem[]): void {
    for (const item of items) {
      for (const receive of this.liveSubscribers) receive(item);
    }
  }

  /** A response answered straight to its tab moved its session's versions on: the kernel releases the pushes waiting behind them. */
  private noteDirectAnswer(response: EventResponse): void {
    const engine = this.kernelEngine;
    if (engine === null || response.frames === undefined) return;
    this.sendReleased(engine, engine.liveDirectAnswered(response.frames));
  }

  /** Hand live stream `stream`'s reader the frames the kernel has for it. A failed read is that stream's failure alone. */
  private drainLive(engine: KernelEngine, stream: number): void {
    const reader = this.liveStreams.get(stream);
    if (reader === undefined) return;
    for (;;) {
      let frame: ReturnType<KernelEngine['liveStreamNext']>;
      try {
        frame = engine.liveStreamNext(stream);
      } catch (error) {
        reader.failed(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      if (frame === undefined) return;
      reader.message(toPayloadValue(frame));
    }
  }

  /** One item the kernel made for a response: to the live sinks, and a dispatch it carries also to the host-dispatch sink. */
  private publishKernelItem(item: KernelLiveItem): void {
    this.publishLiveItem(item);
    if (item.dispatch !== undefined) this.handDispatch(item, item.dispatch);
  }

  /** The sink gets the dispatch as the asking tab may receive it, judged by the kernel; an item that does not reach that tab sends nothing. */
  private handDispatch(item: KernelLiveItem, dispatch: KernelLiveDispatch): void {
    const sink = this.hostDispatchSink;
    if (sink === null || item.originClientId === undefined) return;
    const frame = this.requireKernelEngine().liveItemForClient(item, item.originClientId);
    if (frame === undefined) return;
    if (frame === null || typeof frame !== 'object' || Array.isArray(frame) || frame['type'] !== 'dispatch') {
      throw new Error(`kernel wire: liveItemForClient answered no dispatch for ${dispatch.request.event}`);
    }
    sink({ orbitalName: dispatch.orbitalName, request: decodeEventRequest(frame['request']), response: decodeEventResponse(frame['response']), originClientId: item.originClientId });
  }

  /** Wire where a host-run dispatch's result goes (see `HostDispatchItem`); a fresh call replaces the previous sink. */
  setHostDispatchSink(sink: (item: HostDispatchItem) => void): void {
    this.hostDispatchSink = sink;
  }

  /** Run a follow-on step's call outcome as its own dispatch; the kernel makes the items its completion sends (EXEC-QUEUE-10) and they reach the sinks as any response's do. */
  private runDeferredOutcome(orbitalName: string, request: EventRequest): void {
    if (request.targetTrait !== undefined) {
      this.completionRuns.set(request, {
        orbital: orbitalName,
        traitName: request.targetTrait,
        event: request.event,
        ...(request.payload !== undefined ? { payload: request.payload } : {}),
        ...(request.entityId !== undefined ? { entityId: request.entityId } : {}),
      });
    }
    const engine = this.kernelEngine;
    void this.processOrbitalEvent(orbitalName, request).then((response) => {
      if (engine === null || this.kernelEngine !== engine) return;
      this.inboundWaits.settle(engine, response.emittedEvents, performance.now());
      this.armWake();
    }).catch(
      (error: Error) => {
        effectLog.error('deferred-outcome:failed', { orbitalName, event: request.event, trait: request.targetTrait, error: error.message });
        if (engine !== null && this.kernelEngine === engine) this.inboundWaits.fail(engine, error.message);
      },
    );
  }


  /**
   * `reference` resolved for the identity bound to `clientId`'s session (none: the anonymous viewer) against the store as it is now: the rows that still match its query and that identity's `@read`, in the reference's order, `total` re-counted. The kernel resolves through its server
   * resolve flight. A client reaches it with
   * `POST /:orbital/../resolve-rows`.
   */
  async resolveRows(reference: RowSetRef, clientId: string | undefined): Promise<RowQueryPage> {
    const engine = this.kernelEngine;
    const owner = engine === null ? undefined : engine.entityOwnerOrbital(reference.entityType);
    if (engine === null || owner === undefined) throw new Error(`${reference.entityType}: no registered orbital declares this entity`);
    return engine.resolveRows(reference, { orbital: owner, ...(clientId !== undefined ? { originClientId: clientId } : {}) });
  }

  // ==========================================================================
  // Event Processing
  // ==========================================================================

  /**
   * Process an event for an orbital — the stateful host's thin shell over
   * the unified `evaluateOrbitalEvent` composition (design:
   * docs/Almadar_Runtime_Stateless_Stateful_PLAN.md §4.1). This method owns
   * ONLY session concerns: orbital lookup, viewer normalization, the lazy
   * OS/substrate handler wiring, the per-request relay mask
   * (G-RUNTIME-031 — the client's mounted set as DATA, replacing the
   * deleted blanket `originClientId` skip), the tick snapshot relay, and
   * the cross-orbital listens relay (a listener registered under a
   * DIFFERENT orbital than the emitter — the per-orbital composition's
   * in-band fan-out covers the rest). Target resolution, payload
   * validation, the cascade, the fan-out, structured rejections, and
   * response assembly are the composition's, identical to the stateless
   * path.
   *
   * Ordering: the kernel orders every step (its mailboxes and pick rule, EXEC-CONC);
   * this host keeps no queue of its own.
   *
   * @param onPush - Optional incremental-push callback. Called immediately
   * when an event is emitted or a client effect fires, before the promise
   * resolves. Used by the SSE streaming path to write items to the
   * response as they arrive rather than buffering and flushing at the end.
   */
  /**
   * Read an orbital by name, awaiting an in-flight registration mutation
   * first when the lookup misses (G-RUNTIME-038): mid-swap lookups 404ed
   * against the emptied map even though the requested orbital was
   * milliseconds from landing. A failed mutation falls through to the miss.
   */
  private async resolveRegisteredOrbital(orbitalName: string): Promise<RegisteredOrbital | undefined> {
    let registered = this.orbitals.get(orbitalName);
    if (!registered && this.registrationEpoch !== null) {
      await this.registrationEpoch.catch(() => undefined);
      registered = this.orbitals.get(orbitalName);
    }
    if (!registered) {
      await this.loadLazyOrbital(orbitalName);
      registered = this.orbitals.get(orbitalName);
    }
    return registered;
  }

  /** The first request that names a `uses lazy` orbital registers it here; the kernel loads the same file on that request's dispatch (EXEC-LOAD-2). */
  private async loadLazyOrbital(orbitalName: string): Promise<void> {
    const dir = this.lazyDir;
    const pages = (this.resolvedSchema?.lazyPages ?? []).filter((page) => page.orbital === orbitalName);
    const first = pages[0];
    if (dir === undefined || first === undefined) return;
    const { readFile } = await import('node:fs/promises');
    const { join } = await import('node:path');
    const lazyPath = join(dir, first.orbRef);
    let lazySchema: OrbitalSchema;
    try {
      lazySchema = JSON.parse(await readFile(lazyPath, 'utf-8')) as OrbitalSchema;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new Error(`lazy orbital "${orbitalName}": ${first.orbRef} could not be read: ${msg}`);
    }
    if (!lazySchema.orbitals.some((o) => o.name === orbitalName)) {
      throw new Error(`lazy orbital "${orbitalName}" is not in ${first.orbRef}, found: ${lazySchema.orbitals.map((o) => o.name).join(', ')}`);
    }
    for (const orbital of lazySchema.orbitals) {
      await this.registerOrbitalAsync(orbital);
    }
  }

  /** The program's declared external inputs: what an outside client may send which trait. */
  listExternalInputs(): ExternalInput[] {
    return this.kernelEngine?.externalInputs() ?? [];
  }

  /**
   * The outside-client input channel: an API caller, an agent acting as the
   * user, an MCP client. Only a declared external input of the target trait is
   * dispatched — through `processOrbitalEvent`, so guards, entity policies and
   * cascades apply exactly as for a click. Anything else is refused with
   * `not-an-external-input`. The app's own UI keeps using `processOrbitalEvent`.
   */
  /**
   * The running app lent to one `call-service` provider as the caller: the
   * declared inputs, the input channel as `user`, and the rows `user` may read
   * (the entity's `@read` policy, the same rule a `fetch` effect applies).
   */
  servicePorts(
    caller: { orbital: string; trait: string },
    user: UserContext | undefined,
    message: (payload: EventPayload) => void = () => {},
  ): ServiceHostPorts {
    return {
      caller,
      message,
      inputs: () => this.listExternalInputs(),
      readableEntities: () => this.kernelEngine?.readableEntities() ?? [],
      dispatchInput: (orbital, request) => this.dispatchExternalInput(orbital, request),
      read: (entity) => this.requireKernelEngine().readEntityRows(entity, user, { orbital: caller.orbital }),
      supportsDispatchStream: true,
      dispatchRequest: (orbital, request, input, stream, wire, client) => this.dispatchEventRequest(orbital, request, input, stream, wire, client),
      resolveRows: (reference, clientId) => this.resolveRows(reference, clientId),
    };
  }

  /**
   * A `program/dispatch` event request, as the events route (or with `input`, the inputs route) runs it: the
   * runs as the session's identity, never a viewer the request names. The kernel's refusal (an unknown orbital, an undeclared
   * locale) answers with its own code and status; an inbound-only event and an undeclared input are the routes' refusals.
   */
  async dispatchEventRequest(
    orbital: string,
    parsed: EventRequest,
    input: boolean,
    stream = false,
    wire = false,
    client?: boolean,
  ): Promise<DispatchRequestOutcome> {
    const request: EventRequest = parsed;
    const streamItems: EventStreamItem[] = [];
    const onPush = stream ? (item: PushItem): void => { streamItems.push({ ...item, timestamp: item.timestamp ?? Date.now() }); } : undefined;
    const answer = (response: EventResponse): DispatchRequestOutcome => ({
      ok: true, response,
      ...(stream ? { streamItems: [...streamItems, { type: 'complete', data: response, timestamp: Date.now() }] } : {}),
    });
    let response: EventResponse;
    try {
      response = await this.runOrbitalEvent(orbital, request, onPush, { input, wire, ...(client !== undefined ? { client } : {}) });
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      xOrbitalLog.error('dispatchEventRequest:error', { orbital, event: request.event, entityId: request.entityId, error: failure.message });
      return { ok: false, error: failure.message, ...refusalOf(failure) };
    }
    if (!toldAsClient(request, wire, client)) return answer(response);
    if (response.clientView === undefined) {
      const failure = new Error(`OrbitalServerRuntime: the kernel answered the client request "${request.event}" with no client view`);
      xOrbitalLog.error('dispatchEventRequest:no-client-view', { orbital, event: request.event, error: failure.message });
      return { ok: false, error: failure.message, ...refusalOf(failure) };
    }
    return answer(response.clientView);
  }

  async dispatchExternalInput(
    orbitalName: string,
    request: ExternalInputRequest,
    onPush?: (item: PushItem) => void,
  ): Promise<EventResponse> {
    if (this.kernelEngine === null) {
      const verdict = (await this.contractEngine()).admitInput(orbitalName, request);
      return 'refused' in verdict ? verdict.refused : this.dispatchInputRequest(orbitalName, verdict.admitted, onPush);
    }
    return this.dispatchInputRequest(orbitalName, {
      event: request.event,
      targetTrait: request.targetTrait,
      payload: request.payload ?? {},
      ...(request.entityId !== undefined ? { entityId: request.entityId } : {}),
      ...(request.askedUnder !== undefined ? { askedUnder: request.askedUnder } : {}),
      ...(request.clientId !== undefined ? { clientId: request.clientId } : {}),
    }, onPush);
  }

  /** An input request run on the kernel with `input` set: the kernel admits only a declared external input and refuses the rest (a refusal throws). */
  private async dispatchInputRequest(orbital: string, request: EventRequest, onPush?: (item: PushItem) => void): Promise<EventResponse> {
    return this.runOrbitalEvent(orbital, request, onPush, { input: true, wire: false });
  }

  /**
   * An inbound delivery (`/api/hooks/<name>`): the runtime decides whether the name is served, runs
   * the handler through `processOrbitalEvent` and answers; the host only carries the bytes.
   */
  async deliverInbound(name: string, delivery: InboundDelivery, onPush?: (item: PushItem) => void): Promise<InboundAnswer> {
    if (this.kernelEngine === null) {
      const found = (await this.contractEngine()).findInbound(name);
      if ('route' in found) throw new Error(`OrbitalServerRuntime: a kernel with no program served the inbound name "${name}"`);
      return found.answer;
    }
    const send = (orbital: string, req: EventRequest): Promise<EventResponse> => this.processOrbitalEvent(orbital, req, onPush);
    return dispatchInbound(this.kernelEngine, this.inboundWaits, name, delivery, send, (credential) => (this.secretPorts()?.secrets ?? createSecretStore()).get(credential, undefined), () => performance.now());
  }

  async processOrbitalEvent(
    orbitalName: string,
    request: EventRequest,
    onPush?: (item: PushItem) => void,
  ): Promise<EventResponse> {
    // Gap 4 (Almadar_Rabit_V3_Deepseek_Gaps.md #4): this whole body used to
    // have no top-level error boundary, so a throw deep in an effect
    // handler (e.g. an LLM abort inside emitLoloBody) escaped as an
    // unhandled rejection instead of a normal failure response. Wrap it
    // and reuse the same failure shape already returned above for
    // "orbital not found" / payload-validation failures.
    try {
      return await this.runOrbitalEvent(orbitalName, request, onPush);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      xOrbitalLog.error('processOrbitalEvent:error', {
        orbital: orbitalName,
        event: request.event,
        entityId: request.entityId,
        error: message,
      });
      return {
        success: false,
        transitioned: false,
        states: {},
        emittedEvents: [],
        error: message,
      };
    }
  }

  /** One request run on the kernel; a failure throws, for a caller that answers it by its own rule. */
  private async runOrbitalEvent(
    orbitalName: string,
    request: EventRequest,
    onPush?: (item: PushItem) => void,
    caller: KernelRequestCaller = { input: false, wire: false },
  ): Promise<EventResponse> {
    // Wire substrate effect handlers before any effect runs.
    await this.ensureProgramHandlers();

    await this.resolveRegisteredOrbital(orbitalName);

    if (this.kernelEngine === null) {
      const refused = (await this.contractEngine()).dispatchRefusal(orbitalName, kernelRequest(request, request.locale), caller);
      // A kernel holding no program has no rows or frames to strip: its refusal is what the client is told.
      return toldAsClient(request, caller.wire, caller.client) ? { ...refused, clientView: refused } : refused;
    }

    try {
      return await this.evaluateForOrbital(orbitalName, request, onPush, caller);
    } finally {
      this.armWake();
    }
  }

  /**
   * One request evaluated on the kernel, which orders it among every other (EXEC-CONC-2), then its emits relayed
   * to the host sinks.
   */
  private async evaluateForOrbital(
    orbitalName: string,
    request: EventRequest,
    onPush?: (item: PushItem) => void,
    caller: KernelRequestCaller = { input: false, wire: false },
  ): Promise<EventResponse> {
    // Trace every server-side event entry. If the runtime path is
    // re-firing render-ui during a typing session, the smoking gun
    // appears here: a `processOrbitalEvent:enter` line per keystroke
    // means something upstream (bus replay, snapshot poll, cascade
    // listener) is triggering a transition cycle the user didn't
    // intend. EventPayload values are typed as `EventPayloadValue`
    // (a recursive union including nested EventPayload) — narrow with
    // typeof checks instead of an unknown cast.
    const payloadRow = request.payload?.['row'];
    const payloadRowAsPayload =
      payloadRow !== null && typeof payloadRow === 'object' && !Array.isArray(payloadRow)
        ? (payloadRow as EventPayload)
        : undefined;
    const payloadRowId = payloadRowAsPayload?.['id'];
    renderLog.debug('processOrbitalEvent:enter', {
      orbital: orbitalName,
      event: request.event,
      hasPayloadRow: payloadRowAsPayload !== undefined,
      payloadRowId: typeof payloadRowId === 'string' || typeof payloadRowId === 'number' ? payloadRowId : undefined,
      entityId: request.entityId,
    });
    busLog.debug('bus:incoming', () => ({
      orbital: orbitalName,
      event: request.event,
      payload: JSON.stringify(request.payload ?? null),
      entityId: request.entityId,
      traitStates: JSON.stringify(this.traitsOf(orbitalName).map((trait) => ({ traitName: trait.name, currentState: this.kernelEngine?.stateOf(trait.name) ?? '' }))),
    }));
    xOrbitalLog.debug('processOrbitalEvent:enter', () => ({
      orbital: orbitalName,
      event: request.event,
      traitsInOrbital: this.traitsOf(orbitalName).map((t) => t.name).join(','),
      payloadActiveTraits: JSON.stringify(
        (request.payload as EventPayload | undefined)?.['_activeTraits'] ?? null,
      ),
    }));

    // This host HOLDS every trait's state, so it runs every listener itself
    // (G-RUNTIME-031's off-page listeners included); the client's mounted
    // set only scopes which renders come back (`_activeTraits`, read by the
    // composition). Leaving on-page listeners to the client left this
    // host's held state stale (G-RUNTIME-042).
    const response = await evaluateOnKernel(
      { engine: this.requireKernelEngine(), orbital: orbitalName, caller, ...(onPush !== undefined ? { onStream: (item: EventStreamItem): void => { if (item.type !== 'complete') onPush(item); } } : {}) },
      request,
      request.locale,
    );

    // The kernel's cascade already crosses orbitals: there is nothing for the host to relay.
    // An input's writes reach every client, the named one included, as on the Rust shell.
    const completion = this.completionRuns.get(request);
    this.publishKernelResponse(withoutClientView(response), undefined, caller.input ? undefined : request.clientId, completion);
    // A completion answers no tab: its item takes its turn in the live order instead.
    if (completion === undefined) this.noteDirectAnswer(response);
    return response;
  }

  /**
   * Feed the host sinks from a kernel response: the kernel answers a dispatch whole, so each emit reaches the
   * event bus (the public firehose) and `onPush` once the dispatch is done, in the order the response carries them.
   */
  private publishKernelResponse(response: EventResponse, onPush: ((item: PushItem) => void) | undefined, originClientId?: string, completion?: KernelHostRan): void {
    for (const emitted of response.emittedEvents) {
      this.eventBus.emit(emitted.event, emitted.payload, emitted.source, eventRouteKey(emitted.event, emitted.source?.eventId));
      onPush?.({ type: 'event', data: emitted });
    }
    for (const { effect } of response.clientEffectsByTrait ?? []) onPush?.({ type: 'effect', data: effect });
    const engine = this.requireKernelEngine();
    const items = completion === undefined ? engine.liveItems(response, originClientId) : engine.liveItemsOfCompletion(completion, response, originClientId);
    for (const item of items) this.publishKernelItem(item);
  }

  /** This app's in-flight keyed `call-service`s, shared by every transition it runs (`cancel-call`). */
  private readonly inFlightCalls = new InFlightCalls();

  // ==========================================================================
  // Direct API (for programmatic use)
  // ==========================================================================

  /**
   * Get the event bus for manual event emission
   */
  getEventBus(): EventBus {
    return this.eventBus;
  }

  /**
   * Get state for a specific orbital/trait
   */
  getState(
    orbitalName: string,
    traitName?: string,
  ): TraitState | Record<string, TraitState> | undefined {
    const registered = this.orbitals.get(orbitalName);
    if (!registered) return undefined;

    const kernel = this.kernelEngine;
    if (kernel === null) return undefined;
    const stateOf = (name: string): TraitState | undefined => {
      const currentState = kernel.stateOf(name);
      return currentState === '' ? undefined : { traitName: name, currentState, previousState: null, lastEvent: null, context: {} };
    };
    if (traitName) return stateOf(traitName);
    const states: Record<string, TraitState> = {};
    for (const trait of this.traitsOf(orbitalName)) {
      const state = stateOf(trait.name);
      if (state !== undefined) states[trait.name] = state;
    }
    return states;
  }

  /**
   * List registered orbitals
   */
  listOrbitals(): string[] {
    return Array.from(this.orbitals.keys());
  }

  /**
   * Check if an orbital is registered
   */
  hasOrbital(name: string): boolean {
    return this.orbitals.has(name);
  }

}

// ============================================================================
// Source-scoped listen support
// ============================================================================
//
// `parseListenSource` moved to `../events/identity/routing.js` (2026-09-18) so the
// stateless `@almadar-io/playground-runtime` path can reuse the exact same
// `listens {}` matching predicate for its own cross-orbital cascade instead
// of a second, divergent copy — see that module's doc comment.

