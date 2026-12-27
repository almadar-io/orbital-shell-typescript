/**
 * The view's side of a dispatch the in-process kernel already ran: report its executed hops to the observer,
 * paint its frame delta and sticky callsite payloads into the `CircuitStore`, then notify subscribers.
 * One implementation for every response the kernel produces (a dispatch, a mount seed, a posted leg's fold,
 * a tick frame).
 */
import type { EventResponse } from '@almadar/core';
import type { ClientIn, FrameDelta } from '@almadar/core/kernel-wire';
import type { CircuitStore } from './circuit-store.js';
import type { TransitionObserver } from './trait-types.js';

/** What a painter at `since` is missing of the kernel's frames (the kernel's `framesSince`); at 0, the snapshot. */
export type FramesSince = (since: number) => FrameDelta;

/** Paint the kernel's frame delta; on a version gap, ask the kernel for the snapshot and paint that. */
export function paintFrames(store: CircuitStore, delta: FrameDelta | undefined, framesSince: FramesSince): void {
  if (delta === undefined) return;
  if (store.applyFrames(delta) === 'gap') store.applyFrames(framesSince(0));
}

/** Paint a response the in-process kernel produced: its frames (the states stay in the kernel). */
export function paintResponse(store: CircuitStore, framesSince: FramesSince, response: EventResponse): void {
  paintFrames(store, response.frames, framesSince);
}

export function traceResponse(observer: TransitionObserver | undefined, response: EventResponse, openedBy: ClientIn['kind']): void {
  if (observer === undefined) return;
  for (const hop of response.transitions ?? []) {
    observer.onTransition({
      traitName: hop.trait,
      openedBy,
      from: hop.from,
      to: hop.to,
      ...(hop.event !== undefined ? { event: hop.event } : {}),
      ...(hop.firedArm !== undefined ? { firedArm: hop.firedArm } : {}),
      ...(hop.guardResult !== undefined ? { guardResult: hop.guardResult } : {}),
      effects: hop.effects,
      ...(hop.observed !== undefined ? { observed: hop.observed } : {}),
    });
  }
}
