/**
 * The browser store of a program's `[persistent: x, browser]` entities, opened once, and the in-process transport its legs run through. The runtime
 * host (`useBrowserStore`) and compiled static clients both open it here.
 */
import type { BrowserTabPort, EntityRow, MountSeed, OnDeviceModelPorts, OrbitalEntity, OrbitalDefinition, EventRequest, EventResponse, OrbitalSchema } from '@almadar/core';
import { orbitalInlineEntities, storesRowsInBrowser } from '@almadar/core';
import type { KernelHostPorts } from '../../kernel/host.js';
import type { OsHostPort } from '@almadar/shell-runtime/kernel/os-port';
import type { SecretPorts } from '@almadar/shell-runtime/kernel/secret-ports';
import type { KernelModule } from '../../lib/kernel-wire.js';
import { IndexedDbPersistence } from '@almadar/shell-browser/storage';
import type { EffectHandlers } from '@almadar/shell-runtime/runtime/types';
import type { DeferredCallOutcome } from '../../kernel/host.js';
import { nativeMemoryPersistence } from './native-memory.js';
import { persistedMemory, type BrowserDatabase } from './persisted-memory.js';
import type { EventTransport } from '@almadar/shell-runtime/client/EventTransport';
import { createLocalStoreTransport, localStorePersistence, openLocalKernel } from './local-store-transport.js';
import { tickEventKey } from '@almadar/core';
import { createLogger } from '@almadar/logger';

/** One browser database per app and viewer locale, so a visitor's records stay in one language. */
export function browserStoreName(appName: string, locale: string | undefined): string {
  return locale !== undefined ? `almadar:${appName}:${locale}` : `almadar:${appName}`;
}

/** The rows of a browser-stored program, filed by collection: `persistedMemory`'s database over the app's IndexedDB. */
export interface BrowserStore extends BrowserDatabase {
  close(): void;
}

/** The table an entity's rows live in: its declared collection, else its name (`EntitySource::entity_types`, `bind_program_rows`). */
function tableOf(entity: OrbitalEntity): string {
  return entity.collection ?? entity.name;
}

/**
 * Rows once filed under an entity's type name move into the entity's collection store. A type-named store that is also
 * some entity's collection already holds collection rows and stays. A row already in the collection store wins over its
 * old copy.
 */
async function moveTypeStores(factory: IDBFactory, databaseName: string, entities: readonly OrbitalEntity[]): Promise<void> {
  const collections = new Set(entities.map(tableOf));
  const current = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(databaseName);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const stale = entities.filter((e) => tableOf(e) !== e.name && !collections.has(e.name) && current.objectStoreNames.contains(e.name));
  const next = current.version + 1;
  current.close();
  if (stale.length === 0) return;
  await new Promise<void>((resolve, reject) => {
    const req = factory.open(databaseName, next);
    req.onupgradeneeded = () => {
      const db = req.result;
      const tx = req.transaction;
      if (tx === null) return;
      const moveOne = (index: number): void => {
        const entity = stale[index];
        if (entity === undefined) return;
        const target = tableOf(entity);
        if (!db.objectStoreNames.contains(target)) db.createObjectStore(target, { keyPath: 'id' });
        const old = tx.objectStore(entity.name);
        const destination = tx.objectStore(target);
        const rows = old.getAll();
        rows.onsuccess = () => {
          const keys = destination.getAllKeys();
          keys.onsuccess = () => {
            const present = new Set(keys.result);
            for (const row of rows.result) if (!present.has(row.id)) destination.put(row);
            db.deleteObjectStore(entity.name);
            moveOne(index + 1);
          };
        };
      };
      moveOne(0);
    };
    req.onsuccess = () => {
      req.result.close();
      resolve();
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error(`browser store "${databaseName}" is open in another context and cannot be upgraded`));
  });
}

/** Rows a lazily loaded page once kept in a database of its own move into its app's database; a row the app's database already holds wins. */
async function adoptDatabase(
  factory: IDBFactory,
  formerName: string,
  entities: readonly OrbitalEntity[],
  target: { list(table: string): Promise<EntityRow[]>; create(table: string, row: EntityRow): Promise<{ id: string }> },
): Promise<void> {
  await moveTypeStores(factory, formerName, entities);
  const tables = [...new Set(entities.map(tableOf))];
  const former = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(formerName);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const held = new Map<string, EntityRow[]>();
  try {
    for (const table of tables) {
      if (!former.objectStoreNames.contains(table)) continue;
      const rows = await new Promise<EntityRow[]>((resolve, reject) => {
        const req = former.transaction(table, 'readonly').objectStore(table).getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      held.set(table, rows);
    }
  } finally {
    former.close();
  }
  for (const [table, rows] of held) {
    const present = new Set((await target.list(table)).map((row) => row.id));
    for (const row of rows) if (!present.has(row.id)) await target.create(table, row);
  }
  await new Promise<void>((resolve, reject) => {
    const req = factory.deleteDatabase(formerName);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error(`browser store "${formerName}" is open in another context and cannot be removed`));
  });
}

/** Open the store; `null` when no entity is browser-stored. Every entity bound to one collection shares its rows. A program once filed under `formerDatabaseName` has its rows moved in. */
export async function openBrowserStore(
  databaseName: string,
  orbitals: readonly OrbitalDefinition[],
  factory?: IDBFactory,
  formerDatabaseName?: string,
): Promise<BrowserStore | null> {
  const entities = orbitals.flatMap(orbitalInlineEntities).filter(storesRowsInBrowser);
  if (entities.length === 0) return null;
  const idb = factory ?? globalThis.indexedDB;
  if (!idb) throw new Error('IndexedDbPersistence: this environment has no IndexedDB');
  await moveTypeStores(idb, databaseName, entities);
  const tables = new Map(entities.map((e) => [e.name, tableOf(e)]));
  const table = (entityType: string): string => tables.get(entityType) ?? entityType;
  const database = await IndexedDbPersistence.open({
    databaseName,
    entityTypes: [...new Set(tables.values())],
    factory: idb,
  });
  if (formerDatabaseName !== undefined && formerDatabaseName !== databaseName) {
    await adoptDatabase(idb, formerDatabaseName, entities, database);
  }
  return {
    create: (entityType, data) => database.create(table(entityType), data),
    delete: (entityType, id) => database.delete(table(entityType), id),
    list: (entityType) => database.list(table(entityType)),
    changes: () => database.changes(),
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
  const stored = await openBrowserStore(options.databaseName, options.schema.orbitals, options.factory);
  if (stored === null && options.callService === undefined) {
    throw new Error(`openBrowserStoreTransport: schema "${options.schema.name}" declares no browser-stored entity`);
  }
  // Legs that only call browser-only services keep no rows of their own.
  const memory = nativeMemoryPersistence(options.kernel);
  const persistence = localStorePersistence(options.schema, stored === null ? memory : await persistedMemory(options.kernel, stored, browserEntities(options.schema.orbitals), options.locale), memory);
  return createLocalStoreTransport({
    kernelEngine: openLocalKernel({
      kernel: options.kernel,
      schema: options.schema,
      persistence,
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
  const browserStore = await openBrowserStore(options.databaseName, options.schema.orbitals, options.factory);
  const memory = nativeMemoryPersistence(options.kernel);
  const persistence = localStorePersistence(options.schema, browserStore === null ? memory : await persistedMemory(options.kernel, browserStore, browserEntities(options.schema.orbitals), options.locale), memory);
  const { schema } = options;
  let transport: EventTransport | undefined;
  const listeners = new Set<InputDispatchListener>();

  // The kernel orders every request (EXEC-CONC-2): this host sends each as it arrives and never holds a turn.
  const servicePorts: KernelHostPorts['servicePorts'] = (caller, user, message) => {
    return {
      caller,
      inputs: () => kernelEngine.externalInputs(),
      readableEntities: () => kernelEngine.readableEntities(),
      dispatchInput: (orbital, request) => {
        const host = transport;
        if (!host) return Promise.reject(new Error('openBrowserHost: the host is not open yet'));
        const verdict = kernelEngine.admitInput(orbital, request);
        if ('refused' in verdict) return Promise.resolve(verdict.refused);
        return host.send(orbital, verdict.admitted).then((response) => {
          for (const listener of listeners) listener(orbital, verdict.admitted, response);
          return response;
        });
      },
      read: async (entity) => kernelEngine.readRows(entity, await persistence.list(entity), user),
      message,
    };
  };
  let deferred: ((call: DeferredCallOutcome) => void) | undefined;
  const kernelEngine = openLocalKernel({
    kernel: options.kernel,
    schema,
    persistence,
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
  transport = local;
  // A follow-on call's outcome runs as a dispatch of its own, which the kernel queues behind the lane, and shows in open views.
  deferred = (call) => {
    const request: EventRequest = {
      event: call.event,
      ...(call.payload !== undefined ? { payload: call.payload } : {}),
      ...(call.heldPayload !== undefined ? { heldPayload: call.heldPayload } : {}),
      targetTrait: call.traitName,
      ...(call.entityId !== undefined ? { entityId: call.entityId } : {}),
      ...(call.originClientId !== undefined ? { clientId: call.originClientId } : {}),
      ...(call.locale !== undefined ? { locale: call.locale } : {}),
    };
    void local.send(call.orbital, request).then((response) => {
      for (const listener of listeners) listener(call.orbital, request, response);
    }).catch((error: Error) => {
      queueLog.error('deferred-outcome:failed', { orbital: call.orbital, event: call.event, trait: call.traitName, error: error.message });
    }).finally(() => arm());
  };

  const runnable = new Map<string, { orbitalName: string; traitName: string; tickName: string }>();
  for (const trait of kernelEngine.programSurface().traits) {
    for (const tick of trait.ticks) {
      runnable.set(`${trait.name}::${tick.name}`, { orbitalName: trait.orbital, traitName: trait.name, tickName: tick.name });
    }
  }
  // The kernel's one tick clock decides what is due; a firing waits its turn, and while one is queued or running the
  // next is skipped, not piled up.
  const firing = new Set<string>();
  const fire = (key: string, tick: { orbitalName: string; traitName: string; tickName: string }): void => {
    if (firing.has(key)) return;
    firing.add(key);
    // Fired as a `runTick` request, so the tick runs where every transition runs: the gate, its
    // effects, and its emits through the dispatch's own fan-out.
    const request: EventRequest = {
      event: tickEventKey(tick.tickName),
      runTick: { trait: tick.traitName, tick: tick.tickName },
      targetTrait: tick.traitName,
      tick: tick.tickName,
    };
    void local.send(tick.orbitalName, request).then((response) => {
      if (response.transitioned) for (const listener of listeners) listener(tick.orbitalName, request, response);
    }).catch((error: Error) => {
      tickLog.error('tick:failed', { orbital: tick.orbitalName, trait: tick.traitName, tick: tick.tickName, error: error.message });
    }).finally(() => {
      firing.delete(key);
      arm();
    });
  };
  // The host sleeps until the instant the kernel's clock names, asked again after every request (one may arm a deadline).
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const arm = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (closed || runnable.size === 0) return;
    const inMs = kernelEngine.nextWakeInMs(performance.now());
    if (inMs !== undefined) timer = setTimeout(wake, inMs);
  };
  const wake = (): void => {
    timer = undefined;
    for (const due of Object.values(kernelEngine.wake(performance.now()).ticks).flat()) {
      const key = `${due.trait}::${due.tick}`;
      const tick = runnable.get(key);
      if (tick !== undefined) fire(key, tick);
    }
    arm();
  };
  arm();

  return {
    ...local,
    send: async (orbital, request) => {
      try {
        return await local.send(orbital, request);
      } finally {
        arm();
      }
    },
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
