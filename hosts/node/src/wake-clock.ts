/**
 * The node host's one wake timer: it sleeps until the instant the kernel names (`KernelEngine.nextWakeInMs`), asks the
 * kernel what is due, hands each due request to the host's dispatch, relays what the kernel says to relay and gives the
 * events the dispatches emitted back to the kernel, which settles the inbound deliveries it holds open. The host orders,
 * retries and settles nothing itself.
 */
import type { EmittedEvent, EventRequest } from '@almadar/core';
import type { LiveBroadcastItem } from '@almadar/core/kernel-wire';
import type { InboundWaits, KernelEngine } from '@almadar/shell-runtime';

type WakeKernel = Pick<KernelEngine, 'nextWakeInMs' | 'driveDue' | 'inboundSettle'>;

export class WakeClock {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;

  constructor(
    private readonly engine: () => WakeKernel | null,
    private readonly run: (orbital: string, request: EventRequest) => Promise<EmittedEvent[]>,
    private readonly relayed: (items: LiveBroadcastItem[]) => void,
    private readonly waits: InboundWaits,
  ) {}

  /** Sleep until the next instant the kernel names; asked again after every request, which may arm a deadline, open a relay window or hold a delivery. */
  arm(): void {
    this.stop();
    if (this.closed) return;
    const engine = this.engine();
    if (engine === null) return;
    const inMs = engine.nextWakeInMs(performance.now());
    if (inMs === undefined) return;
    this.timer = setTimeout(() => this.wake(), inMs);
  }

  stop(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  /** The engine is disposed: no timer is set again and nothing more is asked of it. */
  close(): void {
    this.closed = true;
    this.stop();
  }

  private wake(): void {
    this.timer = null;
    const engine = this.engine();
    if (engine === null) return;
    const woke = engine.driveDue(performance.now());
    const ran = Object.entries(woke.requests).flatMap(([orbital, requests]) => requests.map((request) => this.run(orbital, request)));
    this.relayed(woke.relayed);
    this.arm();
    // Settled once, when every tick of this wake ended: until then the kernel cannot tell a delivery a running tick will answer.
    void Promise.allSettled(ran).then((outcomes) => {
      if (this.closed || this.engine() !== engine) return;
      const failed = outcomes.find((outcome) => outcome.status === 'rejected');
      const failure = failed === undefined ? undefined : failed.reason instanceof Error ? failed.reason.message : String(failed.reason);
      this.waits.settle(engine, outcomes.flatMap((outcome) => (outcome.status === 'fulfilled' ? outcome.value : [])), performance.now(), failure);
      this.arm();
    });
  }
}
