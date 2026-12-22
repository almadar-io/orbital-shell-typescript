/**
 * The `kv` port of a browser kernel host: `kv/get|put|delete|scan|batch` over IndexedDB, with no Node builtin in sight.
 * The grant check is the Rust `OsGrants` kv requirement, passed in as `allows`; this file only maps a verified request.
 * One IndexedDB database per app and partition (`kv:<app>:<partition>`; the web client passes the fixed partition `device`, never the viewer's locale), one object store per kv store, out-of-line string keys.
 */
import { kernelEvaluator, type JsonValue, type KernelEvaluator } from '@almadar/core';
import type { OsError, OsErrorKind, Settled } from '@almadar/core/kernel-wire';

export type KvOp = 'kv/get' | 'kv/put' | 'kv/delete' | 'kv/scan' | 'kv/batch';
export type KvMode = 'read' | 'write';

/** One thing a `kv/` call needs from the program's grants: the JSON of the Rust `kv` requirement. */
export interface KvRequirement {
  need: 'kv';
  store: string;
  mode: KvMode;
}

export interface KvHostPort {
  answer(op: KvOp, args: JsonValue[]): Promise<Settled<JsonValue, OsError>>;
  defer?(op: KvOp, args: JsonValue[], key: string, deliver: (outcome: Settled<JsonValue, OsError>) => void): Settled<null, OsError>;
  cancel?(key: string): boolean;
  close(): void;
}

export interface KvWebOptions {
  app: string;
  /** The locale whose database answers; a getter is read per ask, so one port follows the page's locale. */
  locale: string | (() => string);
  /** Defaults to `globalThis.indexedDB`; a host without one answers every ask `unsupported`. */
  factory?: IDBFactory;
  /** The wasm grant decision (`OsGrants` kv requirement). Absent means every request is allowed. */
  allows?: (need: KvRequirement) => boolean;
  /** The kernel that checks every ask and orders every scan; defaults to the installed `kernelEvaluator()`. */
  kernel?: Pick<KernelEvaluator, 'kvCheckRequest' | 'kvOrderScan'>;
  /** Fails an ask with `timeout` when storage has not answered in this many milliseconds. */
  timeoutMs?: number;
}

/** The namespace a kv store lives under: `kv:<app>:<locale>:<store>`. */
export function kvNamespace(app: string, locale: string, store: string): string {
  return `kv:${app}:${locale}:${store}`;
}

/** The IndexedDB database that holds every kv store of one app and locale. */
export function kvDatabaseName(app: string, locale: string): string {
  return `kv:${app}:${locale}`;
}

class KvFailure extends Error {
  constructor(readonly kind: OsErrorKind, message: string) {
    super(message);
  }
}

function fail(kind: OsErrorKind, message: string): Settled<never, OsError> {
  return { error: { kind, message } };
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('transaction aborted'));
  });
}

function openDatabase(factory: IDBFactory, name: string, version: number | undefined, stores: readonly string[]): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = version === undefined ? factory.open(name) : factory.open(name, version);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const store of stores) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    // Blocked is a notice: the open completes once the other connection closes on versionchange.
  });
}

/** The partition the web client keeps an app's device data in; the viewer's locale is no part of the key. */
export const KV_DEVICE_PARTITION = 'device';
/** The partition that keeps the viewer's chosen locale: it is not a per-locale database and stays. */
const KV_SESSION_PARTITION = 'session';

function deleteDatabase(factory: IDBFactory, name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = factory.deleteDatabase(name);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error(`kv: database "${name}" is held open and cannot be deleted`));
  });
}

export class KvWebPort implements KvHostPort {
  private db: IDBDatabase | null = null;
  private legacySwept = false;
  private lane: Promise<void> = Promise.resolve();
  private closed = false;
  private readonly pending = new Map<string, { cancelled: boolean }>();

  constructor(private readonly options: KvWebOptions) {}

  private factory(): IDBFactory | undefined {
    return this.options.factory ?? globalThis.indexedDB;
  }

  /** One connection, which steps aside when another connection adds a store, so the next call reopens it. */
  private async connect(factory: IDBFactory, name: string, version: number | undefined, store: string): Promise<IDBDatabase> {
    const db = await openDatabase(factory, name, version, [store]);
    db.onversionchange = () => {
      db.close();
      if (this.db === db) this.db = null;
    };
    return db;
  }

  /** Open the database and create the store when missing, with a version bump. Runs inside the lane, so no call of this port has a transaction open on the connection it closes. */
  private async handle(store: string): Promise<IDBDatabase> {
    const factory = this.factory();
    if (!factory) throw new KvFailure('unsupported', 'kv: this host has no IndexedDB');
    const locale = typeof this.options.locale === 'function' ? this.options.locale() : this.options.locale;
    const name = kvDatabaseName(this.options.app, locale);
    if (this.db !== null && this.db.name !== name) {
      this.db.close();
      this.db = null;
    }
    let db = this.db ?? (await this.connect(factory, name, undefined, store));
    if (!db.objectStoreNames.contains(store)) {
      const next = db.version + 1;
      db.close();
      this.db = null;
      db = await this.connect(factory, name, next, store);
    }
    this.db = db;
    if (locale === KV_DEVICE_PARTITION && !this.legacySwept) {
      await this.dropLegacy(factory);
      this.legacySwept = true;
    }
    return db;
  }

  /** The per-locale databases (`kv:<app>:<locale>`) an earlier layout left beside the device database: opening the device database retires them. */
  private async dropLegacy(factory: IDBFactory): Promise<void> {
    if (typeof factory.databases !== 'function') return;
    const prefix = `kv:${this.options.app}:`;
    const keep = new Set([kvDatabaseName(this.options.app, KV_DEVICE_PARTITION), kvDatabaseName(this.options.app, KV_SESSION_PARTITION)]);
    const all = await factory.databases();
    for (const info of all) {
      const name = info.name;
      if (name !== undefined && name.startsWith(prefix) && !keep.has(name)) await deleteDatabase(factory, name);
    }
  }

  /** Calls of one port run one at a time: a store added mid-flight would otherwise close the connection under another call's transaction. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const next = this.lane.then(work);
    this.lane = next.then(() => undefined, () => undefined);
    return next;
  }

  private async run(op: KvOp, args: JsonValue[]): Promise<JsonValue> {
    if (this.closed) throw new KvFailure('closed', 'kv: the host is closed');
    const kernel = this.options.kernel ?? kernelEvaluator();
    const checked = kernel.kvCheckRequest(op, args);
    if ('error' in checked) throw new KvFailure(checked.error.kind, checked.error.message);
    const { store, mode, action } = checked.ok;
    if (this.options.allows && !this.options.allows({ need: 'kv', store, mode })) {
      throw new KvFailure('denied', `kv: no ${mode} grant for store "${store}"`);
    }
    const db = await this.handle(store);
    switch (action.kind) {
      case 'get': {
        const tx = db.transaction(store, 'readonly');
        const objectStore = tx.objectStore(store);
        if ((await request(objectStore.count(action.key))) === 0) return { found: false };
        return { found: true, value: await request<JsonValue>(objectStore.get(action.key)) };
      }
      case 'put': {
        const tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).put(action.value, action.key);
        await done(tx);
        return { storedKey: action.key };
      }
      case 'delete': {
        const tx = db.transaction(store, 'readwrite');
        const objectStore = tx.objectStore(store);
        const existed = (await request(objectStore.count(action.key))) > 0;
        objectStore.delete(action.key);
        await done(tx);
        return { existed };
      }
      case 'scan': {
        const tx = db.transaction(store, 'readonly');
        const found: Array<{ key: string; value: JsonValue }> = [];
        await new Promise<void>((resolve, reject) => {
          const cursor = tx.objectStore(store).openCursor(action.prefix === '' ? undefined : IDBKeyRange.lowerBound(action.prefix));
          cursor.onerror = () => reject(cursor.error);
          cursor.onsuccess = () => {
            const at = cursor.result;
            if (!at) return resolve();
            const key = String(at.key);
            if (!key.startsWith(action.prefix)) return resolve();
            found.push({ key, value: at.value as JsonValue });
            at.continue();
          };
        });
        return { entries: kernel.kvOrderScan(found, action.prefix, action.limit).map(({ key, value }): JsonValue => ({ key, value })) };
      }
      case 'batch': {
        if (action.ops.length === 0) return { applied: 0 };
        const tx = db.transaction(store, 'readwrite');
        const objectStore = tx.objectStore(store);
        const finished = done(tx);
        try {
          for (const item of action.ops) {
            if (item.kind === 'put') objectStore.put(item.value, item.key);
            else objectStore.delete(item.key);
          }
        } catch (cause) {
          tx.abort();
          await finished.catch(() => undefined);
          throw cause;
        }
        await finished;
        return { applied: action.ops.length };
      }
    }
  }

  async answer(op: KvOp, args: JsonValue[]): Promise<Settled<JsonValue, OsError>> {
    try {
      const work = this.serial(() => this.run(op, args));
      const timeoutMs = this.options.timeoutMs;
      if (timeoutMs === undefined) return { ok: await work };
      let timer: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new KvFailure('timeout', `kv: no answer in ${timeoutMs} ms`)), timeoutMs);
      });
      try {
        return { ok: await Promise.race([work, limit]) };
      } finally {
        clearTimeout(timer);
      }
    } catch (cause) {
      if (cause instanceof KvFailure) return fail(cause.kind, cause.message);
      return fail('io', cause instanceof Error ? cause.message : String(cause));
    }
  }

  defer(op: KvOp, args: JsonValue[], key: string, deliver: (outcome: Settled<JsonValue, OsError>) => void): Settled<null, OsError> {
    if (this.closed) return fail('closed', 'kv: the host is closed');
    if (this.pending.has(key)) return fail('invalid', `kv: a call with key "${key}" is already pending`);
    const entry = { cancelled: false };
    this.pending.set(key, entry);
    void this.answer(op, args).then((outcome) => {
      if (this.pending.get(key) === entry) this.pending.delete(key);
      if (!entry.cancelled) deliver(outcome);
    });
    return { ok: null };
  }

  cancel(key: string): boolean {
    const entry = this.pending.get(key);
    if (!entry) return false;
    entry.cancelled = true;
    this.pending.delete(key);
    return true;
  }

  close(): void {
    this.closed = true;
    this.pending.clear();
    this.db?.close();
    this.db = null;
  }
}

export function createKvWebPort(options: KvWebOptions): KvHostPort {
  return new KvWebPort(options);
}
