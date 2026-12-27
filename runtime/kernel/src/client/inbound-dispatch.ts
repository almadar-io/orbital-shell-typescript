/**
 * The dispatcher for inbound deliveries (EXEC-INBOUND-1). A host carries `{name, headers,
 * rawBody}` from `/api/hooks/<name>` and the raw secret it read; the kernel decides whether the name is served, whether
 * the credential refuses the delivery, what payload the handler event is delivered with, what answer the handler's emit
 * of its `answers` event is, and keeps a delivery open while a `[background]` tick of its state is pending. The host
 * delivers the event through its own dispatch and settles the open deliveries from its one wake timer.
 */
import type { InboundAnswer, InboundDelivery, EventRequest, EventResponse } from '@almadar/core';
import type { KernelEngine } from '../kernel/engine.js';

export type InboundContract = Pick<KernelEngine, 'findInbound' | 'inboundBegin' | 'inboundHold' | 'dispatchFailed'>;

/** `held` runs once the kernel has the delivery: the host re-asks it when to wake. */
export async function dispatchInbound(
  contract: InboundContract,
  held: () => void,
  name: string,
  delivery: InboundDelivery,
  send: (orbitalName: string, request: EventRequest) => Promise<EventResponse>,
  credential: (name: string) => Promise<string | null | undefined>,
  nowMs: () => number,
): Promise<InboundAnswer> {
  const found = contract.findInbound(name);
  if (!('route' in found)) return found.answer;
  const { route } = found;
  try {
    const secret = route.verifies !== undefined ? await credential(route.verifies.credential) : undefined;
    const begun = contract.inboundBegin(route, delivery, secret);
    if ('answer' in begun) return begun.answer;
    const response = await send(route.orbital, { event: route.event, payload: begun.payload, targetTrait: route.trait });
    const answer = contract.inboundHold(route, response.emittedEvents, response.error, nowMs());
    held();
    return await answer;
  } catch (error) {
    return contract.dispatchFailed(error instanceof Error ? error.message : String(error));
  }
}
