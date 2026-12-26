import './helpers/kernel-evaluator.setup.js';
// The in-flight call registry is per OrbitalServerRuntime: a `cancel-call` dispatched while a keyed
// call-service is in flight (released from the event queue) aborts it; another runtime's calls are untouched.
import { describe, it, expect } from 'vitest';
import type { EventPayload, OrbitalSchema } from '@almadar/core';
import { OrbitalServerRuntime, type HostDispatchItem } from '../../src/runtime/OrbitalServerRuntime.js';
import { describeWithMemoryKernel, memoryKernel, nativeMemory } from './helpers/native-memory.js';
import type { ServiceCallContext } from '@almadar/shell-runtime';

const schema: OrbitalSchema = {
  name: 'cancel-app',
  typeContractVersion: 1,
  version: '1.0.0',
  orbitals: [{
    name: 'JobOrbital',
    pages: [],
    entity: { name: 'Job', persistence: 'runtime', fields: [{ name: 'id', type: 'string', primaryKey: true }] },
    traits: [{
      name: 'Runner',
      linkedEntity: 'Job',
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }, { name: 'cancelled' }],
        events: [{ key: 'START', name: 'Start' }, { key: 'STOP', name: 'Stop' }, { key: 'DONE', name: 'Done' }, { key: 'CANCELLED', name: 'Cancelled' }],
        transitions: [
          { from: 'idle', to: 'idle', event: 'START', effects: [['call-service', 'work', 'run', {}, { key: 'job', emit: { success: 'DONE', cancelled: 'CANCELLED' } }]] },
          { from: 'idle', to: 'idle', event: 'STOP', effects: [['cancel-call', 'job']] },
          { from: 'idle', to: 'idle', event: 'DONE' },
          // Guarded on the payload: the state moves only for `{ key: 'job' }`.
          { from: 'idle', to: 'cancelled', event: 'CANCELLED', guard: ['=', '@payload.key', 'job'] },
        ],
      },
    }],
  }],
};

async function runtimeWith(signals: Array<AbortSignal | undefined>, finishers: Array<(v: EventPayload) => void>, onCall?: () => void) {
  return new OrbitalServerRuntime({
    kernel: await memoryKernel(), persistence: await nativeMemory(),
    debug: false,
    effectHandlers: {
      callService: (_s, _a, _p, context?: ServiceCallContext) =>
        new Promise<EventPayload | null>((resolve, reject) => {
          signals.push(context?.signal);
          finishers.push(resolve);
          context?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          onCall?.();
        }),
    },
  });
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A keyed call's outcome is a dispatch of its own (EXEC-QUEUE-13), handed to the host-dispatch sink for the asking tab. */
function outcomesOf(runtime: OrbitalServerRuntime) {
  const dispatched: HostDispatchItem[] = [];
  let notify: () => void = () => {};
  const arrived = new Promise<void>((r) => { notify = r; });
  runtime.setHostDispatchSink((item) => { dispatched.push(item); notify(); });
  return { dispatched, arrived };
}

describeWithMemoryKernel('OrbitalServerRuntime cancel-call', () => {
  it('a STOP dispatched mid-call aborts the call started by START, which routes to cancelled with { key }', async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const runtime = await runtimeWith(signals, []);
    await runtime.register(schema);
    const { dispatched, arrived } = outcomesOf(runtime);
    await runtime.processOrbitalEvent('JobOrbital', { event: 'INIT', clientId: 'tab-1', mount: [] });
    const start = runtime.processOrbitalEvent('JobOrbital', { event: 'START', targetTrait: 'Runner', clientId: 'tab-1' });
    await wait(20);
    await runtime.processOrbitalEvent('JobOrbital', { event: 'STOP', targetTrait: 'Runner', clientId: 'tab-1' });
    await start;
    await arrived;
    expect(signals[0]?.aborted).toBe(true);
    expect(dispatched.map((d) => d.request.event)).toEqual(['CANCELLED']);
    expect(dispatched[0]).toMatchObject({ originClientId: 'tab-1', request: { targetTrait: 'Runner' } });
    expect(dispatched[0]?.response.states).toMatchObject({ Runner: 'cancelled' });
  });

  it('control: a STOP from another client does not cancel the call', async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const finishers: Array<(v: EventPayload) => void> = [];
    let called: () => void = () => {};
    const calling = new Promise<void>((r) => { called = r; });
    const runtime = await runtimeWith(signals, finishers, () => called());
    await runtime.register(schema);
    const { dispatched, arrived } = outcomesOf(runtime);
    await runtime.processOrbitalEvent('JobOrbital', { event: 'INIT', clientId: 'tab-1', mount: [] });
    await runtime.processOrbitalEvent('JobOrbital', { event: 'INIT', clientId: 'tab-2', mount: [] });
    const start = runtime.processOrbitalEvent('JobOrbital', { event: 'START', targetTrait: 'Runner', clientId: 'tab-1' });
    await calling;
    const stop = await runtime.processOrbitalEvent('JobOrbital', { event: 'STOP', targetTrait: 'Runner', clientId: 'tab-2' });
    expect(stop.success).toBe(true);
    expect(signals[0]?.aborted).toBe(false);
    finishers[0]({});
    await start;
    await arrived;
    expect(dispatched.map((d) => d.request.event)).toEqual(['DONE']);
  });

  it('control: another runtime instance has its own registry, so its STOP cancels nothing here', async () => {
    const signals: Array<AbortSignal | undefined> = [];
    const finishers: Array<(v: EventPayload) => void> = [];
    const runtime = await runtimeWith(signals, finishers);
    const other = await runtimeWith([], []);
    await runtime.register(schema);
    await other.register(schema);
    const { dispatched, arrived } = outcomesOf(runtime);
    await runtime.processOrbitalEvent('JobOrbital', { event: 'INIT', clientId: 'tab-1', mount: [] });
    await other.processOrbitalEvent('JobOrbital', { event: 'INIT', clientId: 'tab-1', mount: [] });
    const start = runtime.processOrbitalEvent('JobOrbital', { event: 'START', targetTrait: 'Runner', clientId: 'tab-1' });
    await wait(20);
    await other.processOrbitalEvent('JobOrbital', { event: 'STOP', targetTrait: 'Runner', clientId: 'tab-1' });
    expect(signals[0]?.aborted).toBe(false);
    finishers[0]({});
    await start;
    await arrived;
    expect(dispatched.map((d) => d.request.event)).toEqual(['DONE']);
  });
});
