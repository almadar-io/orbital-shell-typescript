/**
 * useCircuitKernel — W5b (docs/Almadar_Runtime_Stateless_Stateful_PLAN.md §5.1).
 *
 * The ONE per-page store + trait index + client kernel. Everything else in
 * `hooks/circuit/` is a thin React concern layered on top of the three
 * values this hook returns; the actual event evaluation, dispatch-mode
 * routing, server-leg posting and response fold all live in
 * the Rust client-role kernel (`@almadar/kernel`, through `lib/kernel-client.ts`).
 *
 * Rebuilt when `traitBindings` changes (page nav).
 *
 * Offline preview (no server, no explicit transport — plan G7): when the
 * caller supplies a `persistence` adapter and no `transport`, this hook
 * builds an in-process `EventTransport` whose evaluator runs
 * `evaluateOrbitalEvent` with a SERVER-role effect runner
 * (`createIndexStageRunner`) against that adapter — the same composition
 * every other host runs, just with a local `PersistenceAdapter` standing in
 * for a real server. With neither `transport` nor `persistence`, the kernel
 * has no transport at all: every dispatch runs Client-env locally and
 * nothing is ever posted (`ClientKernelOpts.transport` omitted).
 *
 * Server-pushed cascade events (`EventTransport.subscribe`, e.g. another client's persist envelope) reach their
 * listeners through `useTraitStateMachine` (G-ORBITAL-SHELL-TYPESCRIPT-104).
 *
 * @packageDocumentation
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  EventPayload,
  OrbitalDefinition,
  ServiceParams,
} from '@almadar/core';
import { mintUlid } from '@almadar/core';
import { createMemoryCircuitStore, type CircuitStore } from '@almadar/shell-runtime/client/circuit-store';
import type { ClientKernel, ClientKernelOutcome } from '@almadar/shell-runtime/client/client-kernel';
import { type EventTransport } from '@almadar/shell-runtime/client/EventTransport';
import type { HopBatch, LazyAnswer, LegAnswer } from '@almadar/core/kernel-wire';
import type { ProgramHalves } from '@almadar/shell-runtime/kernel/wire';
import { writeDefsJson } from '@almadar/shell-runtime/kernel/blobs';
import type { TransitionObserver } from '@almadar/shell-runtime/client/trait-types';
import { createClockedLocalTransport, createResidenceTransport, localStorePersistence, nativeMemoryPersistence, openLocalKernel, type ClockedLocalTransport } from '../../runtime';
import { ClientTicksPausedContext } from './useClientTicks';
import type { SchemaMetadata } from '@almadar/core';
import { KEPT_SCENES } from '../../lib/drawable/orbital/kept-scenes';
import type { PageCircuit, PageSurface } from '@almadar/core/kernel-wire';
import { memoryTraitDefinitions, NO_BUS_ROUTE, NO_CIRCUIT, programFacts, resolveCircuit, type CircuitSurface, type ProgramFacts, type ResolvedCircuit } from '../../lib/circuit-surface';
import type { BusRouter } from './useBusIngress';
import type { OrbitalSchema, PersistenceAdapter, ThemeRef } from '@almadar/core';
import { createLogger } from '@almadar/logger';
import { recordingTransport, verifierAttached } from '../../lib/verificationRegistry';
import { refusedUnread } from '../../lib/kernel-port';
import { closeKernelStreams, createLazyKernelClient } from '../../lib/kernel-client-lazy';
import type { KernelClient } from '../../lib/kernel-client';
import type { KernelInstance, KernelModule, KernelProgram } from '../../lib/kernel-wire';
import { kernelOrbitals } from '../../lib/kernel-schema';
import { KernelLoaderMissingError, type KernelEngineValue } from '../../providers/KernelEngineContext';
import { KernelEngine } from '../../kernel/engine.js';
import { kernelModuleTrapped } from '../../providers/kernel-engine';
import { useTranslate, useRenderI18n } from '../../core';

/** A program's type-contract stamp: the kernel refuses to register a program carrying neither field. */
export type ProgramStamp = Pick<OrbitalSchema, 'resolved' | 'typeContractVersion' | 'theme' | 'themes' | 'locales' | 'messages' | 'osGrants' | 'egress' | 'site' | 'lazyPages' | 'trace'>;

/** The program-level fields a kernel registration carries, field for field; nothing is minted. The app's `theme` and
 *  `themes` are the keys `theme/set` may bind and `@currentTheme` falls back to; `site` names the sign-in page the kernel sends a denied viewer to; `lazyPages` are the pages whose program the kernel asks the host to read; `locales` and `messages` are the text
 *  `i18n/t` paints; `osGrants` and `egress` are the app-level grants every orbital's own grants extend (a browser-run `program/open { local }` needs the app's kernel guest grant). */
export function programStamp(schema: ProgramStamp): ProgramStamp {
  return {
    ...(schema.resolved !== undefined ? { resolved: schema.resolved } : {}),
    ...(schema.typeContractVersion !== undefined ? { typeContractVersion: schema.typeContractVersion } : {}),
    ...(schema.theme !== undefined ? { theme: schema.theme } : {}),
    ...(schema.themes !== undefined ? { themes: schema.themes } : {}),
    ...(schema.locales !== undefined ? { locales: schema.locales } : {}),
    ...(schema.messages !== undefined ? { messages: schema.messages } : {}),
    ...(schema.osGrants !== undefined ? { osGrants: schema.osGrants } : {}),
    ...(schema.egress !== undefined ? { egress: schema.egress } : {}),
    ...(schema.site !== undefined ? { site: schema.site } : {}),
    ...(schema.lazyPages !== undefined ? { lazyPages: schema.lazyPages } : {}),
    ...(schema.trace !== undefined ? { trace: schema.trace } : {}),
  };
}

export interface UseCircuitKernelOptions {
  /** The program's orbitals (`OrbitalSchema.orbitals`): the kernel is built from them, and it answers the page's circuit. */
  orbitals: readonly OrbitalDefinition[];
  /** The program's declared name: the device (kv) store is keyed by it, never by an orbital's name. */
  programName?: string;
  /** The page the kernel answers the circuit of; neither `page` nor `route`: the initial page. */
  page?: string;
  route?: string;
  /** The program's `_metadata`: a compiled client program carries its operator sites and dispatch facts there, which a
   *  browser kernel (no operator table) needs to register the program. */
  metadata?: SchemaMetadata;
  /** The program's type-contract stamp (`resolved` and `typeContractVersion`, exactly as the program has them), carried into the browser kernel's registration. */
  stamp?: ProgramStamp;
  /** Caller-owned transport (server bridge, or a custom in-process one). */
  transport?: EventTransport;
  /** The host's register reply (`EventTransportRegisterResult.answer`); absent, the transport is asked. */
  registered?: LegAnswer;
  /** Registers with the host again, for a caller that owns the registration; absent, the transport registers this program. */
  register?: () => Promise<LegAnswer>;
  /** `true` while the transport's `register()` is pending: the kernel's register ask is answered once it resolves. */
  awaitTopology?: boolean;
  /** Offline-preview persistence layer (plan G7). */
  persistence?: PersistenceAdapter;
  /** The browser store for `[persistent: x, browser]` entities: legs over their
   *  data run in-process against it, every other leg goes to `transport`. */
  browserStore?: PersistenceAdapter;
  /** Consumer `call-service` hook for the offline in-process evaluator. */
  callService?: (service: string, action: string, params?: ServiceParams) => Promise<EventPayload>;
  /** Verification/perf recording of each transition and rollback. */
  observer?: TransitionObserver;
  /** Hears each batch of hops the kernel traced. */
  onTraced?: (batch: HopBatch) => void;
  /** Reads a lazy page's program files as text when the kernel asks for them (EXEC-LOAD-2). */
  readLazy?: (files: readonly string[]) => Promise<LazyAnswer[]>;
  /** The kernel the circuit runs on: `useKernelEngine()` under a `KernelEngineProvider`; `null` throws `KernelLoaderMissingError`. */
  engine: KernelEngineValue | null;
}

/** The kernel's answer for the page: nothing mounts until it is ready. */
export type CircuitState =
  | { status: 'pending' }
  | { status: 'ready'; page: PageCircuit; theme?: ThemeRef }
  | { status: 'failed'; error: Error };

export interface CircuitKernelHandle {
  kernel: ClientKernel;
  store: CircuitStore;
  /** The page's traits as the kernel answers them: empty until `circuit` is ready. */
  traitIndex: CircuitSurface;
  /** Where a bus key goes on this page, as the kernel answers it. */
  busRoute: BusRouter;
  circuit: CircuitState;
  /** The server the kernel posts to; its pushes are settled by the caller. */
  transport: EventTransport | undefined;
  /** The WebAssembly-backed client the circuit runs on. */
  engine: KernelClient;
  /** False while a declared browser store's entities are unread: the client has no transport yet and opens no page. */
  engineSettled: boolean;
  /** The app's route pages; undefined until the kernel is open. */
  pages: readonly PageSurface[] | undefined;
}

/**
 * Per-TAB identity (Almadar_Live_Push.md) — module-scoped, NOT per hook
 * instance. A page mounting several circuit kernels is still ONE origin:
 * the server's broadcast exclusion keys on this id, and per-kernel ids
 * would let one kernel's persist echo back into a sibling kernel on the
 * same tab. Moved from the old `providers/ServerBridge.tsx`'s
 * `getTabClientId`, now the client role's own concern since dispatching
 * and subscribing both moved here.
 */
let tabClientId: string | undefined;
export function getTabClientId(): string {
  if (tabClientId === undefined) tabClientId = mintUlid();
  return tabClientId;
}

const log = createLogger('almadar:ui:circuit-kernel');

/** The last program text each kernel module opened whole, with the program the module read from it. */
const openedPrograms = new WeakMap<object, { text: string; program: KernelProgram }>();

/** What [`openKernel`] reads of a kernel module. */
export interface KernelOpening {
  Kernel: new (resolvedSchemaJson: Uint8Array, clientId: string, halves: ProgramHalves) => KernelInstance;
  islands?: { installOn(kernel: KernelInstance): void };
}

export function openKernel(mod: KernelOpening, text: string, clientId: string, halves: ProgramHalves): KernelInstance {
  const known = openedPrograms.get(mod);
  if (known !== undefined && known.text === text) {
    const sibling = known.program.boot(clientId, halves);
    mod.islands?.installOn(sibling);
    return sibling;
  }
  const kernel = new mod.Kernel(new TextEncoder().encode(text), clientId, halves);
  mod.islands?.installOn(kernel);
  known?.program.free();
  openedPrograms.set(mod, { text, program: kernel.openedProgram() });
  return kernel;
}


/** The previous orbital set while a new array carries the same content: a host that rebuilds the array each render must not rebuild the circuit. */
function useContentStable(orbitals: readonly OrbitalDefinition[]): readonly OrbitalDefinition[] {
  const held = useRef<{ value: readonly OrbitalDefinition[]; key: string | undefined } | null>(null);
  if (held.current === null) {
    held.current = { value: orbitals, key: undefined };
  } else if (held.current.value !== orbitals) {
    // Serialized only when a new array arrives: a whole program is megabytes of JSON, each shared part written once.
    const previous = held.current.key ?? writeDefsJson(held.current.value);
    const key = writeDefsJson(orbitals);
    held.current = key !== previous ? { value: orbitals, key } : { value: held.current.value, key: previous };
  }
  return held.current.value;
}

export function useCircuitKernel(
  options: UseCircuitKernelOptions,
): CircuitKernelHandle {
  const orbitals = useContentStable(options.orbitals);
  if (options.engine === null) throw new KernelLoaderMissingError();
  const loadModule = options.engine.loadModule;
  const keepsScenes = options.engine.keepsScenes;
  const orbitalName = orbitals[0]?.name ?? '';
  const metadata = options.metadata;
  const stamp = options.stamp;
  const programName = options.programName ?? '';
  // A view built with a transport has a server running the other half; the host's answers arrive later and change nothing.
  const halves: ProgramHalves = options.transport === undefined ? 'whole' : 'split';
  // A view given a browser store opens a `store` kernel over it for the legs whose rows live there.
  const storesRows = options.browserStore !== undefined;

  // A trap is the page's failure: the module it happened in is not used again, and only a reload loads a fresh one.
  const [trap, setTrap] = useState<{ loadModule: typeof loadModule; error: Error } | undefined>(undefined);
  const trapError = trap?.loadModule === loadModule ? trap.error : undefined;

  const { kernelInstance, trapped } = useMemo(() => {
    let module: KernelModule | undefined;
    const program = (): string => writeDefsJson({ name: orbitalName, orbitals: kernelOrbitals(orbitals), ...stamp, ...(metadata !== undefined ? { _metadata: metadata } : {}) });
    const make = (): Promise<KernelInstance> => loadModule().then((mod) => {
      module = mod;
      const kernel = openKernel(mod, program(), getTabClientId(), halves);
      if (storesRows) kernel.stateBrowserStore();
      if (keepsScenes) kernel.keepScenes(KEPT_SCENES);
      // A verifier judges each hop's `@ensures` on the entity before and after it; the kernel records them only then.
      if (verifierAttached()) {
        kernel.setRecordEntityAfter(true);
        kernel.setHopEffects(true);
        kernel.setFrameEffectResults(true);
      }
      return kernel;
    });
    const instance = make();
    // A failure surfaces on the first dispatch that awaits it; a circuit with nothing to run never does.
    instance.catch((err) => log.error('kernel-load-failed', { error: String(err) }));
    const onTrap = (error: Error): void => {
      if (module !== undefined) kernelModuleTrapped(module, error);
      setTrap({ loadModule, error });
    };
    return { kernelInstance: instance, trapped: onTrap };
  }, [loadModule, keepsScenes, orbitalName, orbitals, metadata, stamp, halves, storesRows]);
  // A rebuild or the view's end discards the instance, and no other instance can name its stream keys.
  useEffect(() => () => closeKernelStreams(kernelInstance), [kernelInstance]);

  // The kernel's answer for the page, asked of the one instance: the traits it mounts and what it holds of each.
  const [answered, setAnswered] = useState<{ instance: Promise<KernelInstance>; page: string | undefined; route: string | undefined; state: { status: 'ready'; resolved: ResolvedCircuit } | { status: 'failed'; error: Error } } | undefined>(undefined);
  const { page, route } = options;
  const facts = useMemo(() => kernelInstance.then((k) => programFacts(k)), [kernelInstance]);
  // Held apart from the page's answer: between two pages that answer is pending, and the program's facts must not flicker
  // with it (the local transport is built on browserEntities).
  const [heldFacts, setHeldFacts] = useState<{ instance: Promise<KernelInstance>; facts: ProgramFacts } | undefined>(undefined);
  useEffect(() => {
    let live = true;
    facts.then((program) => { if (live) setHeldFacts({ instance: kernelInstance, facts: program }); }, () => undefined);
    return () => { live = false; };
  }, [kernelInstance, facts]);
  const program = heldFacts !== undefined && heldFacts.instance === kernelInstance ? heldFacts.facts : undefined;
  const newestFacts = useRef<{ instance: Promise<KernelInstance>; facts: ProgramFacts } | undefined>(undefined);
  useEffect(() => {
    let live = true;
    Promise.all([kernelInstance, facts]).then(
      ([k, first]) => {
        const known = newestFacts.current?.instance === kernelInstance ? newestFacts.current.facts : first;
        const resolved = resolveCircuit(k, known, page, route);
        if (!live) return;
        if (resolved.program !== known) {
          newestFacts.current = { instance: kernelInstance, facts: resolved.program };
          setHeldFacts(newestFacts.current);
        }
        setAnswered({ instance: kernelInstance, page, route, state: { status: 'ready', resolved } });
      },
    ).catch((error: Error) => {
      log.error('circuit:failed', { error: error.message });
      if (live) setAnswered({ instance: kernelInstance, page, route, state: { status: 'failed', error } });
    });
    return () => { live = false; };
  }, [kernelInstance, facts, page, route]);
  const current = answered !== undefined && answered.instance === kernelInstance && answered.page === page && answered.route === route ? answered.state : undefined;
  const resolved = current?.status === 'ready' ? current.resolved : undefined;
  const traitIndex = resolved?.surface ?? NO_CIRCUIT;
  const busRoute = resolved?.busRoute ?? NO_BUS_ROUTE;
  const browserEntities = program?.browserEntities;
  const circuit = useMemo<CircuitState>(() => {
    if (trapError !== undefined) return { status: 'failed', error: trapError };
    if (current === undefined) return { status: 'pending' };
    if (current.status !== 'ready') return current;
    const { page, theme } = current.resolved;
    return { status: 'ready', page, ...(theme !== undefined ? { theme } : {}) };
  }, [current, trapError]);

  const { locale } = useTranslate();
  const i18n = useRenderI18n();

  // A local leg reads the page's locale per request, so a locale switch never reopens it.
  const pageLocale = useRef(i18n?.locale);
  pageLocale.current = i18n?.locale;

  // The lazy files this program's page has read: a local kernel opened after one was read loads it too.
  const lazyFiles = useMemo(() => new Map<string, string>(), [kernelInstance]);

  const store = useMemo(
    () => createMemoryCircuitStore(memoryTraitDefinitions(traitIndex), options.observer),
    [traitIndex, options.observer],
  );

  // A local leg runs on a kernel of its own over its store; the program carries the messages `i18n/t` reads.
  const programSchema = useCallback(
    (): OrbitalSchema => ({ name: orbitalName, orbitals: [...orbitals], ...stamp, ...(metadata !== undefined ? { _metadata: metadata } : {}) }),
    [orbitalName, orbitals, metadata, stamp],
  );
  const localTransport = useCallback(
    (store: PersistenceAdapter): ClockedLocalTransport => {
      const schema = programSchema();
      return createClockedLocalTransport({
        open: (ports) => {
          const kernelEngine = loadModule().then((kernel) => openLocalKernel({
            kernel,
            schema,
            halves: 'store',
            persistence: localStorePersistence(KernelEngine.browserStores(kernel, schema), store, nativeMemoryPersistence(kernel)),
            ...ports,
            ...(options.callService !== undefined ? { callService: options.callService } : {}),
            ...(options.engine?.os !== undefined ? { os: options.engine.os } : {}),
          })).then((engine) => {
            for (const { file, reason } of engine.loadLazyFiles([...lazyFiles].map(([file, programText]) => ({ file, programText })))) {
              log.error('a lazy file read before this kernel opened was refused by it', { file, reason });
            }
            return engine;
          });
          // The failure reaches the first request through the transport; a store nothing dispatches to stays quiet.
          kernelEngine.catch(() => undefined);
          return kernelEngine;
        },
        schema,
        locale: () => pageLocale.current,
      });
    },
    [loadModule, programSchema, options.callService, options.engine?.os, lazyFiles],
  );
  const offlineTransport = useMemo(
    () => (options.transport !== undefined || options.persistence === undefined ? undefined : localTransport(options.persistence)),
    [options.transport, options.persistence, localTransport],
  );
  const storeTransport = useMemo(
    () => (options.browserStore === undefined || browserEntities === undefined ? undefined : localTransport(options.browserStore)),
    [options.browserStore, browserEntities, localTransport],
  );
  const routedTransport = useMemo(() => {
    if (storeTransport === undefined || browserEntities === undefined) return undefined;
    const remote = options.transport ?? offlineTransport;
    return createResidenceTransport({ local: storeTransport, ...(remote !== undefined ? { remote } : {}), browserEntities });
  }, [storeTransport, options.transport, offlineTransport, browserEntities]);
  // With no server, the local kernel is the host of the server traits and runs their clock.
  const clocked = options.transport !== undefined ? undefined : (offlineTransport ?? storeTransport);
  const ticksPaused = useContext(ClientTicksPausedContext);
  useEffect(() => (ticksPaused ? undefined : clocked?.runClock()), [clocked, ticksPaused]);

  const baseTransport = routedTransport ?? options.transport ?? offlineTransport;
  const effectiveTransport = useMemo(
    () => (baseTransport === undefined ? undefined : recordingTransport(baseTransport)),
    [baseTransport],
  );

  // The host's register reply. The kernel's first ask takes the answer resolved below; it asks again only after one that
  // declared no topology, and each later ask registers with the host again. With no transport there is no host. The reply
  // belongs to the kernel that asked: it may ask before a browser store's transport is built.
  const registerWithHost = useRef<() => Promise<LegAnswer>>(async () => ({ kind: 'noHost' }));
  registerWithHost.current = options.register ?? (async () => (effectiveTransport === undefined ? { kind: 'noHost' } : (await effectiveTransport.register(programSchema())).answer));
  const registered = useMemo(() => {
    let resolve: (answer: LegAnswer) => void = () => undefined;
    const first = new Promise<LegAnswer>((r) => { resolve = r; });
    let asked = false;
    const ask = (): Promise<LegAnswer> => {
      if (asked) return registerWithHost.current();
      asked = true;
      return first;
    };
    return { ask, resolve };
  }, [kernelInstance]);
  const awaitTopology = options.awaitTopology === true;
  const confirmed = options.registered;
  // A browser store's transport is built once its entities are read: a declared store is a host from the first render.
  const hosted = options.transport !== undefined || options.persistence !== undefined || options.browserStore !== undefined;
  useEffect(() => {
    if (awaitTopology) return;
    if (confirmed !== undefined) return registered.resolve(confirmed);
    if (!hosted) return registered.resolve({ kind: 'noHost' });
    // A store's transport is still being built: its own register answers.
    if (effectiveTransport === undefined) return;
    void effectiveTransport.register(programSchema()).then(
      (result) => registered.resolve(result.answer),
      (err: Error) => registered.resolve({ kind: 'unreachable', message: err.message }),
    );
  }, [awaitTopology, confirmed, registered, hosted, effectiveTransport, programSchema]);

  // A transition the client paints locally resolves `i18n/t` in the page's locale, as the server leg does.
  const viewerLocale = i18n?.locale;
  const readPart = options.readLazy;
  // A page's program is in every local kernel before the page's first request is answered.
  const readLazy = useMemo(() => (readPart === undefined ? undefined : async (files: readonly string[]): Promise<LazyAnswer[]> => {
    const answers = await readPart(files);
    const read = answers.flatMap((answer, at) => (answer.kind === 'read' ? [{ file: files[at], programText: answer.text }] : []));
    const refused = (await Promise.all([offlineTransport, storeTransport].map(async (local) => (await local?.loadLazyFiles(read)) ?? []))).flat();
    for (const { file, programText } of read) if (!refused.some((left) => left.file === file)) lazyFiles.set(file, programText);
    return refusedUnread(files, answers, refused);
  }), [readPart, lazyFiles, offlineTransport, storeTransport]);
  const makeGpu = options.engine.gpu;
  const clock = options.engine.clock;
  const gpu = useMemo(() => (makeGpu === undefined ? undefined : kernelInstance.then(() => makeGpu())), [kernelInstance, makeGpu]);
  const kernelClient = useMemo<KernelClient>(() => createLazyKernelClient({
    instance: kernelInstance,
    store,
    registered: registered.ask,
    clientId: getTabClientId(),
    onTrap: trapped,
    ...(clock !== undefined ? { clock } : {}),
    ...(options.observer !== undefined ? { observer: options.observer } : {}),
    ...(options.onTraced !== undefined ? { onTraced: options.onTraced } : {}),
    ...(effectiveTransport !== undefined ? { transport: effectiveTransport } : {}),
    ...(gpu !== undefined ? { gpu } : {}),
    ...(readLazy !== undefined ? { readLazy } : {}),
    // The kv store is keyed by the program's name alone, so a locale switch keeps this client (and its local legs) open and its kept data in place.
    ...(programName !== '' ? { kvStore: { app: programName } } : {}),
  }), [kernelInstance, store, registered, clock, effectiveTransport, options.observer, options.onTraced, gpu, programName, readLazy, trapped]);
  useEffect(() => {
    if (viewerLocale === undefined) return;
    kernelClient.viewerLocale(viewerLocale).catch((err: Error) => log.error('locale:refused', { locale: viewerLocale, error: err.message }));
  }, [kernelClient, viewerLocale]);
  const rawKernel: ClientKernel = kernelClient;

  // Stamp the per-tab clientId and the viewer's locale onto every dispatch
  // that doesn't already carry them, so callers (`useBusIngress`, the composer) never have to
  // know about tab identity — same posted-leg field the old
  // `ServerBridge.tsx`'s `buildEventRequest` stamped by hand.
  const kernel = useMemo<ClientKernel>(() => {
    const stamp = <R extends { clientId?: string; locale?: string }>(request: R): R => ({
      ...request,
      clientId: request.clientId ?? getTabClientId(),
      locale: request.locale ?? locale,
    });
    return {
      store: rawKernel.store,
      dispatch: (request, hooks) => rawKernel.dispatch(stamp(request), hooks),
      dispatchMount: (seeds, hooks, base = {}) => rawKernel.dispatchMount(seeds, hooks, stamp(base)),
    };
  }, [rawKernel, locale]);

  const engineSettled = options.browserStore === undefined || browserEntities !== undefined;
  return { kernel, store, traitIndex, busRoute, circuit, transport: effectiveTransport, engine: kernelClient, engineSettled, pages: program?.pages };
}
