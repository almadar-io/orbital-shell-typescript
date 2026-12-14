import type { BusEventSource } from '../types/event-bus-types';

const painters = new WeakMap<BusEventSource, string>();

/** Record that `source` was raised by a control inside a guest's paint, scoped to the guest trait `painter`. */
export function markGuestEmit(source: BusEventSource, painter: string): void {
  painters.set(source, painter);
}

/** The guest trait whose paint raised `source`, or undefined when a host control did. */
export function guestPainterOf(source: BusEventSource | undefined): string | undefined {
  return source === undefined ? undefined : painters.get(source);
}
