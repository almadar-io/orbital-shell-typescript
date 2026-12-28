/**
 * Pending dispatches — the busy state of the control that fired an action.
 *
 * A control stamps a fresh `pendingKey` on the event it emits (`BusEventSource`).
 * The bus ingress (and the compiled shell's listeners) mark that key busy from
 * the moment a dispatch starts until it settles — success or failure — so the
 * control shows busy for exactly its own dispatches, nothing inferred and no
 * other part of the page touched. Bus delivery is synchronous: once `emit`
 * returns, every dispatch the event started has already begun, so a key with
 * no dispatches is known to be idle immediately.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

const counts = new Map<string, number>();
const keyListeners = new Map<string, Set<() => void>>();
let seq = 0;

function notify(key: string): void {
  keyListeners.get(key)?.forEach((cb) => cb());
}

/** A fresh key for one activation of a control. */
export function newPendingKey(): string {
  seq += 1;
  return `pending-${seq}`;
}

/** A dispatch carrying `key` started. */
export function beginPending(key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
  if (counts.get(key) === 1) notify(key);
}

/** A dispatch carrying `key` settled. */
export function endPending(key: string): void {
  const n = (counts.get(key) ?? 0) - 1;
  if (n > 0) {
    counts.set(key, n);
    return;
  }
  counts.delete(key);
  notify(key);
}

export function isPending(key: string): boolean {
  return (counts.get(key) ?? 0) > 0;
}

export function subscribePending(key: string, cb: () => void): () => void {
  let set = keyListeners.get(key);
  if (!set) {
    set = new Set();
    keyListeners.set(key, set);
  }
  set.add(cb);
  return () => {
    set?.delete(cb);
    if (set && set.size === 0) keyListeners.delete(key);
  };
}

/**
 * One control's busy state. `activate(emit)` hands `emit` a fresh key to stamp
 * on the event it sends; `pending` is true until every dispatch that event
 * started has settled.
 */
export function usePendingAction(): { pending: boolean; activate: (emit: (pendingKey: string) => void) => void } {
  const [key, setKey] = useState<string | null>(null);
  const pending = useSyncExternalStore(
    useCallback((cb: () => void) => (key ? subscribePending(key, cb) : () => {}), [key]),
    () => (key ? isPending(key) : false),
    () => false,
  );
  useEffect(() => {
    if (key && !pending) setKey(null);
  }, [key, pending]);
  const activate = useCallback((emit: (pendingKey: string) => void) => {
    const k = newPendingKey();
    emit(k);
    if (!isPending(k)) return;
    setKey(k);
  }, []);
  return { pending, activate };
}

/**
 * Busy state per row of a collection: a row action marks ITS row pending while
 * the dispatches it started are in flight.
 */
export function usePendingRows(): { isRowPending: (rowId: string) => boolean; activateRow: (rowId: string, emit: (pendingKey: string) => void) => void } {
  const [rows, setRows] = useState<ReadonlyMap<string, string>>(new Map());
  const unsubs = useRef(new Map<string, () => void>());
  useEffect(() => () => unsubs.current.forEach((u) => u()), []);
  const activateRow = useCallback((rowId: string, emit: (pendingKey: string) => void) => {
    const k = newPendingKey();
    emit(k);
    if (!isPending(k)) return;
    setRows((prev) => new Map(prev).set(rowId, k));
    unsubs.current.get(rowId)?.();
    unsubs.current.set(rowId, subscribePending(k, () => {
      if (isPending(k)) return;
      unsubs.current.get(rowId)?.();
      unsubs.current.delete(rowId);
      setRows((prev) => {
        if (prev.get(rowId) !== k) return prev;
        const next = new Map(prev);
        next.delete(rowId);
        return next;
      });
    }));
  }, []);
  const isRowPending = useCallback((rowId: string) => rows.has(rowId), [rows]);
  return { isRowPending, activateRow };
}
