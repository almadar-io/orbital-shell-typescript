/**
 * The browser store of a program's `[persistent: x, browser]` entities, opened once, and the in-process transport its legs run through. The runtime
 * host (`useBrowserStore`) and compiled static clients both open it here.
 */
import type { BrowserTabPort, OnDeviceModelPorts, OrbitalEntity, OrbitalDefinition, EventRequest, EventResponse, OrbitalSchema } from '@almadar/core';
import { getTraitName, orbitalInlineEntities, storesRowsInBrowser } from '@almadar/core';
import type { KernelHostPorts } from '../../kernel/host.js';
import type { OsHostPort } from '@almadar/shell-runtime/kernel/os-port';
import type { SecretPorts } from '@almadar/shell-runtime/kernel/secret-ports';
import type { ProgramHalves } from '@almadar/shell-runtime/kernel/wire';
import type { KernelModule } from '../../lib/kernel-wire.js';
import { KernelEngine } from '@almadar/shell-runtime/kernel/engine';
import { IndexedDbPersistence } from '@almadar/shell-browser/storage';
import type { EffectHandlers } from '@almadar/shell-runtime/runtime/types';
import { nativeMemoryPersistence } from './native-memory.js';
import { seedBrowserStore, type BrowserDatabase } from './persisted-memory.js';
import type { EventTransport } from '@almadar/shell-runtime/client/EventTransport';
import { createClockedLocalTransport, createLocalStoreTransport, localStorePersistence, openLocalKernel } from './local-store-transport.js';

/** One browser database per app and viewer locale, so a visitor's records stay in one language. */
export function browserStoreName(appName: string, locale: string | undefined): string {
  return locale !== undefined ? `almadar:${appName}:${locale}` : `almadar:${appName}`;
}

/** The rows of a browser-stored program, filed by collection, over the app's IndexedDB: the only copy, shared by every tab. */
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
    update: async (entityType, id, data) => database.update(table(entityType), id, data),
    delete: async (entityType, id) => database.delete(table(entityType), id),
    getById: async (entityType, id) => database.getById(table(entityType), id),
    list: async (entityType, limit) => database.list(table(entityType), limit),
    writeCapabilities: (entityType) => database.writeCapabilities(table(entityType)),
    written: async (entityType) => database.written(table(entityType)),
    commitRows: async (rows) => database.commitRows(rows.map((row) => ({ ...row, entityType: table(row.entityType) }))),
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
  if (stored !== null) await seedBrowserStore(options.kernel, stored, browserEntities(options.schema.orbitals), stored.stores, options.locale);
  const persistence = stored === null ? memory : localStorePersistence(stored.stores, stored, memory);
  return createLocalStoreTransport({
    kernelEngine: openLocalKernel({
      kernel: options.kernel,
      schema: options.schema,
      halves: 'store',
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
  /** Send the kernel's mounts for a client opening `routePath` (EXEC-ENDPOINT-3), one request per orbital, none waiting on another. */
  mountRoute(routePath: string): Promise<EventResponse[]>;
  /** Stop the program's ticks. */
  close(): void;
}

/**
 * Host a whole program in a browser context with no server (an extension's service worker): its
 * browser-stored entities in IndexedDB, any other rows in memory, and every `call-service` answered
 * by `callService`. The host holds the circuit state itself.
 */
export async function openBrowserHost(options: BrowserHostOptions): Promise<BrowserHost> {
  const browserStore = await openBrowserStore(options.databaseName, options.schema, options.kernel, options.factory);
  const memory = nativeMemoryPersistence(options.kernel);
  if (browserStore !== null) await seedBrowserStore(options.kernel, browserStore, browserEntities(options.schema.orbitals), browserStore.stores, options.locale);
  const persistence = browserStore === null ? memory : localStorePersistence(browserStore.stores, browserStore, memory);
  const { schema } = options;
  let kernelEngine: KernelEngine;

  // The kernel orders every request (EXEC-CONC-2): this host sends each as it arrives and never holds a turn.
  const servicePorts: KernelHostPorts['servicePorts'] = (caller, user, message) => {
    return {
      caller,
      inputs: () => kernelEngine.externalInputs(),
      readableEntities: () => kernelEngine.readableEntities(),
      dispatchInput: (orbital, request) => {
        const verdict = kernelEngine.admitInput(orbital, request);
        if ('refused' in verdict) return Promise.resolve(verdict.refused);
        return local.dispatchOwn(orbital, verdict.admitted);
      },
      read: (entity) => kernelEngine.readEntityRows(entity, user, { orbital: caller.orbital }),
      message,
    };
  };
  const local = createClockedLocalTransport({
    open: (ports) => (kernelEngine = openLocalKernel({
      kernel: options.kernel,
      schema,
      halves: options.halves,
      persistence,
      ...ports,
      callService: options.callService,
      servicePorts,
      ...(options.secretPorts !== undefined ? { secretPorts: options.secretPorts } : {}),
      ...(options.onDevice !== undefined ? { onDevice: options.onDevice } : {}),
      ...(options.tabs !== undefined ? { tabs: options.tabs } : {}),
      ...(options.os !== undefined ? { os: options.os } : {}),
      ...(options.gpu !== undefined ? { gpu: options.gpu } : {}),
    })),
  });
  const stopClock = local.runClock();

  return {
    ...local,
    onInputDispatched: (listener) => local.onDispatched(listener),
    mountRoute: (routePath) => {
      const seeds = kernelEngine.routeMounts(routePath);
      return Promise.all(schema.orbitals.flatMap((orbital) => {
        const owned = new Set((orbital.traits ?? []).map(getTraitName));
        const mount = seeds.filter((seed) => owned.has(seed.trait));
        const first = mount[0];
        return first === undefined ? [] : [local.send(orbital.name, { event: first.event, mount, payload: {} })];
      }));
    },
    close: stopClock,
  };
}
