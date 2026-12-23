/**
 * Blobs (EXEC-DIST-16b): a browser-bound server answer carries each SExpr-typed emit payload value as
 * `{ "$blob": n }`, its bytes after the JSON head in a length-framed body (`u32` LE length, then the part). The host
 * keeps the bytes and hands the kernel only the marker, renamed to an id of this table; the kernel releases an id once
 * it lets go of the value (`Kernel.blobsReleased()`). A marker a kernel answer names carries its bytes (`BLOB_BYTES`), so
 * a view reads what it was painted with however long it takes to draw it.
 *
 * @packageDocumentation
 */

import type { JsonValue } from '@almadar/core';

export const BLOB_MARKER = '$blob';

/** Keys the bytes on a marker a kernel answer names: a symbol key, so they are never written as JSON. */
export const BLOB_BYTES: unique symbol = Symbol('almadar.blob-bytes');

export const FRAMED_MEDIA_TYPE = 'application/vnd.almadar.framed';

export interface BlobMarker {
  readonly [BLOB_MARKER]: number;
  readonly [BLOB_BYTES]?: Uint8Array;
}

export function isBlobMarker(value: JsonValue | undefined | object): value is BlobMarker {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0] === BLOB_MARKER && typeof Reflect.get(value, BLOB_MARKER) === 'number';
}

/** The head and blobs of a framed body, as views of it. */
export function unframe(body: Uint8Array): { head: Uint8Array; blobs: Uint8Array[] } {
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const parts: Uint8Array[] = [];
  let at = 0;
  while (at < body.length) {
    if (at + 4 > body.length) throw new Error('a framed body ends inside a length');
    const length = view.getUint32(at, true);
    const start = at + 4;
    if (start + length > body.length) throw new Error(`a framed part names ${length} bytes and ${body.length - start} remain`);
    parts.push(body.subarray(start, start + length));
    at = start + length;
  }
  const [head, ...blobs] = parts;
  if (head === undefined) throw new Error('a framed body has no head');
  return { head, blobs };
}

export class BlobTable {
  private readonly blobs = new Map<number, Uint8Array>();
  private next = 1;

  /** How many blobs this host holds. */
  get size(): number {
    return this.blobs.size;
  }

  /** A framed answer: its head with each blob renamed to an id of this table, and the ids handed with it. */
  readFramed<T>(body: Uint8Array): { answer: T; handed: number[] } {
    const { head, blobs } = unframe(body);
    const ids = blobs.map((bytes) => {
      const id = this.next++;
      this.blobs.set(id, bytes);
      return id;
    });
    const text = new TextDecoder().decode(head);
    const answer = JSON.parse(text, (_key, value: JsonValue) => {
      if (!isBlobMarker(value)) return value;
      const id = ids[value[BLOB_MARKER]];
      if (id === undefined) throw new Error(`kernel wire: the answer names blob ${value[BLOB_MARKER]}, which its body does not carry`);
      return { [BLOB_MARKER]: id };
    });
    // A part the head holds more than once is written once (G-ORBITAL-CORE-375): read back as one shared object.
    if (holdsMarkerKey(text)) expandDefs(answer);
    return { answer, handed: ids };
  }

  /** A framed answer for the kernel to read (`answerFramed`): its head with each blob renamed to an id of this table, and the ids handed with it. */
  keepFramed(body: Uint8Array): { head: Uint8Array; handed: number[] } {
    const { answer, handed } = this.readFramed<JsonValue>(body);
    return { head: new TextEncoder().encode(writeDefsJson(answer)), handed };
  }

  /** The bytes of blob `id`. */
  bytes(id: number): Uint8Array {
    const bytes = this.blobs.get(id);
    if (bytes === undefined) throw new Error(`kernel wire: blob ${id} was never handed to this host, or was released`);
    return bytes;
  }

  /** `marker` with the bytes of the blob it names, for whoever is handed it. */
  held(marker: BlobMarker): BlobMarker {
    return Object.assign(marker, { [BLOB_BYTES]: this.bytes(marker[BLOB_MARKER]) });
  }

  /**
   * Blob `id` read as JSON. A part the server wrote once as `{ "$def": n, "value": … }` and then as `{ "$def": n }`
   * (G-CROSS-637) is read as one object every place names it, so the value equals the plain text.
   */
  json<T = JsonValue>(id: number): T {
    return readDefsJson<T>(new TextDecoder().decode(this.bytes(id)));
  }

  /** Drops the ids the kernel let go of (`Kernel.blobsReleased()`, a JSON array of ids). */
  release(idsJson: string): void {
    const ids: number[] = JSON.parse(idsJson);
    for (const id of ids) this.blobs.delete(id);
  }
}

/** The value of a marker a kernel answer named, from the bytes it carries. */
export function readBlob<T = JsonValue>(marker: BlobMarker): T {
  const bytes = marker[BLOB_BYTES];
  if (bytes === undefined) throw new Error(`kernel wire: blob ${marker[BLOB_MARKER]} was read from a marker no kernel answer handed out`);
  return readDefsJson<T>(new TextDecoder().decode(bytes));
}

/** The page's one table: the transport hands blobs into it, the kernel client binds them to the markers it hands out and releases them. */
export const blobs = new BlobTable();

const handedWith = new WeakMap<object, number[]>();

/** Record the blob ids handed with `answer`, which its fold passes to the kernel. */
export function markHanded(answer: object, ids: number[]): void {
  if (ids.length > 0) handedWith.set(answer, ids);
}

/** The blob ids handed with `answer`, as the JSON array the kernel's fold takes; none for an answer that carried none. */
export function handedJson(answer: object): string | undefined {
  const ids = handedWith.get(answer);
  return ids === undefined ? undefined : JSON.stringify(ids);
}

export const DEF_MARKER = '$def';

/** A key a `$def` document would read as the marker (`$def`, or one already escaped: `$$def`, …): a value's own such key is written with one more `$` and read back with one less (G-ORBITAL-CORE-378). */
function isMarkerKey(key: string): boolean {
  return /^\$+def$/.test(key);
}

function escapeKey(key: string): string {
  return isMarkerKey(key) ? `$${key}` : key;
}

function unescapeKey(key: string): string {
  return key.startsWith('$$') && isMarkerKey(key) ? key.slice(1) : key;
}

function holdsMarkerKey(text: string): boolean {
  return text.includes(`${DEF_MARKER}"`);
}

type JsonRecord = { [key: string]: JsonValue };

function isRecord(value: JsonValue): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The id of a `$def` node, and its value when it is the definition. */
function defOf(node: JsonRecord): { id: number; value?: JsonValue } | undefined {
  const id = node[DEF_MARKER];
  if (typeof id !== 'number') return undefined;
  const keys = Object.keys(node);
  if (keys.length === 1) return { id };
  const value = node.value;
  return keys.length === 2 && value !== undefined ? { id, value } : undefined;
}

/** Replaces every `$def` node under `root` with the one object it names, whatever the order its keys are read in. */
function expandDefs(root: JsonValue): void {
  const defined = new Map<number, JsonValue>();
  const collect = (node: JsonValue): void => {
    if (Array.isArray(node)) return node.forEach(collect);
    if (!isRecord(node)) return;
    const def = defOf(node);
    if (def?.value !== undefined) {
      if (defined.has(def.id)) throw new Error(`kernel wire: ${DEF_MARKER} ${def.id} is defined twice`);
      defined.set(def.id, def.value);
    }
    Object.values(node).forEach(collect);
  };
  collect(root);
  const done = new Map<number, JsonValue>();
  const open = new Set<number>();
  const resolve = (node: JsonValue): JsonValue => {
    if (Array.isArray(node)) {
      node.forEach((item, i) => { node[i] = resolve(item); });
      return node;
    }
    if (!isRecord(node)) return node;
    const def = defOf(node);
    if (def === undefined) {
      const entries = Object.entries(node);
      const renamed = entries.some(([key]) => unescapeKey(key) !== key);
      if (renamed) for (const [key] of entries) delete node[key];
      for (const [key, child] of entries) {
        if (child !== undefined) node[renamed ? unescapeKey(key) : key] = resolve(child);
      }
      return node;
    }
    const held = done.get(def.id);
    if (held !== undefined) return held;
    if (open.has(def.id)) throw new Error(`kernel wire: ${DEF_MARKER} ${def.id} holds itself`);
    const raw = defined.get(def.id);
    if (raw === undefined) throw new Error(`kernel wire: ${DEF_MARKER} ${def.id} is never defined`);
    open.add(def.id);
    const value = resolve(raw);
    open.delete(def.id);
    done.set(def.id, value);
    return value;
  };
  resolve(root);
}

/**
 * JSON text whose repeated parts may be written once as `{ "$def": n, "value": … }` and then `{ "$def": n }` (a blob,
 * EXEC-DIST-16b; a written program, `orb resolve` and `program.client.orb`): each part is one shared object every place
 * names it, and the value equals the plain text.
 */
export function readDefsJson<T = JsonValue>(text: string): T {
  const root = JSON.parse(text);
  if (holdsMarkerKey(text)) expandDefs(root);
  return root;
}

type Composite = object;

function isComposite(value: unknown): value is Composite {
  return typeof value === 'object' && value !== null;
}

function isWritten(value: unknown): boolean {
  return value !== undefined && typeof value !== 'function' && typeof value !== 'symbol';
}

function isEmpty(node: Composite): boolean {
  return Array.isArray(node) ? node.length === 0 : Object.keys(node).length === 0;
}

/**
 * `value` as JSON text with every list or record it holds more than once (the same object) written in full the first
 * time as `{ "$def": n, "value": … }` and afterwards as `{ "$def": n }`, as the kernel writes a program; the text
 * [`readDefsJson`] and the kernel's program reader read back as `value`. A value holding nothing twice is its
 * `JSON.stringify` text.
 */
export function writeDefsJson(value: unknown): string {
  const seen = new Set<Composite>();
  const repeated = new Set<Composite>();
  let markerKey = false;
  const count = (node: unknown): void => {
    if (!isComposite(node)) return;
    if (seen.has(node)) {
      if (!isEmpty(node)) repeated.add(node);
      return;
    }
    seen.add(node);
    if (!Array.isArray(node) && Object.keys(node).some(isMarkerKey)) markerKey = true;
    for (const child of Array.isArray(node) ? node : Object.values(node)) count(child);
  };
  count(value);
  seen.clear();
  if (repeated.size === 0 && !markerKey) return JSON.stringify(value) ?? 'null';
  const ids = new Map<Composite, number>();
  const write = (node: unknown): string => {
    if (!isComposite(node)) return JSON.stringify(node) ?? 'null';
    const shared = repeated.has(node);
    if (shared) {
      const id = ids.get(node);
      if (id !== undefined) return `{"${DEF_MARKER}":${id}}`;
      ids.set(node, ids.size);
    }
    const body = Array.isArray(node)
      ? `[${node.map((item: unknown) => (isWritten(item) ? write(item) : 'null')).join(',')}]`
      : `{${Object.entries(node).filter(([, child]) => isWritten(child)).map(([key, child]) => `${JSON.stringify(escapeKey(key))}:${write(child)}`).join(',')}}`;
    return shared ? `{"${DEF_MARKER}":${ids.get(node)},"value":${body}}` : body;
  };
  return write(value);
}
