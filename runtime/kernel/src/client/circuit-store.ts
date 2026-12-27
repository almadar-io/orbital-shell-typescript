/**
 * CircuitStore — P2, `docs/Almadar_Runtime_Stateless_Stateful_PLAN.md` §4.2.
 *
 * The browser client's circuit state: each trait's state and entity frame as the kernel last reported them.
 *
 * `subscribe`/`getVersion` let a later React adapter drive
 * `useSyncExternalStore` off this store without the store knowing anything
 * about React.
 *
 * @packageDocumentation
 */
import { AwaitingRegistry } from './awaiting.js';
import { StateBook } from './state-book.js';
import type { EntityRow } from '@almadar/core';
import type { FrameDelta } from '@almadar/core/kernel-wire';
import type { TraitDefinition } from '@almadar/core';
import type { TransitionObserver } from './trait-types.js';

/**
 * What a frame delta did to the store: `applied`; `stale` (its version is behind the one painted: dropped, so an
 * old repaint never overwrites a newer value); `gap` (it starts past the painted version: nothing applied, the
 * caller asks the kernel for `framesSince(0)` and applies the snapshot).
 */
export type FrameOutcome = 'applied' | 'stale' | 'gap';

/** The version of one session's record the store has painted. */
export interface PaintedVersion {
  session?: string;
  version: number;
  epoch?: FrameDelta['epoch'];
}

/** The painting kernel's answer for a versioned delta (`frameAdmits`). */
export type FrameAdmits = (painted: PaintedVersion, delta: FrameDelta) => FrameOutcome;

export interface CircuitStore {
  /** Each trait's state as the kernel last reported it. */
  readonly states: StateBook;
  /** The entity-frame map (`(set @entity.X)` writes), keyed by
   *  `IndexedTrait.frameKey`. */
  readonly frames: Map<string, EntityRow>;
  /** The version of the kernel's frame record this store has painted. */
  readonly frameVersion: number;
  /**
   * Paint the kernel's frame delta (EXEC-DIST-7): the painting kernel answers whether a versioned delta lands. The
   * store orders nothing by its own rules.
   */
  applyFrames(delta: FrameDelta): FrameOutcome;
  /** Another kernel paints from now on: it answers for its deltas, and its versions count from the start. */
  followNewKernel(admits: FrameAdmits): void;
  /** Traits awaiting a server round trip (per-trait subscriptions; see `AwaitingRegistry`). */
  readonly awaiting: AwaitingRegistry;
  /**
   * Notify subscribers that circuit state changed. Callers (the client
   * role, `client-role.ts`) call this ONCE after a dispatch/fold finishes
   * writing state — the store never fires this on its own.
   */
  notify(): void;
  /** `useSyncExternalStore`-shaped subscription. Returns the unsubscribe fn. */
  subscribe(listener: () => void): () => void;
  /** Monotonic version, bumped by every `notify()` call. */
  getVersion(): number;
}

/**
 * The one in-memory `CircuitStore` implementation. Per-request (stateless
 * server) or long-lived (stateful server, browser client) is only a
 * question of how long the caller HOLDS the returned store — the
 * implementation itself carries no lifetime opinion.
 */
export function createMemoryCircuitStore(
  traits: readonly TraitDefinition[] = [],
  observer?: TransitionObserver,
): CircuitStore {
  const states = new StateBook(traits, observer);
  const frames = new Map<string, EntityRow>();
  const listeners = new Set<() => void>();
  let version = 0;
  let frameVersion = 0;
  let frameSession: string | undefined;
  let frameEpoch: FrameDelta['epoch'];
  let admits: FrameAdmits | undefined;

  return {
    states,
    frames,
    get frameVersion() {
      return frameVersion;
    },
    applyFrames(delta) {
      if (delta.session !== undefined) {
        if (admits === undefined) throw new Error('circuit-store: a versioned frame delta arrived before any kernel was followed');
        const outcome = admits({ session: frameSession, version: frameVersion, epoch: frameEpoch }, delta);
        if (outcome !== 'applied') return outcome;
        frameSession = delta.session;
        frameVersion = delta.to;
        frameEpoch = delta.epoch;
      }
      for (const op of delta.ops) {
        switch (op[0]) {
          case 'clear':
            frames.clear();
            break;
          case 'del':
            frames.delete(op[1]);
            break;
          case 'put':
            frames.set(op[1], { ...op[2] });
            break;
          case 'set':
            for (const [frame, fields] of Object.entries(op[1])) frames.set(frame, { ...(frames.get(frame) ?? {}), ...fields });
            break;
        }
      }
      return 'applied';
    },
    followNewKernel(next) {
      admits = next;
      frameSession = undefined;
      frameEpoch = undefined;
      frameVersion = 0;
    },
    awaiting: new AwaitingRegistry(),
    notify() {
      version += 1;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getVersion() {
      return version;
    },
  };
}
