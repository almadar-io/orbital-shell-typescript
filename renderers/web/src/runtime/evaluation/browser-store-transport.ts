/**
 * The browser store of a program's `[persistent: x, browser]` entities, opened once, and the in-process transport its legs run through. The runtime
 * host (`useBrowserStore`) and compiled static clients both open it here.
 */
import type { BrowserTabPort, MountSeed, OnDeviceModelPorts, OrbitalEntity, OrbitalDefinition, EventRequest, EventResponse, OrbitalSchema } from '@almadar/core';
import { orbitalInlineEntities, storesRowsInBrowser } from '@almadar/core';
import type { KernelHostPorts } from '../../kernel/host.js';
import type { OsHostPort } from '@almadar/shell-runtime/kernel/os-port';
import type { SecretPorts } from '@almadar/shell-runtime/kernel/secret-ports';
import type { ProgramHalves } from '@almadar/shell-runtime/kernel/wire';
import type { KernelModule } from '../../lib/kernel-wire.js';
import { KernelEngine } from '@almadar/shell-runtime/kernel/engine';
import { IndexedDbPersistence } from '@almadar/shell-browser/storage';
import type { EffectHandlers } from '@almadar/shell-runtime/runtime/types';
import type { DeferredCallOutcome } from '../../kernel/host.js';
import { nativeMemoryPersistence } from './native-memory.js';
import { persistedMemory, type BrowserDatabase } from './persisted-memory.js';
import type { EventTransport } from '@almadar/shell-runtime/client/EventTransport';
import { createLocalStoreTransport, localStorePersistence, openLocalKernel } from './local-store-transport.js';
import { createLogger } from '@almadar/logger';

/** One browser database per app and viewer locale, so a visitor's records stay in one language. */
export function browserStoreName(appName: string, locale: string | undefined): string {
  return locale !== undefined ? `almadar:${appName}:${locale}` : `almadar:${appName}`;
}

/** The rows of a browser-stored program, filed by collection: `persistedMemory`'s database over the app's IndexedDB. */
export interface BrowserStore extends BrowserDatabase {
  /** The kernel's store for each browser-stored entity. */
  stores: StoreNames;
  close(): void;
}

/** Each browser-stored entity and the store its rows live in, as the kernel names them (`KernelEngine.browserStores`). */
export type StoreNames = Readonly<Record<string, string>>;

/** Open the store, its object stores the kernel's own list; `null` when no entity is browser-stored. Every entity bound to one collection shares its rows. */
export async function openBrowserStore(
  databaseName: string,
  schema: OrbitalSchema,
  kernel: KernelModule,
  factory?: IDBFactory,
): Promise<BrowserStore | null> {
  const stores = KernelEngine.browserStores(kernel, schema);
  if (Object.keys(stores).length === 0) return null;
  const idb = factory ?? globalThis.indexedDB;
  if (!idb) throw new Error('IndexedDbPersistence: this environment has no IndexedDB');
  const listed = new Set(Object.values(stores));
  // A row is asked for by its entity, or by the store the kernel names for it (the kernel's own writes).
  const table = (name: string): string => {
    const store = stores[name];
    if (store !== undefined) return store;
    if (listed.has(name)) return name;
    throw new Error(`browser store "${databaseName}": no browser-stored entity or store is named "${name}"`);
  };
  const database = await IndexedDbPersistence.open({
    databaseName,
    entityTypes: [...listed],
    factory: idb,
  });
  return {
    create: async (entityType, data) => database.create(table(entityType), data),
    delete: async (entityType, id) => database.delete(table(entityType), id),
    list: async (entityType) => database.list(table(entityType)),
    written: async (entityType) => database.written(table(entityType)),
    stores,
    close: () => database.close(),
  };
}

function browserEntities(orbitals: readonly OrbitalDefinition[]): OrbitalEntity[] {
  return orbitals.flatMap(orbitalInlineEntities).filter(storesRowsInBrowser);
}

export interface BrowserStoreTransportOptions {
  databaseName: string;
  schema: OrbitalSchema;
  /** The initialised `@almadar/kernel` module the store's legs run on. */
  kernel: KernelModule;
  factory?: IDBFactory;
  /** The viewer's locale: a first visit starts with the entity's `instances` written for it. */
  locale?: string;
  /** Answers the program's calls to browser-only services (the client's web-hosted integrations). */
  callService?: EffectHandlers['callService'];
  /** The secret, random and credential ports of a leg (`createBrowserSecretPorts`). */
  secretPorts?: SecretPorts;
  /** The host's `os` port (`createFetchOsHost(fetch)`); absent, every `os` ask of a leg is denied. */
  os?: OsHostPort;
  /** The browser's GPU answerer (the kernel module's `GpuHost`), installed into the kernel; absent, every `gpu/` ask answers `unsupported`. */
  gpu?: KernelHostPorts['gpu'];
}

export async function openBrowserStoreTransport(options: BrowserStoreTransportOptions): Promise<EventTransport> {
  const stored = await openBrowserStore(options.databaseName, options.schema, options.kernel, options.factory);
  if (stored === null && options.callService === undefined) {
    throw new Error(`openBrowserStoreTransport: schema "${options.schema.name}" declares no browser-stored entity`);
  }
  // Legs that only call browser-only services keep no rows of their own.
  const memory = nativeMemoryPersistence(options.kernel);
  const persistence = stored === null ? memory : localStorePersistence(stored.stores, await persistedMemory(options.kernel, stored, browserEntities(options.schema.orbitals), stored.stores, options.locale), memory);
  return createLocalStoreTransport({
    kernelEngine: openLocalKernel({
      kernel: options.kernel,
      schema: options.schema,
      halves: 'split',
      persistence,
      // This transport runs legs only and keeps no wake timer.
      clockMoved: () => undefined,
      ...(options.callService !== undefined ? { callService: options.callService } : {}),
      ...(options.secretPorts !== undefined ? { secretPorts: options.secretPorts } : {}),
      ...(options.os !== undefined ? { os: options.os } : {}),
      ...(options.gpu !== undefined ? { gpu: options.gpu } : {}),
    }),
    ...(options.locale !== undefined ? { locale: () => options.locale } : {}),
  });
}

/**
 * A compiled client's bundled `browserSchema.json`, served on the kernel like any local host. The program is the
 * resolved `orb` output: the kernel validates it when it registers, so the host does not parse it again.
 */
export function openBundledBrowserStore(schema: OrbitalSchema, kernel: KernelModule, locale?: string, callService?: EffectHandlers['callService'], secretPorts?: SecretPorts, os?: OsHostPort): Promise<EventTransport> {
  return openBrowserStoreTransport({
    databaseName: browserStoreName(schema.name, locale),
    schema,
    ...(locale !== undefined ? { locale } : {}),
    kernel,
    ...(callService !== undefined ? { callService } : {}),
    ...(secretPorts !== undefined ? { secretPorts } : {}),
    ...(os !== undefined ? { os } : {}),
  });
}

export interface BrowserHostOptions {
  databaseName: string;
  schema: OrbitalSchema;
  /** Whether another kernel runs the other half of the program (EXEC-TICK-3). */
  halves: ProgramHalves;
  /** Answers every `call-service` of the program (the host's browser integrations). */
  callService: EffectHandlers['callService'];
  /** The secret, random and credential ports of the program (`createBrowserSecretPorts`). */
  secretPorts?: SecretPorts;
  /** The on-device model and embedder `browser/prompt` and `browser/embed` ask (the host plugs its Prompt API and embedder in here). */
  onDevice?: OnDeviceModelPorts;
  /** The initialised `@almadar/kernel` module the program runs on; this host answers its I/O. */
  kernel: KernelModule;
  /** The browser's tabs for the `browser/tab-*` effects; absent, a tab ask fails `unavailable`. */
  tabs?: BrowserTabPort;
  /** The host's `os` port (`createFetchOsHost(fetch)`): the browser's only os operation is `os/fetch`; absent, every `os` ask is denied. */
  os?: OsHostPort;
  /** The browser's GPU answerer (the kernel module's `GpuHost`), installed into the kernel: every `gpu/` ask is answered there and its bytes never reach this host; absent, a `gpu/` ask answers `unsupported`. */
  gpu?: KernelHostPorts['gpu'];
  factory?: IDBFactory;
  /** The viewer's locale: a first visit starts with the entity's `instances` written for it. */
  locale?: string;
}

/** A declared input the host ran, with its result; no view asked for it. */
export type InputDispatchListener = (orbital: string, request: EventRequest, response: EventResponse) => void;

export interface BrowserHost extends EventTransport {
  /** Hear every declared input and tick firing the host runs (e.g. a watched page element), to show it in open views. */
  onInputDispatched(listener: InputDispatchListener): () => void;
  /** The kernel's mounts for a client opening `routePath` (EXEC-ENDPOINT-3). */
  routeMounts(routePath: string): MountSeed[];
  /** Stop the program's ticks. */
  close(): void;
}

/** The host runs the program's ticks (LOLO §11): each firing is one `runTick` request in the host's queue. */
const tickLog = createLogger('almadar:runtime:browser-host:ticks');
const queueLog = createLogger('almadar:runtime:browser-host:queue');

/**
 * Host a whole program in a browser context with no server (an extension's service worker): its
 * browser-stored entities in IndexedDB, any other rows in memory, and every `call-service` answered
 * by `callService`. The host holds the circuit state itself.
 */
export async function openBrowserHost(options: BrowserHostOptions): Promise<BrowserHost> {
  const browserStore = await openBrowserStore(options.databaseName, options.schema, options.kernel, options.factory);
  const memory = nativeMemoryPersistence(options.kernel);
  const persistence = browserStore === null ? memory : localStorePersistence(browserStore.stores, await persistedMemory(options.kernel, browserStore, browserEntities(options.schema.orbitals), browserStore.stores, options.locale), memory);
  const { schema } = options;
  const listeners = new Set<InputDispatchListener>();

  // The host's one wake timer, at the instant the kernel names: asked after every request and whenever the kernel says the clock moved. Nothing due, no timer.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  function arm(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (closed) return;
    const inMs = kernelEngine.nextWakeInMs(performance.now());
    if (inMs !== undefined) timer = setTimeout(wake, inMs);
  }
  const send: EventTransport['send'] = async (orbital, request) => {
    try {
      return await local.send(orbital, request);
    } finally {
      arm();
    }
  };

  // The kernel orders every request (EXEC-CONC-2): this host sends each as it arrives and never holds a turn.
  const servicePorts: KernelHostPorts['servicePorts'] = (caller, user, message) => {
    return {
      caller,
      inputs: () => kernelEngine.externalInputs(),
      readableEntities: () => kernelEngine.readableEntities(),
      dispatchInput: (orbital, request) => {
        const verdict = kernelEngine.admitInput(orbital, request);
        if ('refused' in verdict) return Promise.resolve(verdict.refused);
        return send(orbital, verdict.admitted).then((response) => {
          for (const listener of listeners) listener(orbital, verdict.admitted, response);
          return response;
        });
      },
      read: (entity) => kernelEngine.readEntityRows(entity, user, { orbital: caller.orbital }),
      message,
    };
  };
  let deferred: ((call: DeferredCallOutcome) => void) | undefined;
  const kernelEngine = openLocalKernel({
    kernel: options.kernel,
    schema,
    halves: options.halves,
    persistence,
    clockMoved: arm,
    callService: options.callService,
    servicePorts,
    deferCallOutcome: () => deferred,
    ...(options.secretPorts !== undefined ? { secretPorts: options.secretPorts } : {}),
    ...(options.onDevice !== undefined ? { onDevice: options.onDevice } : {}),
    ...(options.tabs !== undefined ? { tabs: options.tabs } : {}),
    ...(options.os !== undefined ? { os: options.os } : {}),
    ...(options.gpu !== undefined ? { gpu: options.gpu } : {}),
  });
  const local = createLocalStoreTransport({ kernelEngine });
  // A follow-on call's outcome runs as a dispatch of its own, which the kernel queues behind the lane, and shows in open views.
  deferred = ({ orbital, request }) => {
    void send(orbital, request).then((response) => {
      for (const listener of listeners) listener(orbital, request, response);
    }).catch((error: Error) => {
      queueLog.error('deferred-outcome:failed', { orbital, event: request.event, trait: request.targetTrait, error: error.message });
    });
  };

  // The kernel's one tick clock decides what is due and builds each `runTick` request; the host evaluates what it hands back.
  const fire = (orbitalName: string, request: EventRequest): void => {
    void send(orbitalName, request).then((response) => {
      for (const listener of listeners) listener(orbitalName, request, response);
    }).catch((error: Error) => {
      tickLog.error('tick:failed', { orbital: orbitalName, trait: request.targetTrait, tick: request.tick, error: error.message });
    });
  };
  function wake(): void {
    timer = undefined;
    for (const [orbitalName, requests] of Object.entries(kernelEngine.driveDue(performance.now()).requests)) {
      for (const request of requests) fire(orbitalName, request);
    }
    arm();
  }
  arm();

  return {
    ...local,
    send,
    post: (orbital, request) => local.post(orbital, request).finally(() => arm()),
    onInputDispatched(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    routeMounts: (routePath) => kernelEngine.routeMounts(routePath),
    close() {
      closed = true;
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}
