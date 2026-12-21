/**
 * The dispatcher for inbound deliveries (EXEC-INBOUND-1). A host carries `{name, headers,
 * rawBody}` from `/api/hooks/<name>` and the raw secret it read; the kernel decides whether the name is served, whether
 * the credential refuses the delivery, what payload the handler event is delivered with, what answer the handler's emit
 * of its `answers` event is, and keeps a delivery open while a `[background]` tick of its state is pending. The host
 * delivers the event through its own dispatch and settles the open deliveries from its one wake timer.
 */
import type { InboundAnswer, InboundDelivery, EventPayload, EventRequest, EventResponse } from '@almadar/core';
import type { KernelEngine } from '../kernel/engine.js';

export type InboundContract = Pick<KernelEngine, 'findInbound' | 'inboundBegin' | 'inboundHold' | 'inboundSettle' | 'dispatchFailed'>;

/** The deliveries the kernel keeps open, by the id it named, until the host's wake settles them. */
export class InboundWaits {
  private readonly waiting = new Map<number, (answer: InboundAnswer) => void>();

  /** `opened` runs when a delivery is kept open: the host re-asks the kernel when to wake. */
  constructor(private readonly opened: () => void) {}

  wait(id: number): Promise<InboundAnswer> {
    return new Promise<InboundAnswer>((resolve) => {
      this.waiting.set(id, resolve);
      this.opened();
    });
  }

  /** The events a wake evaluated: the kernel closes the deliveries they answer, and each is answered here. */
  settle(contract: Pick<InboundContract, 'inboundSettle'>, emitted: readonly { event: string; payload?: EventPayload }[], nowMs: number): void {
    for (const { id, answer } of contract.inboundSettle(emitted, nowMs)) {
      this.waiting.get(id)?.(answer);
      this.waiting.delete(id);
    }
  }

  /** A wake whose due requests failed: every open delivery is answered with the kernel's failed-dispatch answer. */
  fail(contract: Pick<InboundContract, 'dispatchFailed'>, message: string): void {
    const answer = contract.dispatchFailed(message);
    for (const resolve of this.waiting.values()) resolve(answer);
    this.waiting.clear();
  }
}

export async function dispatchInbound(
  contract: Pick<InboundContract, 'findInbound' | 'inboundBegin' | 'inboundHold' | 'dispatchFailed'>,
  waits: InboundWaits,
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
    const held = route.verifies !== undefined ? await credential(route.verifies.credential) : undefined;
    const begun = contract.inboundBegin(route, delivery, held);
    if ('answer' in begun) return begun.answer;
    const response = await send(route.orbital, { event: route.event, payload: begun.payload, targetTrait: route.trait });
    const step = contract.inboundHold(route, response.emittedEvents, response.error, nowMs());
    return 'answer' in step ? step.answer : await waits.wait(step.pending);
  } catch (error) {
    return contract.dispatchFailed(error instanceof Error ? error.message : String(error));
  }
}
