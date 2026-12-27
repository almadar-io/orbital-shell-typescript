/**
 * useBusIngress — the ONE bus subscription: it forwards bus events into the kernel.
 *
 * Where a `UI:` key goes is the kernel's answer (`ContractQuery::BusRoute`, EXEC-ENDPOINT-3b): dispatch a trait, hand
 * the kernel the bare emit (`deliver`), or nothing. This hook asks, does what is answered, and keeps the host's own
 * bookkeeping: one dispatch per physical emit and the firing control's busy state.
 *
 * @packageDocumentation
 */
import { claimDispatch } from '../../lib/bus-claim';
import { useEffect } from 'react';
import type { BusEventSource, EmittedEvent, EventPayload } from '@almadar/core';
import { createLogger } from '@almadar/logger';
import type { EventBusContextType } from '../../core';
import { beginPending, endPending, guestPainterOf } from '../../core';
import type { BusRoute, TraitSurface } from '@almadar/core/kernel-wire';

const log = createLogger('almadar:ui:circuit:bus-ingress');

export type BusDispatch = (
  traitName: string,
  eventKey: string,
  payload: EventPayload | undefined,
  tick?: string,
) => Promise<void>;

/** Hand the kernel an emit that entered from outside it; it decides who hears it. */
export type BusEmitDelivery = (emitted: EmittedEvent) => Promise<void>;

/** Ask the kernel where a bus key goes on a page holding `traits`. */
export type BusRouter = (
  key: string,
  source: BusEventSource | undefined,
  painter: string | undefined,
  traits: readonly string[],
) => BusRoute;

export function useBusIngress(
  /** What the kernel holds of each page trait. */
  surfaces: ReadonlyMap<string, TraitSurface>,
  route: BusRouter,
  settle: BusDispatch,
  deliver: BusEmitDelivery,
  eventBus: EventBusContextType,
): void {
  useEffect(() => {
    const traits = Array.from(surfaces.keys());
    if (traits.length === 0) return;

    const withPending = (source: BusEventSource | undefined, run: () => Promise<void>, failed: Record<string, string>): void => {
      // The firing control's busy state spans this dispatch (lib/pendingDispatch).
      const pendingKey = source?.pendingKey;
      if (pendingKey !== undefined) beginPending(pendingKey);
      void run()
        .catch((err: Error) => {
          log.error('dispatch:failed', { ...failed, error: String(err) });
        })
        .finally(() => {
          if (pendingKey !== undefined) endPending(pendingKey);
        });
    };

    return eventBus.onAny((event) => {
      if (!event.type.startsWith('UI:')) return;
      const { source, payload } = event;
      const answer = route(event.type, source, guestPainterOf(source), traits);
      if (answer.kind === 'dispatch') {
        if (!claimDispatch(source, answer.event)) return;
        log.debug('dispatch:fire', { key: event.type, trait: answer.trait, event: answer.event });
        withPending(source, () => settle(answer.trait, answer.event, payload, source?.tick), { trait: answer.trait, event: answer.event });
      } else if (answer.kind === 'deliver') {
        const emitted: EmittedEvent = {
          event: answer.event,
          ...(payload !== undefined ? { payload } : {}),
          ...(source !== undefined ? { source } : {}),
        };
        log.debug('deliver:fire', { key: event.type });
        withPending(source, () => deliver(emitted), { event: answer.event });
      }
    });
  }, [surfaces, route, settle, deliver, eventBus]);
}
