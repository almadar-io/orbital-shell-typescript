import { expect, it, vi } from 'vitest';
import { type EventStreamItem, type OrbitalSchema } from '@almadar/core';
import { untouchedPersistence } from './helpers/persistence.js';
import { InFlightCalls } from '@almadar/shell-runtime/effects/in-flight-calls';
import { KernelEngine } from '../src/kernel/engine.js';
import type { KernelHostPorts } from '../src/kernel/host.js';
import { loadTestKernel, TEST_TYPE_CONTRACT_VERSION } from '../src/test-support/kernel-engine.js';

const schema: OrbitalSchema = {
  name: 'Parity',
  typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
  orbitals: [{ name: 'Main', entity: { name: 'Job', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] }, traits: [{ name: 'Worker', linkedEntity: 'Job', stateMachine: {
    events: [{ key: 'GO', name: 'GO' }, { key: 'ASK', name: 'ASK' }, { key: 'FINISH', name: 'FINISH' }],
    states: [{ name: 'idle', isInitial: true }, { name: 'busy' }, { name: 'done' }],
    transitions: [
      { from: 'idle', to: 'idle', event: 'GO', effects: [['emit', 'FIRST', {}], ['navigate', '/next'], ['emit', 'LAST', {}]] },
      { from: 'idle', to: 'busy', event: 'ASK', effects: [['call-service', 'test', 'wait', {}]] },
      { from: 'busy', to: 'done', event: 'FINISH', effects: [] },
    ],
  } }], pages: [] }],
};

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

it('the actual wasm supplies ordered stream items and queues unrelated dispatches behind a parked ask', async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const calls: string[] = [];
  const ports: KernelHostPorts = {
    persistence: untouchedPersistence(), inFlightCalls: new InFlightCalls(),
    callService: async () => { calls.push('ask'); await gate; return null; },
    programEffect: () => undefined,
    servicePorts: (caller, _user, message) => ({ caller, message, inputs: () => [], readableEntities: () => [], read: async () => [], dispatchInput: async () => { throw new Error('unused'); } }),
    deliverLive: () => undefined, deferCallOutcome: () => undefined, clockMoved: vi.fn(),
  };
  const engine = KernelEngine.open(await loadTestKernel(), schema, ports, 'whole');
  try {
    const items: EventStreamItem[] = [];
    const response = await engine.evaluate('Main', { event: 'GO', targetTrait: 'Worker' }, { orbital: 'Main', onStream: (item) => { items.push(item); } });
    expect(items.map((item) => item.type)).toEqual(['event', 'effect', 'event', 'complete']);
    expect(items[0]).toMatchObject({ type: 'event', data: { event: 'FIRST' } });
    expect(items[1]).toMatchObject({ type: 'effect', data: ['navigate', '/next'] });
    expect(items[2]).toMatchObject({ type: 'event', data: { event: 'LAST' } });
    expect(items[3]).toMatchObject({ type: 'complete', data: response });
    // A request naming no client runs in its own throwaway session (EXEC-DIST-9): both dispatches name the one mounted session.
    const viewer = { orbital: 'Main', originClientId: 'tab-1' };
    await engine.evaluate('Main', { event: 'INIT', targetTrait: 'Worker', clientId: 'tab-1' }, viewer);
    const first = engine.evaluate('Main', { event: 'ASK', targetTrait: 'Worker', clientId: 'tab-1' }, viewer);
    await flush();
    const second = engine.evaluate('Main', { event: 'FINISH', targetTrait: 'Worker', clientId: 'tab-1' }, viewer).then((result) => { calls.push('finish'); return result; });
    await flush();
    expect(calls).toEqual(['ask']);
    release();
    const [a, b] = await Promise.all([first, second]);
    // An answer states what holds when it is sealed, so the ask's own may already say "done"; FINISH leaves only "busy", the state it commits.
    expect(a.success).toBe(true);
    expect(b.states.Worker).toBe('done');
    expect(calls).toEqual(['ask', 'finish']);
  } finally { release(); engine.dispose(); }
});

it('the actual wasm refuses a service dispatching back into the process its parked dispatch holds, without hanging', async () => {
  let engine: KernelEngine | undefined;
  const ports: KernelHostPorts = {
    persistence: untouchedPersistence(), inFlightCalls: new InFlightCalls(),
    callService: async (_service, _action, _params, context) => {
      await context?.host?.dispatchInput('Main', { targetTrait: 'Worker', event: 'GO' });
      return null;
    },
    programEffect: () => undefined,
    servicePorts: (caller, _user, message) => ({
      caller, message, inputs: () => [], readableEntities: () => [], read: async () => [],
      dispatchInput: async (orbital, request) => {
        if (engine === undefined) throw new Error('the engine is not open');
        return engine.evaluate(orbital, request, { orbital }, { input: false, wire: false });
      },
    }),
    deliverLive: () => undefined, deferCallOutcome: () => undefined, clockMoved: vi.fn(),
  };
  engine = KernelEngine.open(await loadTestKernel(), schema, ports, 'whole');
  try {
    const response = await engine.evaluate('Main', { event: 'ASK', targetTrait: 'Worker' }, { orbital: 'Main' });
    expect(response.rejections).toEqual(expect.arrayContaining([expect.objectContaining({
      code: 'effect-failed',
      error: expect.stringMatching(/DISPATCH_NO_REPLY 500: a dispatch made while answering dispatch #\d+'s host asks runs in the process that dispatch holds until this answer: it would wait on itself \(EXEC-CONC-2\)/),
    })]));
    const control = await engine.evaluate('Main', { event: 'GO', targetTrait: 'Worker' }, { orbital: 'Main' });
    expect(control.success).toBe(true);
  } finally { engine.dispose(); }
});
