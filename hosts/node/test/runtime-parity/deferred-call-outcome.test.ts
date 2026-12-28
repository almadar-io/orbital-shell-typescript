import './helpers/kernel-evaluator.setup.js';
/**
 * A `call-service` in a follow-on step (a listener's arm, or the calling trait's own next
 * step) never holds the request that caused it: the request answers with that step's state and
 * screen, and the call's outcome runs later as its own dispatch, handed to the host-dispatch
 * sink for the requesting tab. A request's own call still answers in that request.
 */
import { describe, expect, it, vi } from 'vitest';
import type { JsonValue, OrbitalSchema, Trait, TypedEffect } from '@almadar/core';
import { OrbitalServerRuntime, type HostDispatchItem } from '../../src/runtime/OrbitalServerRuntime.js';
import { MEMORY_KERNEL_PATH, memoryKernel, nativeMemory } from './helpers/native-memory.js';

const render = (text: string): TypedEffect => ['render-ui', 'main', { type: 'typography', content: text }];
const slowCall: TypedEffect = ['call-service', 'svc', 'work', {}, { emit: { success: 'ANSWERED', failure: 'ANSWER_FAILED' } }];

// G-CROSS-1344: every boot mount is in its mailbox before any request made while one of them is slow.
describe('boot mounts of two orbitals', () => {
  const twoBoots = (): OrbitalSchema => ({
    name: 'twoBoots', typeContractVersion: 1, version: '1.0.0',
    orbitals: [
      {
        name: 'Slow',
        entity: { name: 'Job', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [{
          name: 'Warm', linkedEntity: 'Job',
          emits: [{ event: 'ANSWERED', scope: 'internal' }, { event: 'ANSWER_FAILED', scope: 'internal' }],
          stateMachine: {
            states: [{ name: 'idle', isInitial: true }],
            events: [{ key: 'INIT', name: 'INIT' }, { key: 'ANSWERED', name: 'ANSWERED' }, { key: 'ANSWER_FAILED', name: 'ANSWER_FAILED' }],
            transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [slowCall] }],
          },
        }],
        pages: [{ name: 'SlowBack', path: '', protocol: 'boot', traits: [{ ref: 'Warm' }] }],
      },
      {
        name: 'Fast',
        entity: { name: 'Door', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [{
          name: 'Gate', linkedEntity: 'Door',
          stateMachine: {
            states: [{ name: 'fresh', isInitial: true }, { name: 'ready' }, { name: 'poked' }],
            events: [{ key: 'INIT', name: 'INIT' }, { key: 'POKE', name: 'POKE' }],
            transitions: [{ from: 'fresh', to: 'ready', event: 'INIT' }, { from: 'ready', to: 'poked', event: 'POKE' }],
          },
        }],
        pages: [{ name: 'FastBack', path: '', protocol: 'boot', traits: [{ ref: 'Gate' }] }],
      },
    ],
  });

  // The request names no client: a session no mount set up is refused (EXEC-DIST-19).
  const poke = async (slow: boolean) => {
    let release: () => void = () => {};
    let entered: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const called = new Promise<void>((r) => { entered = r; });
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false, effectHandlers: { callService: async () => { entered(); if (slow) await gate; return { answer: 1 }; } } });
    const registered = runtime.register(twoBoots());
    await called;
    if (!slow) await registered;
    const poked = runtime.processOrbitalEvent('Fast', { event: 'POKE', targetTrait: 'Gate' });
    await new Promise((r) => setTimeout(r, 20));
    release();
    await registered;
    return poked;
  };

  it.skipIf(MEMORY_KERNEL_PATH === undefined)('a request made while one orbital\'s mount is slow does not overtake another\'s mount', async () => {
    expect(await poke(true)).toMatchObject({ success: true, states: { Gate: 'poked' } });
  }, 5000);

  it.skipIf(MEMORY_KERNEL_PATH === undefined)('control: the same request after both mounts answers the same', async () => {
    expect(await poke(false)).toMatchObject({ success: true, states: { Gate: 'poked' } });
  }, 5000);
});

const starter: Trait = {
  name: 'Starter', linkedEntity: 'Job',
  emits: [{ event: 'PING', scope: 'internal' }],
  stateMachine: {
    states: [{ name: 'idle', isInitial: true }, { name: 'started' }],
    events: [{ key: 'SUBMIT', name: 'SUBMIT' }],
    transitions: [{ from: 'idle', to: 'started', event: 'SUBMIT', effects: [['emit', 'PING'], render('started')] }],
  },
};

const helper: Trait = {
  name: 'Helper', linkedEntity: 'Job',
  listens: [{ event: 'PING', source: { kind: 'trait', trait: 'Starter' }, triggers: 'ASK' }],
  emits: [{ event: 'ANSWERED', scope: 'internal' }, { event: 'ANSWER_FAILED', scope: 'internal' }],
  stateMachine: {
    states: [{ name: 'idle', isInitial: true }, { name: 'asking' }, { name: 'done' }, { name: 'failed' }],
    events: [{ key: 'ASK', name: 'ASK' }, { key: 'ANSWERED', name: 'ANSWERED' }, { key: 'ANSWER_FAILED', name: 'ANSWER_FAILED' }],
    transitions: [
      { from: 'idle', to: 'asking', event: 'ASK', effects: [slowCall, render('asking')] },
      { from: 'asking', to: 'done', event: 'ANSWERED', effects: [render('done')] },
      { from: 'asking', to: 'failed', event: 'ANSWER_FAILED', effects: [render('failed')] },
    ],
  },
};

const storeDriverSchema = (): OrbitalSchema => ({
  name: 'driven',
  typeContractVersion: 1,
  version: '1.0.0',
  orbitals: [
    { name: 'App', pages: [], entity: { name: 'Job', persistence: 'persistent', store: 'Rows', fields: [{ name: 'id', type: 'string' }] }, traits: [] },
    {
      name: 'Rows',
      pages: [],
      entity: { name: 'RowsRun', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: [{ ...starter, linkedEntity: 'RowsRun' }, { ...helper, linkedEntity: 'RowsRun' }],
    },
  ],
});

const keyedCall: TypedEffect = ['call-service', 'svc', 'work', {}, { key: 'job', emit: { success: 'ANSWERED', failure: 'ANSWER_FAILED', cancelled: 'STOPPED' } }];

const keyed: Trait = {
  name: 'Keyed', linkedEntity: 'Job',
  emits: [{ event: 'NEXT', scope: 'internal' }, { event: 'ANSWERED', scope: 'internal' }, { event: 'ANSWER_FAILED', scope: 'internal' }, { event: 'STOPPED', scope: 'internal' }],
  stateMachine: {
    states: [{ name: 'idle', isInitial: true }, { name: 'first' }, { name: 'building' }, { name: 'stopped' }],
    events: [{ key: 'GO', name: 'GO' }, { key: 'NEXT', name: 'NEXT' }, { key: 'STOP', name: 'STOP' }, { key: 'ANSWERED', name: 'ANSWERED' }, { key: 'ANSWER_FAILED', name: 'ANSWER_FAILED' }, { key: 'STOPPED', name: 'STOPPED' }],
    transitions: [
      { from: 'idle', to: 'first', event: 'GO', effects: [['emit', 'NEXT']] },
      { from: 'first', to: 'building', event: 'NEXT', effects: [keyedCall] },
      { from: 'building', to: 'building', event: 'STOP', effects: [['cancel-call', 'job']] },
      { from: 'building', to: 'stopped', event: 'STOPPED', guard: ['=', '@payload.key', 'job'], effects: [render('stopped')] },
    ],
  },
};

const chain: Trait = {
  name: 'Chain', linkedEntity: 'Job',
  emits: [{ event: 'NEXT', scope: 'internal' }, { event: 'ANSWERED', scope: 'internal' }, { event: 'ANSWER_FAILED', scope: 'internal' }],
  stateMachine: {
    states: [{ name: 'idle', isInitial: true }, { name: 'first' }, { name: 'building' }, { name: 'built' }],
    events: [{ key: 'GO', name: 'GO' }, { key: 'NEXT', name: 'NEXT' }, { key: 'ANSWERED', name: 'ANSWERED' }, { key: 'ANSWER_FAILED', name: 'ANSWER_FAILED' }],
    transitions: [
      { from: 'idle', to: 'first', event: 'GO', effects: [['emit', 'NEXT']] },
      { from: 'first', to: 'building', event: 'NEXT', effects: [slowCall, render('building')] },
      { from: 'building', to: 'built', event: 'ANSWERED', effects: [render('built')] },
    ],
  },
};

const schema = (): OrbitalSchema => ({
  name: 'deferred',
  typeContractVersion: 1,
  version: '1.0.0',
  orbitals: [{
    name: 'App',
    pages: [],
    entity: { name: 'Job', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [starter, helper, chain, keyed],
  }],
});

function gatedRuntime(outcome: 'resolve' | 'reject' = 'resolve') {
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => { release = r; });
  const runtime = new OrbitalServerRuntime({
    debug: false,
    effectHandlers: {
      callService: async () => {
        await gate;
        if (outcome === 'reject') throw new Error('model down');
        return { answer: 42 };
      },
    },
  });
  const dispatched: HostDispatchItem[] = [];
  let notify: () => void = () => {};
  const arrived = new Promise<void>((r) => { notify = r; });
  runtime.setHostDispatchSink((item) => { dispatched.push(item); notify(); });
  return { runtime, release, dispatched, arrived };
}

const mountTab = (runtime: OrbitalServerRuntime, orbital: string) => runtime.processOrbitalEvent(orbital, { event: 'INIT', clientId: 'tab-1', mount: [] });

const rendered = (texts: unknown[] | undefined) => (texts ?? []).flatMap((e) => (Array.isArray(e) && e[0] === 'render-ui' ? [(e[2] as { content?: string }).content] : []));

describe('a call in a follow-on step', () => {
  it('a listener\'s call does not hold the request; its outcome arrives as its own dispatch', async () => {
    const { runtime, release, dispatched, arrived } = gatedRuntime();
    await runtime.register(schema());
    await mountTab(runtime, 'App');
    const response = await runtime.processOrbitalEvent('App', { event: 'SUBMIT', targetTrait: 'Starter', clientId: 'tab-1' });
    expect(response.states).toMatchObject({ Starter: 'started', Helper: 'asking' });
    expect(dispatched).toEqual([]);
    release();
    await arrived;
    expect(dispatched[0]).toMatchObject({ orbitalName: 'App', originClientId: 'tab-1', request: { event: 'ANSWERED', targetTrait: 'Helper' } });
    expect(dispatched[0]?.response.states).toMatchObject({ Helper: 'done' });
    expect(rendered(dispatched[0]?.response.clientEffectsByTrait?.map((e) => e.effect))).toContain('done');
  });

  it('the outcome is also a live item carrying its dispatch, made by the kernel for the tab that asked', async () => {
    const { runtime, release, dispatched, arrived } = gatedRuntime();
    const live: JsonValue[] = [];
    await runtime.register(schema());
    await mountTab(runtime, 'App');
    runtime['kernelPorts']().substrateStream?.('program/live', [{ clientId: 'tab-1' }])?.subscribe(
      (frame) => live.push(frame),
      () => undefined,
      (error) => { throw error; },
    );
    await runtime.processOrbitalEvent('App', { event: 'SUBMIT', targetTrait: 'Starter', clientId: 'tab-1' });
    release();
    await arrived;
    // A session's stream carries a dispatch as the text its tab reads (EXEC-DIST-9).
    const carried = live.flatMap((frame): JsonValue[] =>
      (frame !== null && typeof frame === 'object' && !Array.isArray(frame) && frame['type'] === 'dispatch' && typeof frame['text'] === 'string' ? [JSON.parse(frame['text'])] : []));
    expect(carried).toHaveLength(1);
    expect(carried[0]).toMatchObject({ orbitalName: 'App', request: { event: 'ANSWERED', targetTrait: 'Helper' } });
    expect(carried[0]).toEqual(expect.objectContaining({ response: dispatched[0]?.response }));
  });

  it('the calling trait\'s own next step is a follow-on too', async () => {
    const { runtime, release, dispatched, arrived } = gatedRuntime();
    await runtime.register(schema());
    await mountTab(runtime, 'App');
    const response = await runtime.processOrbitalEvent('App', { event: 'GO', targetTrait: 'Chain', clientId: 'tab-1' });
    expect(response.states).toMatchObject({ Chain: 'building' });
    expect(rendered(response.clientEffectsByTrait?.map((e) => e.effect))).toContain('building');
    release();
    await arrived;
    expect(dispatched[0]?.response.states).toMatchObject({ Chain: 'built' });
  });

  const rowsSchema = (ownerId: string): OrbitalSchema => {
    const create: TypedEffect = ['persist', 'create', 'Note', { id: 'note-row', ownerId }, { emit: { success: 'SAVED' } }];
    return {
      name: 'sinkRows', typeContractVersion: 1, version: '1.0.0',
      orbitals: [{
        name: 'App', pages: [],
        entity: {
          name: 'Note', persistence: 'persistent', read_policy: ['=', '@entity.ownerId', '@user.id'], create_policy: true,
          fields: [{ name: 'id', type: 'string', primaryKey: true }, { name: 'ownerId', type: 'string' }],
        },
        traits: [starter, {
          name: 'Writer', linkedEntity: 'Note',
          listens: [{ event: 'PING', source: { kind: 'trait', trait: 'Starter' }, triggers: 'ASK' }],
          emits: [{ event: 'ANSWERED', scope: 'internal' }, { event: 'ANSWER_FAILED', scope: 'internal' }, { event: 'SAVED', scope: 'external' }],
          stateMachine: {
            states: [{ name: 'idle', isInitial: true }, { name: 'asking' }, { name: 'done' }],
            events: [{ key: 'ASK', name: 'ASK' }, { key: 'ANSWERED', name: 'ANSWERED' }, { key: 'ANSWER_FAILED', name: 'ANSWER_FAILED' }],
            transitions: [
              { from: 'idle', to: 'asking', event: 'ASK', effects: [slowCall] },
              { from: 'asking', to: 'done', event: 'ANSWERED', effects: [create] },
            ],
          },
        }],
      }],
    };
  };

  const sunk = async (ownerId: string) => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false, effectHandlers: { callService: async () => { await gate; return { answer: 1 }; } } });
    const dispatched: HostDispatchItem[] = [];
    let notify: () => void = () => {};
    const arrived = new Promise<void>((r) => { notify = r; });
    runtime.setHostDispatchSink((item) => { dispatched.push(item); notify(); });
    await runtime.register(rowsSchema(ownerId));
    await mountTab(runtime, 'App');
    await runtime.processOrbitalEvent('App', { event: 'SUBMIT', targetTrait: 'Starter', clientId: 'tab-1' });
    release();
    await arrived;
    return JSON.stringify(dispatched);
  };

  it.skipIf(MEMORY_KERNEL_PATH === undefined)('the host-dispatch sink gets no row the asking tab may not read', async () => {
    expect(await sunk('bob')).not.toContain('note-row');
  }, 5000);

  it.skipIf(MEMORY_KERNEL_PATH === undefined)('control: the host-dispatch sink gets a row the asking tab may read', async () => {
    expect(await sunk('anonymous')).toContain('note-row');
  }, 5000);

  it('control: a request\'s own call still answers in that request', async () => {
    const { runtime, release, dispatched } = gatedRuntime();
    await runtime.register(schema());
    await mountTab(runtime, 'App');
    let answered = false;
    const pending = runtime.processOrbitalEvent('App', { event: 'ASK', targetTrait: 'Helper', clientId: 'tab-1' }).then((r) => { answered = true; return r; });
    await new Promise((r) => setTimeout(r, 10));
    expect(answered).toBe(false);
    release();
    const response = await pending;
    expect(response.states).toMatchObject({ Helper: 'done' });
    expect(dispatched).toEqual([]);
  });

  it('edge: a failed follow-on call arrives as its failure event', async () => {
    const { runtime, release, dispatched, arrived } = gatedRuntime('reject');
    await runtime.register(schema());
    await mountTab(runtime, 'App');
    await runtime.processOrbitalEvent('App', { event: 'SUBMIT', targetTrait: 'Starter', clientId: 'tab-1' });
    release();
    await arrived;
    expect(dispatched[0]?.request).toMatchObject({ event: 'ANSWER_FAILED', targetTrait: 'Helper' });
    expect(dispatched[0]?.response.states).toMatchObject({ Helper: 'failed' });
  });

  it('edge: a cancelled keyed follow-on call arrives as its cancelled event', async () => {
    const { runtime, dispatched, arrived } = gatedRuntime();
    await runtime.register(schema());
    await mountTab(runtime, 'App');
    const response = await runtime.processOrbitalEvent('App', { event: 'GO', targetTrait: 'Keyed', clientId: 'tab-1' });
    expect(response.states).toMatchObject({ Keyed: 'building' });
    await runtime.processOrbitalEvent('App', { event: 'STOP', targetTrait: 'Keyed', clientId: 'tab-1' });
    await arrived;
    // The cancelled event carries the key to the server step (its guard reads it); a server-run trait's browser push carries no payload (EXEC-QUEUE-10).
    expect(dispatched[0]?.request).toMatchObject({ event: 'STOPPED', targetTrait: 'Keyed' });
    expect(dispatched[0]?.response.states).toMatchObject({ Keyed: 'stopped' });
  });

  it('control: a host with no host-dispatch sink keeps the call in the request (nowhere to deliver its outcome)', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    const runtime = new OrbitalServerRuntime({ debug: false, effectHandlers: { callService: async () => { await gate; return { answer: 1 }; } } });
    await runtime.register(schema());
    await mountTab(runtime, 'App');
    let answered = false;
    const pending = runtime.processOrbitalEvent('App', { event: 'SUBMIT', targetTrait: 'Starter', clientId: 'tab-1' }).then((r) => { answered = true; return r; });
    await new Promise((r) => setTimeout(r, 10));
    expect(answered).toBe(false);
    release();
    expect((await pending).states).toMatchObject({ Helper: 'done' });
  });

  const selfAsking = (): OrbitalSchema => ({
    name: 'selfAsk', typeContractVersion: 1, version: '1.0.0',
    orbitals: [{
      name: 'App', pages: [],
      entity: { name: 'Job', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: [
        { name: 'Asker', linkedEntity: 'Job', stateMachine: {
          states: [{ name: 'idle', isInitial: true }],
          events: [{ key: 'GO', name: 'GO' }, { key: 'DONE', name: 'DONE' }],
          transitions: [
            { from: 'idle', to: 'idle', event: 'GO', effects: [['program/dispatch', 'App.Worker.WORK', {}, { orbital: 'App', targetTrait: 'Worker', event: 'WORK' }, { key: 'ask', emit: { success: 'DONE', failure: 'DONE' } }]] },
            { from: 'idle', to: 'idle', event: 'DONE' },
          ],
        } },
        { name: 'Worker', linkedEntity: 'Job', stateMachine: {
          states: [{ name: 'idle', isInitial: true }, { name: 'worked' }],
          events: [{ key: 'WORK', name: 'WORK' }],
          transitions: [{ from: 'idle', to: 'worked', event: 'WORK' }],
        } },
      ],
    }],
  });

  const askedItsOwnLane = async (sink: boolean) => {
    const runtime = new OrbitalServerRuntime({ debug: false });
    if (sink) runtime.setHostDispatchSink(() => {});
    await runtime.register(selfAsking());
    await mountTab(runtime, 'App');
    const engine = runtime['kernelEngine'];
    if (engine === null) throw new Error('the runtime has no kernel');
    const ran = vi.spyOn(engine, 'evaluate');
    const went = await runtime.processOrbitalEvent('App', { event: 'GO', targetTrait: 'Asker', clientId: 'tab-1' });
    expect(went.error).toBeUndefined();
    await vi.waitFor(() => expect(ran.mock.calls.map(([, request]) => request.event)).toContain('DONE'), { timeout: 4000 });
  };

  it('a keyed program/dispatch into the asking lane ends on a host with no host-dispatch sink', async () => {
    await askedItsOwnLane(false);
  }, 5000);

  it('control: the same keyed program/dispatch ends with a sink', async () => {
    await askedItsOwnLane(true);
  }, 5000);

  it('a store driver\'s completion is never handed to the host-dispatch sink (EXEC-STORE-4)', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => { release = r; });
    let called = 0;
    const runtime = new OrbitalServerRuntime({ debug: false, effectHandlers: { callService: async () => { called += 1; await gate; return { answer: 1 }; } } });
    const dispatched: HostDispatchItem[] = [];
    runtime.setHostDispatchSink((item) => { dispatched.push(item); });
    await runtime.register(storeDriverSchema());
    await mountTab(runtime, 'Rows');
    await runtime.processOrbitalEvent('Rows', { event: 'SUBMIT', targetTrait: 'Starter', clientId: 'tab-1' });
    release();
    await new Promise((r) => setTimeout(r, 100));
    expect(called).toBe(1);
    expect(dispatched).toEqual([]);
  });
});
