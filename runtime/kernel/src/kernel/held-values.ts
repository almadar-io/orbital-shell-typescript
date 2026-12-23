/**
 * Held render values (EXEC-DIST-16): a browser kernel writes a render value it already handed this host as
 * `{ "$held": n }`, and the first time as `{ "$held": n, "value": … }`. One `HeldValues` per kernel keeps each
 * value by id, so every answer that names it reads the same frozen object, until the kernel releases the id.
 *
 * @packageDocumentation
 */

import type { JsonValue } from '@almadar/core';
import { BLOB_MARKER, isBlobMarker, type BlobTable } from './blobs.js';

type JsonObject = { [key: string]: JsonValue };

export const HELD_MARKER = '$held';

export const KEPT_MARKER = '$kept';

/** Keys the kernel on a kept marker: a symbol key, so it is never written as JSON. */
export const KEPT_KERNEL: unique symbol = Symbol('almadar.kept-kernel');

/** The wasm `Kernel` that holds a kept list, as `SceneCanvas.setSceneKept` takes it. */
export interface KeptKernel {
  keepScenes(keepJson: string): void;
}

/** A scene's drawables a kernel of this page's wasm module kept (`{ "$kept": n }`, EXEC-DIST-16): the scene canvas of the same module reads them from that kernel by `n` (`setSceneKept`), so they never cross as text. */
export interface KeptDrawables {
  readonly $kept: number;
  readonly [KEPT_KERNEL]: KeptKernel;
}

/** The shortest string a writer hands over by reference (core's `HELD_TEXT_MIN`, in bytes; here in UTF-16 units). */
export const HELD_TEXT_MIN = 1024;

function isObject(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function freezeDeep(value: JsonValue): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return;
  for (const child of Array.isArray(value) ? value : Object.values(value)) freezeDeep(child);
  Object.freeze(value);
}

export class HeldValues {
  private readonly values = new Map<number, JsonValue>();

  constructor(private readonly kernel?: KeptKernel, private readonly blobs?: BlobTable) {}

  /** How many values this host holds for its kernel. */
  get size(): number {
    return this.values.size;
  }

  /** One kernel answer: its JSON with every held leaf replaced by the value it names, and every blob marker carrying its bytes. */
  read<T>(text: string): T {
    const parsed = JSON.parse(text);
    if (text.includes(`"${HELD_MARKER}"`) || text.includes(`"${KEPT_MARKER}"`) || text.includes(`"${BLOB_MARKER}"`)) this.resolveWithin(parsed);
    return parsed;
  }

  /** Drops the ids the kernel let go of (`Kernel.heldReleased()`, a JSON array of ids). */
  release(idsJson: string): void {
    const ids: number[] = JSON.parse(idsJson);
    for (const id of ids) this.values.delete(id);
  }

  private resolveWithin(node: JsonValue): void {
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) node[i] = this.resolved(node[i]);
    } else if (isObject(node)) {
      for (const key of Object.keys(node)) node[key] = this.resolved(node[key]);
    }
  }

  private resolved(node: JsonValue): JsonValue {
    if (!isObject(node)) {
      this.resolveWithin(node);
      return node;
    }
    if (typeof node[KEPT_MARKER] === 'number' && Object.keys(node).length === 1) {
      if (this.kernel === undefined) throw new Error('kernel wire: kept drawables read by a table with no kernel');
      return Object.assign(node, { [KEPT_KERNEL]: this.kernel });
    }
    if (isBlobMarker(node)) {
      if (this.blobs === undefined) throw new Error('kernel wire: a blob read by a table with no blobs');
      this.blobs.held(node);
      return node;
    }
    const id = node[HELD_MARKER];
    if (typeof id !== 'number') {
      this.resolveWithin(node);
      return node;
    }
    const sent = node.value;
    if (sent !== undefined) {
      this.resolved(sent);
      freezeDeep(sent);
      this.values.set(id, sent);
      return sent;
    }
    const kept = this.values.get(id);
    if (kept === undefined) throw new Error(`kernel wire: held value ${id} was never handed to this host, or was released`);
    return kept;
  }
}

/** One write of {@link HeldTextWriter}: its text, and `commit`, called once the reader took it, which answers the ids the reader drops. */
export interface HeldText {
  text: string;
  commit(): number[];
}

/**
 * The writing half of held values for a reader the page writes to (a scene canvas): each string of at least
 * {@link HELD_TEXT_MIN} is written `{ "$held": n, "value": … }` the first time and `{ "$held": n }` after, so a shader every
 * node names crosses once. A string the latest write did not name is let go.
 */
export class HeldTextWriter {
  private readonly ids = new Map<string, number>();
  private next = 0;

  /** `value` as `JSON.stringify` writes it, each long string by reference. */
  write(value: object): HeldText {
    const named = new Map<string, number>();
    const wrappers = new WeakSet<object>();
    let next = this.next;
    const ids = this.ids;
    const replacer = function (this: object, _key: string, v: JsonValue): JsonValue {
      if (typeof v !== 'string' || v.length < HELD_TEXT_MIN || wrappers.has(this)) return v;
      const id = ids.get(v) ?? named.get(v);
      if (id !== undefined) {
        named.set(v, id);
        return { [HELD_MARKER]: id };
      }
      const fresh = next++;
      named.set(v, fresh);
      const handed: JsonObject = { [HELD_MARKER]: fresh, value: v };
      wrappers.add(handed);
      return handed;
    };
    const text = JSON.stringify(value, replacer);
    return {
      text,
      commit: () => {
        const released: number[] = [];
        for (const [kept, id] of ids) {
          if (!named.has(kept)) {
            ids.delete(kept);
            released.push(id);
          }
        }
        for (const [s, id] of named) ids.set(s, id);
        this.next = next;
        return released;
      },
    };
  }
}
