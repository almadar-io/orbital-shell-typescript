import './helpers/kernel-evaluator.setup.js';
/**
 * The kernel-backed engine (`OrbitalServerRuntime`, `evaluateOrbitalEvent`'s `kernel`
 * dep): the Rust kernel decides every step, this package answers the I/O it asks for. Needs the built
 * `@almadar/kernel` (ALMADAR_KERNEL_DIR) and a kernel with a `MemoryStore` (ALMADAR_KERNEL_NODE or
 * ORBITAL_KERNEL_MEMORY_WASM); the suite is skipped without them.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameDelta } from '@almadar/core/kernel-wire';
import type { EntityRow, EventPayload, JsonObject, JsonValue, OrbitalSchema, PersistenceAdapter, ServiceHostPorts } from '@almadar/core';
import { OrbitalServerRuntime } from '../../src/runtime/OrbitalServerRuntime.js';
import { InFlightCalls, type NativeMemoryPersistenceAdapter } from '@almadar/shell-runtime';
import { answerRequest, decodeCompletionRequest, type DeferredCallOutcome, type KernelAnswerScope, type KernelHostPorts } from '@almadar/shell-runtime';
import type { KernelModule } from '@almadar/shell-runtime';
import { KERNEL_DIR } from './helpers/kernel-module.js';
import { MEMORY_KERNEL_PATH, memoryKernel, nativeMemory } from './helpers/native-memory.js';

const emit = { emit: { success: 'SAVED', failure: 'SAVE_FAILED' } };

const mount = (runtime: OrbitalServerRuntime, orbital: string, clientId: string) => runtime.processOrbitalEvent(orbital, { event: 'INIT', clientId, mount: [] });
const mountWatcher = (runtime: OrbitalServerRuntime, clientId: string) => runtime.processOrbitalEvent('Main', { event: 'INIT', clientId, mount: [{ trait: 'Watcher', event: 'INIT' }] });

function notes(): OrbitalSchema {
  return {
    name: 'notes',
    typeContractVersion: 1,
    version: '1.0.0',
    orbitals: [{
      name: 'Main',
      pages: [],
      entity: { name: 'Note', persistence: 'persistent', collection: 'notes', read_policy: true, create_policy: true, fields: [{ name: 'id', type: 'string', primaryKey: true }, { name: 'title', type: 'string' }] },
      traits: [{
        name: 'Draft',
        linkedEntity: 'Note',
        stateMachine: {
          states: [{ name: 'editing', isInitial: true }, { name: 'saving' }, { name: 'saved' }, { name: 'failed' }],
          events: [{ key: 'SAVE', name: 'SAVE' }, { key: 'SAVED', name: 'SAVED' }, { key: 'SAVE_FAILED', name: 'SAVE_FAILED' }],
          transitions: [
            { from: 'editing', to: 'saving', event: 'SAVE', effects: [['persist', 'create', 'Note', { id: 'd1', title: 'draft' }, emit]] },
            { from: 'saving', to: 'saved', event: 'SAVED' },
            { from: 'saving', to: 'failed', event: 'SAVE_FAILED' },
          ],
        },
      }],
    }],
  };
}

/** `notes` with a browser-run trait that listens to `Draft`'s success: the client that mounts it hears the persist. */
function heardNotes(): OrbitalSchema {
  const schema = notes();
  schema.orbitals[0].traits.push({
    name: 'Watcher',
    linkedEntity: 'Note',
    dispatch: 'client',
    listens: [{ event: 'SAVED', triggers: 'SEEN', source: { kind: 'trait', trait: 'Draft' } }],
    stateMachine: {
      states: [{ name: 'idle', isInitial: true }],
      events: [{ key: 'INIT', name: 'INIT' }, { key: 'SEEN', name: 'SEEN' }],
      transitions: [{ from: 'idle', to: 'idle', event: 'INIT' }, { from: 'idle', to: 'idle', event: 'SEEN' }],
    },
  });
  return schema;
}

/** `notes` with `Draft` on a boot page: the program's one instance, which `getState` reads. */
function bootNotes(): OrbitalSchema {
  const schema = notes();
  schema.orbitals[0].pages = [{ name: 'Background', path: '', protocol: 'boot', traits: [{ ref: 'Draft' }] }];
  return schema;
}

function endpoints(): OrbitalSchema {
  const lifecycle = (name: string) => ({
    name,
    linkedEntity: 'Note',
    stateMachine: {
      states: [{ name: 'idle', isInitial: true }, { name: 'ready' }],
      events: [{ key: 'INIT', name: 'INIT' }],
      transitions: [{ from: 'idle', to: 'ready', event: 'INIT' }],
    },
  });
  return {
    name: 'endpoints',
    typeContractVersion: 1,
    version: '1.0.0',
    orbitals: [{
      name: 'Main',
      pages: [
        { name: 'Home', path: '/', traits: [{ ref: 'ViewT' }] },
        { name: 'Background', path: '', protocol: 'boot', traits: [{ ref: 'BootT' }] },
      ],
      entity: { name: 'Note', persistence: 'persistent', collection: 'notes', fields: [{ name: 'id', type: 'string', primaryKey: true }] },
      traits: [lifecycle('ViewT'), lifecycle('BootT')],
    }],
  };
}

function service(): OrbitalSchema {
  const options = { emit: { success: 'DONE', failure: 'FAILED' } };
  return {
    name: 'svc',
    typeContractVersion: 1,
    version: '1.0.0',
    orbitals: [{
      name: 'Main',
      pages: [],
      entity: { name: 'Run', fields: [{ name: 'id', type: 'string' }] },
      traits: [{
        name: 'Runner',
        linkedEntity: 'Run',
        stateMachine: {
          states: [{ name: 'idle', isInitial: true }, { name: 'done' }, { name: 'failed' }],
          events: [{ key: 'GO', name: 'GO' }, { key: 'DONE', name: 'DONE' }, { key: 'FAILED', name: 'FAILED' }],
          transitions: [
            { from: 'idle', to: 'idle', event: 'GO', effects: [['call-service', 'test-svc', 'run', { event: 'a' }, options]] },
            { from: 'idle', to: 'done', event: 'DONE', effects: [['set', '@entity.got', '@payload']] },
            { from: 'idle', to: 'failed', event: 'FAILED', effects: [['set', '@entity.got', '@payload']] },
          ],
        },
      }],
    }],
  };
}

describe.skipIf(KERNEL_DIR === undefined || MEMORY_KERNEL_PATH === undefined)('kernel engine', () => {
  let kernel: KernelModule;
  beforeAll(async () => {
    kernel = await memoryKernel();
  });

  const open = async (schema: OrbitalSchema, config: ConstructorParameters<typeof OrbitalServerRuntime>[0] = {}): Promise<OrbitalServerRuntime> => {
    const runtime = new OrbitalServerRuntime({ kernel, ...config });
    await runtime.register(schema);
    return runtime;
  };

  /** The `program/live` frames `clientId`'s stream receives (none: the anonymous viewer's). */
  const listen = (runtime: OrbitalServerRuntime, clientId?: string): JsonValue[] => {
    const heard: JsonValue[] = [];
    runtime['kernelPorts']().substrateStream?.('program/live', [clientId === undefined ? {} : { clientId }])?.subscribe(
      (frame) => heard.push(frame),
      () => undefined,
      (error) => { throw error; },
    );
    return heard;
  };

  // Twin of orbital-core `exec_conc_2_the_kernel_queues_a_request_behind_a_dispatch_parked_on_an_unkeyed_ask`.
  describe('the kernel orders requests (EXEC-CONC-2)', () => {
    const laned = (): OrbitalSchema => ({
      name: 'laned',
      typeContractVersion: 1,
      version: '1.0.0',
      orbitals: [{
        name: 'Main',
        pages: [],
        entity: { name: 'Job', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [
          { name: 'Asker', linkedEntity: 'Job', stateMachine: {
            states: [{ name: 'idle', isInitial: true }, { name: 'asked' }, { name: 'nudged' }],
            events: [{ key: 'ASK', name: 'ASK' }, { key: 'NUDGE', name: 'NUDGE' }],
            transitions: [
              { from: 'idle', to: 'asked', event: 'ASK', effects: [['call-service', 'svc', 'work', {}]] },
              { from: 'asked', to: 'nudged', event: 'NUDGE' },
            ],
          } },
          { name: 'Counter', linkedEntity: 'Job', stateMachine: {
            states: [{ name: 'zero', isInitial: true }, { name: 'one' }],
            events: [{ key: 'TOUCH', name: 'TOUCH' }],
            transitions: [{ from: 'zero', to: 'one', event: 'TOUCH' }],
          } },
        ],
      }],
    });

    const parked = async (): Promise<{ runtime: OrbitalServerRuntime; order: string[]; send: (event: string, targetTrait: string) => ReturnType<OrbitalServerRuntime['processOrbitalEvent']>; answer: () => void }> => {
      let release: (value: EventPayload) => void = () => undefined;
      const order: string[] = [];
      const runtime = await open(laned(), { effectHandlers: { callService: () => new Promise<EventPayload>((resolve) => { release = resolve; }) } });
      await mount(runtime, 'Main', 'tab-1');
      const send = (event: string, targetTrait: string): ReturnType<OrbitalServerRuntime['processOrbitalEvent']> =>
        runtime.processOrbitalEvent('Main', { event, targetTrait, clientId: 'tab-1' }).then((r) => { order.push(event); return r; });
      return { runtime, order, send, answer: () => release({ ok: true }) };
    };

    it('a request for a trait whose unkeyed service call is open runs after that dispatch commits', async () => {
      const { order, send, answer } = await parked();
      const asking = send('ASK', 'Asker');
      await new Promise((r) => setTimeout(r, 5));
      const nudging = send('NUDGE', 'Asker');
      await new Promise((r) => setTimeout(r, 50));
      expect(order).toEqual([]);
      answer();
      const [asked, nudged] = await Promise.all([asking, nudging]);
      expect(asked.success).toBe(true);
      // NUDGE has a transition only out of "asked", the state the answered dispatch commits.
      expect(nudged.states).toMatchObject({ Asker: 'nudged' });
      expect(order).toEqual(['ASK', 'NUDGE']);
    });

    // Twin of orbital-core `a_trait_waiting_on_its_store_lets_the_same_viewers_other_trait_run` (EXEC-CONC-15).
    it('a request for another trait of the same session does not wait for it', async () => {
      const { order, send, answer } = await parked();
      const asking = send('ASK', 'Asker');
      await new Promise((r) => setTimeout(r, 5));
      expect((await send('TOUCH', 'Counter')).states).toMatchObject({ Counter: 'one' });
      expect(order).toEqual(['TOUCH']);
      answer();
      expect((await asking).states).toMatchObject({ Asker: 'asked' });
    });

    it('control: with the lane free a request runs at once', async () => {
      const runtime = await open(laned());
      const touched = await runtime.processOrbitalEvent('Main', { event: 'TOUCH', targetTrait: 'Counter' });
      expect(touched.states).toMatchObject({ Counter: 'one' });
    });
  });

  // Twin of orbital-core `exec_dist_9_a_clients_frame_is_its_own_session_and_another_client_does_not_overwrite_it`.
  describe('a client session owns its frames (EXEC-DIST-9)', () => {
    const drafts = (): OrbitalSchema => ({
      name: 'drafts',
      typeContractVersion: 1,
      version: '1.0.0',
      orbitals: [{
        name: 'Main',
        pages: [],
        entity: { name: 'Draft', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }, { name: 'name', type: 'string' }, { name: 'seen', type: 'string' }] },
        traits: [{ name: 'Editor', linkedEntity: 'Draft', stateMachine: {
          states: [{ name: 'idle', isInitial: true }],
          events: [{ key: 'SET', name: 'SET' }, { key: 'LOOK', name: 'LOOK' }],
          transitions: [
            { from: 'idle', to: 'idle', event: 'SET', effects: [['set', '@entity.name', '@payload.name']] },
            { from: 'idle', to: 'idle', event: 'LOOK', effects: [['set', '@entity.seen', '@entity.name']] },
          ],
        } }],
      }],
    });
    const seen = (response: { frames?: FrameDelta }): JsonValue | undefined => {
      let value: JsonValue | undefined;
      for (const op of response.frames?.ops ?? []) {
        if (op[0] === 'set') value = op[1]['Editor']?.['seen'] ?? value;
        if (op[0] === 'put' && op[1] === 'Editor') value = op[2]['seen'];
      }
      return value;
    };

    it('another client\'s dispatch does not overwrite a client\'s frame', async () => {
      const runtime = await open(drafts());
      await mount(runtime, 'Main', 'tab-a');
      await mount(runtime, 'Main', 'tab-b');
      await runtime.processOrbitalEvent('Main', { event: 'SET', targetTrait: 'Editor', clientId: 'tab-a', payload: { name: 'app' } });
      await runtime.processOrbitalEvent('Main', { event: 'SET', targetTrait: 'Editor', clientId: 'tab-b', payload: { name: 'cli' } });
      expect(seen(await runtime.processOrbitalEvent('Main', { event: 'LOOK', targetTrait: 'Editor', clientId: 'tab-a' }))).toBe('app');
      expect(seen(await runtime.processOrbitalEvent('Main', { event: 'LOOK', targetTrait: 'Editor', clientId: 'tab-b' }))).toBe('cli');
    });
  });

  it('runs a persisting dispatch through the persistence adapter', async () => {
    const persistence = await nativeMemory();
    const runtime = await open(bootNotes(), { persistence });
    const response = await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft' });
    expect(response.success).toBe(true);
    expect(response.states).toEqual({ Draft: 'saved' });
    expect(await persistence.getById('Note', 'd1')).toMatchObject({ id: 'd1', title: 'draft' });
    expect(runtime.getState('Main', 'Draft')).toMatchObject({ currentState: 'saved' });
    expect(runtime.getState('Main')).toEqual({ Draft: expect.objectContaining({ currentState: 'saved' }) });
  });

  it('a persist success is a live item the kernel makes for every connection but the request\'s own', async () => {
    const persistence = await nativeMemory();
    const runtime = await open(heardNotes(), { persistence });
    for (const tab of ['tab-1', 'tab-2']) await mountWatcher(runtime, tab);
    const peer = listen(runtime, 'tab-2');
    const own = listen(runtime, 'tab-1');
    await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft', clientId: 'tab-1' });
    expect(peer).toEqual([expect.objectContaining({ event: 'SAVED', source: expect.objectContaining({ trait: 'Draft' }) })]);
    expect(peer[0]).not.toHaveProperty('type');
    expect(own).toEqual([]);
  });

  it('program/live frames are numbered by the kernel: a stream of another client hears the item as its frame, the origin does not', async () => {
    const persistence = await nativeMemory();
    const runtime = await open(heardNotes(), { persistence });
    await mountWatcher(runtime, 'tab-1');
    await mountWatcher(runtime, 'tab-2');
    const heard: Record<string, unknown[]> = { 'tab-1': [], 'tab-2': [] };
    const streamOf = (clientId: string) => runtime['kernelPorts']().substrateStream?.('program/live', [{ clientId }]);
    const origin = streamOf('tab-1');
    const peer = streamOf('tab-2');
    origin?.subscribe((frame) => heard['tab-1']?.push(frame));
    peer?.subscribe((frame) => heard['tab-2']?.push(frame));
    await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft', clientId: 'tab-1' });
    expect(heard['tab-1']).toEqual([]);
    expect(heard['tab-2']).toEqual([expect.objectContaining({ event: 'SAVED' })]);
  });

  // The host relays what the kernel's wake gives it with the item's own target.
  const relayedToTwoTabs = async (target: 'origin' | 'peers') => {
    const runtime = await open(heardNotes(), { persistence: await nativeMemory() });
    await mountWatcher(runtime, 'tab-1');
    await mountWatcher(runtime, 'tab-2');
    const origin = listen(runtime, 'tab-1');
    const other = listen(runtime, 'tab-2');
    runtime['wakeClock']['relayed']([{ event: 'SAVED', payload: { id: 'd1' }, source: { orbital: 'Main', trait: 'Draft' }, originClientId: 'tab-1', target }]);
    return { origin, other };
  };

  it('a_relayed_origin_item_reaches_only_its_origin_client', async () => {
    const { origin, other } = await relayedToTwoTabs('origin');
    expect(origin).toEqual([expect.objectContaining({ event: 'SAVED' })]);
    expect(other).toEqual([]);
  });

  it('a_relayed_peers_item_reaches_the_other_clients', async () => {
    const { origin, other } = await relayedToTwoTabs('peers');
    expect(origin).toEqual([]);
    expect(other).toEqual([expect.objectContaining({ event: 'SAVED' })]);
  });

  const twoPeerStreams = async (failFirstRead: boolean) => {
    const persistence = await nativeMemory();
    const runtime = await open(heardNotes(), { persistence });
    const heard: unknown[] = [];
    const failures: string[] = [];
    for (const tab of ['tab-1', 'tab-2', 'tab-3']) await mountWatcher(runtime, tab);
    for (const clientId of ['tab-2', 'tab-3']) {
      const stop: (() => void) | undefined = runtime['kernelPorts']().substrateStream?.('program/live', [{ clientId }])?.subscribe(
        (frame) => heard.push(frame),
        () => undefined,
        (error) => { failures.push(error.message); stop?.(); },
      );
    }
    if (failFirstRead) {
      vi.spyOn(runtime['requireKernelEngine'](), 'liveStreamNext').mockImplementationOnce(() => { throw new Error('viewer unreadable'); });
    }
    const response = await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft', clientId: 'tab-1' });
    return { response, heard, failures };
  };

  it('a_failed_stream_read_fails_that_stream_and_the_others_keep_draining', async () => {
    const { response, heard, failures } = await twoPeerStreams(true);
    expect(failures).toEqual(['viewer unreadable']);
    expect(heard).toEqual([expect.objectContaining({ event: 'SAVED' })]);
    expect(response.success).toBe(true);
  });

  it('control_with_every_stream_read_both_peers_hear_the_item_and_neither_fails', async () => {
    const { response, heard, failures } = await twoPeerStreams(false);
    expect(failures).toEqual([]);
    expect(heard).toHaveLength(2);
    expect(response.success).toBe(true);
  });

  const twoListeners = (): OrbitalSchema => ({
    name: 'two',
    typeContractVersion: 1,
    version: '1.0.0',
    orbitals: [{
      name: 'Desk',
      pages: [],
      entity: { name: 'Board', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: ['One', 'Two'].map((name) => ({
        name,
        linkedEntity: 'Board',
        stateMachine: {
          states: [{ name: 'idle', isInitial: true }, { name: 'done' }],
          events: [{ key: 'GO', name: 'Go' }],
          transitions: [{ from: 'idle', to: 'done', event: 'GO' }],
        },
      })),
    }],
  });

  it('a payload field `_targetTrait` does not choose the trait', async () => {
    const runtime = await open(twoListeners());
    await mount(runtime, 'Desk', 'tab-1');
    const answer = await runtime.processOrbitalEvent('Desk', { event: 'GO', clientId: 'tab-1', payload: { _targetTrait: 'One' } });
    expect(answer.states).toMatchObject({ One: 'done', Two: 'done' });
  });

  it('control: the declared `targetTrait` field chooses the trait', async () => {
    const runtime = await open(twoListeners());
    await mount(runtime, 'Desk', 'tab-1');
    const answer = await runtime.processOrbitalEvent('Desk', { event: 'GO', clientId: 'tab-1', targetTrait: 'One' });
    expect(answer.states).toMatchObject({ One: 'done' });
    expect(answer.states?.['Two']).not.toBe('done');
  });

  it('an emitted source carries no host-added originClientId', async () => {
    const runtime = await open(notes(), { persistence: await nativeMemory() });
    await mount(runtime, 'Main', 'tab-1');
    const answer = await runtime.processOrbitalEvent('Main', { event: 'SAVE', clientId: 'tab-1', targetTrait: 'Draft' });
    const sources = answer.emittedEvents.flatMap((emitted) => (emitted.source === undefined ? [] : [emitted.source]));
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) expect(source).not.toHaveProperty('originClientId');
  });

  const drainedOnOpen = async (frames: JsonObject[]) => {
    const runtime = await open(notes(), { persistence: await nativeMemory() });
    await mount(runtime, 'Main', 'tab-1');
    const next = vi.spyOn(runtime['requireKernelEngine'](), 'liveStreamNext').mockReturnValue(undefined);
    for (const frame of frames) next.mockReturnValueOnce(frame);
    const heard: unknown[] = [];
    runtime['kernelPorts']().substrateStream?.('program/live', [{ clientId: 'tab-1' }])?.subscribe((frame) => heard.push(frame));
    return { heard, reads: next.mock.calls.length };
  };

  const anonymousStream = async (answer: string | undefined) => {
    const runtime = await open(notes(), { persistence: await nativeMemory() });
    vi.spyOn(runtime['requireKernelEngine']()['handle'], 'liveItemForClient').mockReturnValue(answer);
    const heard: unknown[] = [];
    runtime['kernelPorts']().substrateStream?.('program/live', [{}])?.subscribe((frame) => heard.push(frame));
    runtime['liveFeeds'].publish(null, { event: 'SAVED', payload: { id: 'held-by-the-host' }, source: {} });
    return heard;
  };

  it('an_anonymous_stream_sends_the_frame_the_kernel_finished_and_nothing_of_the_host_item', async () => {
    expect(await anonymousStream('{"event":"SAVED","payload":{}}')).toEqual([{ event: 'SAVED', payload: {} }]);
  });

  it('an_item_with_no_frame_for_the_client_sends_nothing', async () => {
    expect(await anonymousStream(undefined)).toEqual([]);
  });

  it('drain_live_hands_on_every_item_the_kernel_gave_in_order', async () => {
    const frames: JsonObject[] = [{ id: '2', event: 'SAVED' }, {}, { id: '1', event: 'SAVED' }, { id: '1', event: 'SAVED' }];
    const { heard, reads } = await drainedOnOpen(frames);
    expect(heard).toEqual(frames);
    expect(reads).toBe(frames.length + 1);
  });

  it('control_an_empty_drain_hands_on_nothing', async () => {
    const { heard, reads } = await drainedOnOpen([]);
    expect(heard).toEqual([]);
    expect(reads).toBe(1);
  });

  it('a_malformed_live_frame_fails_its_stream_instead_of_being_dropped', async () => {
    const runtime = await open(notes(), { persistence: await nativeMemory() });
    await mount(runtime, 'Main', 'tab-1');
    vi.spyOn(runtime['requireKernelEngine']()['handle'], 'liveStreamNext').mockReturnValueOnce('7');
    const heard: unknown[] = [];
    const failures: string[] = [];
    runtime['kernelPorts']().substrateStream?.('program/live', [{ clientId: 'tab-1' }])?.subscribe(
      (frame) => heard.push(frame),
      () => undefined,
      (error) => { failures.push(error.message); },
    );
    expect(heard).toEqual([]);
    expect(failures).toEqual(['kernel wire: liveStreamNext answered 7']);
  });

  describe('every answered leg moves the live order on, as the Rust shell does', () => {
    const painted = (): OrbitalSchema => ({
      name: 'painted',
      typeContractVersion: 1,
      version: '1.0.0',
      orbitals: [{
        name: 'Main',
        pages: [],
        entity: { name: 'View', persistence: 'runtime', fields: [{ name: 'id', type: 'string', primaryKey: true }] },
        traits: [{
          name: 'Screen',
          linkedEntity: 'View',
          stateMachine: {
            states: [{ name: 'idle', isInitial: true }],
            events: [{ key: 'PAINT', name: 'PAINT' }],
            transitions: [{ from: 'idle', to: 'idle', event: 'PAINT', effects: [['render-ui', 'main', { type: 'typography', content: 'hello' }]] }],
          },
        }],
      }],
    });
    const paint = { event: 'PAINT', targetTrait: 'Screen', clientId: 'tab-1' };
    const watched = async () => {
      const runtime = await open(painted(), { persistence: await nativeMemory() });
      await mount(runtime, 'Main', 'tab-1');
      return { runtime, answered: vi.spyOn(runtime['requireKernelEngine'](), 'liveDirectAnswered') };
    };

    it('a leg answered through processOrbitalEvent releases by its frames', async () => {
      const { runtime, answered } = await watched();
      const response = await runtime.processOrbitalEvent('Main', paint);
      expect(response.frames).toBeDefined();
      expect(answered.mock.calls).toEqual([[response.frames]]);
    });

    it('control: a leg answered through dispatchEventRequest releases once', async () => {
      const { runtime, answered } = await watched();
      await runtime.dispatchEventRequest('Main', paint, false);
      expect(answered).toHaveBeenCalledTimes(1);
    });
  });

  describe('program/live asks this host serves no stream for', () => {
    const asked = async (options: JsonObject) => {
      const runtime = await open(heardNotes(), { persistence: await nativeMemory() });
      const heard: unknown[] = [];
      const failures: string[] = [];
      runtime['kernelPorts']().substrateStream?.('program/live', [options])?.subscribe((frame) => heard.push(frame), () => undefined, (error) => { failures.push(error.message); });
      await mount(runtime, 'Main', 'tab-2');
      await mountWatcher(runtime, 'tab-1');
      await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft', clientId: 'tab-2' });
      return { heard, failures };
    };

    it('a guest ask fails by name and hears nothing of this host', async () => {
      expect(await asked({ guest: 'g1', clientId: 'tab-1' })).toEqual({ heard: [], failures: ['program/live: this host serves no guest stream'] });
    });

    it('a trace ask fails by name and hears nothing of this host', async () => {
      expect(await asked({ kind: 'trace' })).toEqual({ heard: [], failures: ['program/live: this host serves no trace stream'] });
    });

    it('control: an ask naming neither hears this host', async () => {
      const { heard, failures } = await asked({ clientId: 'tab-1' });
      expect(failures).toEqual([]);
      expect(heard).toHaveLength(1);
    });
  });

  // G-ORBITAL-SHELL-RUST-052: the kernel orders a session's pushes by frame version; a direct answer to the tab moves the order on, so a push after it is not held.
  it('a push after a direct answer is not held, and a push ahead of an unpublished version is released when that version is', async () => {
    const persistence = await nativeMemory();
    const runtime = await open(notes(), { persistence });
    await mount(runtime, 'Main', 'tab-1');
    const heard: Array<{ from: number; to: number }> = [];
    const stream = runtime['kernelPorts']().substrateStream?.('program/live', [{ clientId: 'tab-1' }]);
    const failures: string[] = [];
    stream?.subscribe((frame) => {
      const delta = (JSON.parse((frame as { text: string }).text) as { response?: { frames?: FrameDelta } }).response?.frames;
      if (delta !== undefined) heard.push({ from: delta.from, to: delta.to });
    }, () => undefined, (error) => { failures.push(error.message); });
    const direct = (from: number, to: number): void => runtime['noteDirectAnswer']({ success: true, emittedEvents: [], frames: delta(from, to) });
    const epoch = { boot: 1, life: 1 };
    const delta = (from: number, to: number): FrameDelta => ({ session: 'tab-1', epoch, from, to, ops: [] });
    const push = (from: number, to: number) => ({
      event: 'DONE',
      // The kernel refuses an item whose emitter it cannot resolve: no viewer's read could be judged.
      source: { orbital: 'Main', trait: 'Draft' },
      originClientId: 'tab-1',
      target: 'origin' as const,
      dispatch: { orbitalName: 'Main', request: { event: 'DONE' }, response: { success: true, frames: delta(from, to) } },
    });
    direct(0, 1);
    runtime['publishLiveItem'](push(2, 3));
    expect(heard, 'the push whose earlier version is not out yet waits').toEqual([]);
    runtime['publishLiveItem'](push(1, 2));
    expect(heard).toEqual([{ from: 1, to: 2 }, { from: 2, to: 3 }]);
    direct(3, 4);
    runtime['publishLiveItem'](push(4, 5));
    expect(heard.at(-1), 'a push after a direct answer is not held').toEqual({ from: 4, to: 5 });
    expect(failures).toEqual([]);
  });

  it('boots exactly the kernel\'s server mounts: a boot-endpoint trait is mounted and a route trait is not', async () => {
    const runtime = await open(endpoints(), { persistence: await nativeMemory() });
    expect(runtime.getState('Main', 'BootT')).toMatchObject({ currentState: 'ready' });
    expect(runtime.getState('Main', 'ViewT')).toMatchObject({ currentState: 'idle' });
  });

  // Twin of orbital-shell-rust `run::tests::a_boot_mount_and_a_background_tick_share_the_runtime_entity_s_frame` (G-CROSS-538/539).
  it('a boot trait\'s [background] tick runs on this host\'s clock and reads the frame its INIT wrote', async () => {
    const schema: OrbitalSchema = {
      name: 'ticking',
      typeContractVersion: 1,
      version: '1.0.0',
      orbitals: [{
        name: 'Main',
        pages: [{ name: 'Bg', path: '', protocol: 'boot', traits: [{ ref: 'Starter' }] }],
        entity: { name: 'Flow', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }, { name: 'due', type: 'boolean', nullable: true }] },
        traits: [{
          name: 'Starter',
          linkedEntity: 'Flow',
          stateMachine: {
            states: [{ name: 'idle', isInitial: true }, { name: 'waiting' }, { name: 'started' }],
            events: [{ key: 'INIT', name: 'INIT' }, { key: 'DUE', name: 'DUE' }],
            transitions: [
              { from: 'idle', to: 'waiting', event: 'INIT', effects: [['set', '@entity.due', true]] },
              { from: 'waiting', to: 'started', event: 'DUE', effects: [['set', '@entity.due', null]] },
            ],
          },
          ticks: [{ name: 'beat', interval: 10, runsInBackground: true, appliesTo: ['waiting'], guard: ['=', '@entity.due', true], effects: [['emit', 'DUE', {}]] }],
          emits: [{ event: 'DUE' }],
        }],
      }],
    };
    const runtime = await open(schema, { persistence: await nativeMemory() });
    try {
      expect(runtime.getState('Main', 'Starter')).toMatchObject({ currentState: 'waiting' });
      await expect.poll(() => runtime.getState('Main', 'Starter'), { timeout: 3000, interval: 20 }).toMatchObject({ currentState: 'started' });
    } finally {
      runtime.unregisterAll();
    }
  });

  it('control: the JS engine, unselected, gives the same states and leaves the kernel unopened', async () => {
    const persistence = await nativeMemory();
    const runtime = new OrbitalServerRuntime({ kernel, persistence });
    await runtime.register(notes());
    const response = await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft' });
    expect(response.states).toEqual({ Draft: 'saved' });
  });

  it('a refused write takes the declared failure path', async () => {
    const memory = await nativeMemory();
    const refusing: PersistenceAdapter = {
      create: () => Promise.reject(new Error('disk full')),
      update: (t, id, d) => memory.update(t, id, d),
      delete: (t, id) => memory.delete(t, id),
      getById: (t, id) => memory.getById(t, id),
      list: (t) => memory.list(t),
    };
    const runtime = await open(notes(), { persistence: refusing });
    const response = await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft' });
    expect(response.states).toEqual({ Draft: 'failed' });
    expect(await memory.list('Note')).toEqual([]);
  });

  it('answers call-service through the injected provider, never as a viewer the request names', async () => {
    const seen: Array<{ service: string; action: string; params: object | undefined; principal: string | undefined; role: string | undefined }> = [];
    const runtime = await open(service(), {
      effectHandlers: {
        callService: async (s, a, params, context) => {
          seen.push({ service: s, action: a, params, principal: context?.principal, role: context?.role });
          return { embeddings: [1] };
        },
      },
    });
    const response = await runtime.processOrbitalEvent('Main', { event: 'GO', targetTrait: 'Runner', user: { id: 'u1', role: 'admin' } });
    expect(response.states).toEqual({ Runner: 'done' });
    expect(seen.map((s) => [s.service, s.action, s.params])).toEqual([['test-svc', 'run', { event: 'a' }]]);
    expect(seen.map((s) => s.principal)).not.toContain('u1');
    expect(seen.map((s) => s.role)).not.toContain('admin');
  });

  it('control: a provider that throws routes to the declared failure event', async () => {
    const runtime = await open(service(), { effectHandlers: { callService: () => Promise.reject(new Error('rate limited')) } });
    const response = await runtime.processOrbitalEvent('Main', { event: 'GO', targetTrait: 'Runner' });
    expect(response.states).toEqual({ Runner: 'failed' });
  });

  it('an unknown locale is refused by the kernel', async () => {
    const schema: OrbitalSchema = { ...notes(), locales: ['en', 'ar'] };
    const runtime = await open(schema);
    const response = await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft', locale: 'fr' });
    expect(response.success).toBe(false);
    expect(response.error).toMatch(/locale "fr"/);
  });

  // Twins of orbital-core `exec_tick::server_tick` (the mount ledger, one delivery rule for a tick's emit), `exec_dist::server_leg_seed`
  // (stateful admission) and `exec_render::server_messages` (the typed locale refusal): G-ORBITAL-SHELL-TYPESCRIPT-114.
  describe('the kernel owns the mount ledger, delivery and request admission', () => {
    const pulsing = (browserRun = false): OrbitalSchema => ({
      name: 'pulsing',
      typeContractVersion: 1,
      version: '1.0.0',
      locales: ['en', 'ar'],
      orbitals: [{
        name: 'Board',
        pages: browserRun ? [{ name: 'Home', path: '/', traits: [{ ref: 'Scoped' }] }] : [],
        entity: { name: 'Cell', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [{
          name: 'Scoped',
          linkedEntity: 'Cell',
          ...(browserRun ? { dispatch: 'client' } : {}),
          stateMachine: {
            states: [{ name: 'idle', isInitial: true }],
            events: [{ key: 'INIT', name: 'INIT' }, { key: 'GO', name: 'GO' }],
            transitions: [{ from: 'idle', to: 'idle', event: 'INIT' }, { from: 'idle', to: 'idle', event: 'GO' }],
          },
          ticks: [{ name: 'beat', interval: 10, effects: [['emit', 'PULSE', {}]] }],
          emits: [{ event: 'PULSE' }, { event: 'GO' }],
        }],
      }],
    });
    const tick = { event: '$TICK_beat', runTick: { trait: 'Scoped', tick: 'beat' }, targetTrait: 'Scoped' };
    const pulses = (response: { emittedEvents: readonly { event: string }[] }): string[] => response.emittedEvents.map((e) => e.event);

    it('a mount request enters the client\'s ledger and $UNMOUNT leaves it: the trait\'s tick fires only between', async () => {
      const runtime = await open(pulsing());
      expect(pulses(await runtime.processOrbitalEvent('Board', tick))).toEqual([]);
      await runtime.processOrbitalEvent('Board', { event: 'INIT', clientId: 'tab-1', mount: [{ trait: 'Scoped', event: 'INIT' }] });
      expect(pulses(await runtime.processOrbitalEvent('Board', tick))).toEqual(['PULSE']);
      const left = await runtime.processOrbitalEvent('Board', { event: '$UNMOUNT', clientId: 'tab-1', unmount: ['Scoped'] });
      expect(left).toMatchObject({ success: true, transitioned: false });
      expect(pulses(await runtime.processOrbitalEvent('Board', tick))).toEqual([]);
    });

    it('a served runtime states split: a route-placed [client] trait\'s tick is the browser\'s to fire (EXEC-TICK-3)', async () => {
      const runtime = await open(pulsing(true));
      await runtime.processOrbitalEvent('Board', { event: 'INIT', clientId: 'tab-1', mount: [{ trait: 'Scoped', event: 'INIT' }] });
      expect(pulses(await runtime.processOrbitalEvent('Board', tick))).toEqual([]);
    });

    it('control: a mount naming no client is no client\'s, and a second client keeps the trait mounted', async () => {
      const runtime = await open(pulsing());
      await runtime.processOrbitalEvent('Board', { event: 'INIT', mount: [{ trait: 'Scoped', event: 'INIT' }] });
      expect(pulses(await runtime.processOrbitalEvent('Board', tick))).toEqual([]);
      await runtime.processOrbitalEvent('Board', { event: 'INIT', clientId: 'tab-1', mount: [{ trait: 'Scoped', event: 'INIT' }] });
      await runtime.processOrbitalEvent('Board', { event: 'INIT', clientId: 'tab-2', mount: [{ trait: 'Scoped', event: 'INIT' }] });
      await runtime.processOrbitalEvent('Board', { event: '$UNMOUNT', clientId: 'tab-1', unmount: ['Scoped'] });
      expect(pulses(await runtime.processOrbitalEvent('Board', tick))).toEqual(['PULSE']);
    });

    it('a host refuses nothing itself: carried circuit state outside a delegated leg is the kernel\'s typed refusal', async () => {
      const runtime = await open(pulsing());
      const carried = { event: 'GO', traits: [{ trait: 'Scoped', from: 'idle' }] };
      const refused = await runtime.processOrbitalEvent('Board', carried);
      expect(refused.success).toBe(false);
      expect(refused.rejections?.[0]?.code).toBe('client-circuit-state-refused');
      const delegated = await runtime.processOrbitalEvent('Board', { ...carried, targetTrait: 'Scoped' });
      expect(delegated.success).toBe(true);
    });

    it('an undeclared locale answers the kernel\'s typed refusal, which the events route maps to LOCALE_NOT_DECLARED', async () => {
      const runtime = await open(pulsing());
      const refused = await runtime.dispatchEventRequest('Board', { event: 'GO', targetTrait: 'Scoped', locale: 'fr' }, false);
      expect(refused).toMatchObject({ ok: false, code: 'LOCALE_NOT_DECLARED', status: 400 });
      const admitted = await runtime.dispatchEventRequest('Board', { event: 'GO', targetTrait: 'Scoped', locale: 'ar' }, false);
      expect(admitted).toMatchObject({ ok: true });
    });

    const watched = (): OrbitalSchema => ({
      name: 'watched',
      typeContractVersion: 1,
      version: '1.0.0',
      orbitals: [{
        name: 'Board',
        pages: [],
        entity: { name: 'Cell', persistence: 'persistent', collection: 'cells', read_policy: true, create_policy: true, fields: [{ name: 'id', type: 'string', primaryKey: true }] },
        traits: [
          {
            name: 'Scoped',
            linkedEntity: 'Cell',
            stateMachine: {
              states: [{ name: 'idle', isInitial: true }],
              events: [{ key: 'GO', name: 'GO' }, { key: 'SAVE', name: 'SAVE' }],
              transitions: [
                { from: 'idle', to: 'idle', event: 'GO' },
                { from: 'idle', to: 'idle', event: 'SAVE', effects: [['persist', 'create', 'Cell', {}, emit]] },
              ],
            },
            emits: [{ event: 'GO' }, { event: 'SAVED' }, { event: 'SAVE_FAILED' }],
          },
          {
            name: 'Watcher',
            linkedEntity: 'Cell',
            dispatch: 'client',
            listens: [
              { event: 'GO', triggers: 'SEEN', source: { kind: 'trait', trait: 'Scoped' } },
              { event: 'SAVED', triggers: 'SEEN', source: { kind: 'trait', trait: 'Scoped' } },
            ],
            stateMachine: {
              states: [{ name: 'idle', isInitial: true }],
              events: [{ key: 'INIT', name: 'INIT' }, { key: 'SEEN', name: 'SEEN' }],
              transitions: [{ from: 'idle', to: 'idle', event: 'INIT' }, { from: 'idle', to: 'idle', event: 'SEEN' }],
            },
          },
        ],
      }],
    } as OrbitalSchema);
    const watching = async () => {
      const runtime = await open(watched());
      await mount(runtime, 'Board', 'tab-1');
      await runtime.processOrbitalEvent('Board', { event: 'INIT', clientId: 'tab-2', mount: [{ trait: 'Watcher', event: 'INIT' }] });
      return { runtime, peer: listen(runtime, 'tab-2') };
    };
    const stamped = (event: 'GO' | 'SAVE') => ({ event, targetTrait: 'Scoped', clientId: 'tab-1', sourceTrait: 'Scoped', tick: 'beat', payload: {} });

    it('c50_a_tick_stamped_post_reaches_no_peer_unless_an_emit_does', async () => {
      const { runtime, peer } = await watching();
      await runtime.processOrbitalEvent('Board', stamped('GO'));
      await new Promise((resolve) => setTimeout(resolve, 120));
      expect(peer).toEqual([]);
    });

    it('control_c50_a_tick_stamped_posts_listened_emit_reaches_the_peer', async () => {
      const { runtime, peer } = await watching();
      await runtime.processOrbitalEvent('Board', stamped('SAVE'));
      await vi.waitFor(() => expect(peer).toEqual(expect.arrayContaining([expect.objectContaining({ event: 'SAVED' })])));
    });
  });

  it('resetCircuitState returns the kernel to boot (every trait back at its initial state, EXEC-SEED-6)', async () => {
    const runtime = await open(bootNotes());
    await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft' });
    expect(runtime.getState('Main', 'Draft')).toMatchObject({ currentState: 'saved' });
    runtime.resetCircuitState();
    expect(runtime.getState('Main', 'Draft')).toMatchObject({ currentState: 'editing' });
    // The circuit restarts from `editing`; the rows are not the circuit's, so re-creating d1 is a duplicate (EXEC-STEP-8).
    const again = await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft' });
    expect(again.states).toEqual({ Draft: 'failed' });
  });

  it('feeds the event bus and onPush from the dispatch response, emits before client effects', async () => {
    const schema = notes();
    schema.orbitals[0].traits[0] = {
      name: 'Draft',
      linkedEntity: 'Note',
      stateMachine: {
        states: [{ name: 'editing', isInitial: true }, { name: 'sent' }],
        events: [{ key: 'SEND', name: 'SEND' }],
        transitions: [{ from: 'editing', to: 'sent', event: 'SEND', effects: [['emit', 'PING', { n: 1 }], ['render-ui', 'main', { type: 'typography', content: 'sent' }]] }],
      },
    };
    const runtime = await open(schema);
    const heard: string[] = [];
    runtime.getEventBus().onAny((e) => heard.push(e.type));
    const pushed: string[] = [];
    const response = await runtime.processOrbitalEvent('Main', { event: 'SEND', targetTrait: 'Draft' }, (item) => pushed.push(item.type));
    expect(response.emittedEvents.map((e) => e.event)).toEqual(['PING']);
    expect(heard).toEqual(['PING']);
    expect(pushed).toEqual(['event', 'effect']);
  });

  it('control: the success emit of a persist is published, and nothing else', async () => {
    const runtime = await open(notes());
    const heard: string[] = [];
    runtime.getEventBus().onAny((e) => heard.push(e.type));
    const pushed: string[] = [];
    await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft' }, (item) => pushed.push(item.type));
    expect(heard).toEqual(['SAVED']);
    expect(pushed).toEqual(['event']);
  });

  it('runs a composed trait carried as a ref wrapper by inlining its resolved trait', async () => {
    const schema = notes();
    const [draft] = schema.orbitals[0].traits;
    if (typeof draft === 'string' || !('stateMachine' in draft)) throw new Error('fixture trait is not inline');
    schema.orbitals[0].traits[0] = { ref: 'Atom.traits.Draft', _resolved: draft };
    const runtime = await open(schema);
    const response = await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft' });
    expect(response.states).toEqual({ Draft: 'saved' });
  });

  it('registers an orb-resolved program that keeps its uses declarations without running orb again', async () => {
    const schema = notes();
    schema.orbitals[0].uses = [{ as: 'Gone', from: 'std/behaviors/std-not-installed' }];
    const runtime = await open(schema);
    const response = await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft' });
    expect(response.states).toEqual({ Draft: 'saved' });
  });

  it('refuses a program whose traits are still references (the kernel takes an orb-resolved program)', async () => {
    const schema = notes();
    schema.orbitals[0].traits.push({ ref: 'Elsewhere.traits.Other' });
    const runtime = new OrbitalServerRuntime({ kernel });
    await expect(runtime.register(schema)).rejects.toThrow(/orb-resolved program.*"Elsewhere.traits.Other"/);
  });

  it('loads the installed @almadar/kernel itself when the host passes no module', async () => {
    const runtime = new OrbitalServerRuntime({});
    await runtime.register(notes());
    const response = await runtime.processOrbitalEvent('Main', { event: 'SAVE', targetTrait: 'Draft' });
    expect(response.success).toBe(true);
    expect(response.states).toEqual({ Draft: 'saved' });
  });

  describe('host answers', () => {
    let defaultStore: NativeMemoryPersistenceAdapter;
    beforeEach(async () => {
      defaultStore = await nativeMemory();
    });
    const ports = (over: Partial<KernelHostPorts> = {}): KernelHostPorts => ({
      persistence: defaultStore,
      inFlightCalls: new InFlightCalls(),
      callService: async () => null,
      programEffect: () => undefined,
      servicePorts: (caller, _user, message) => ({ caller, message, inputs: () => [], readableEntities: () => [], dispatchInput: async () => { throw new Error('no input channel'); }, read: async () => [] }),
      deliverLive: () => undefined,
      deferCallOutcome: () => undefined,
      clockMoved: vi.fn(),
      completionRequest: (completion) => decodeCompletionRequest(new kernel.Server(JSON.stringify(notes()), 'whole').completionRequest(JSON.stringify(completion))),
      ...over,
    });
    const scope = (over: Partial<KernelAnswerScope> = {}): KernelAnswerScope => ({ orbital: 'Main', ...over });

    it('a write upserts and merges into the existing row', async () => {
      const persistence = await nativeMemory();
      const p = ports({ persistence });
      const first = await answerRequest(p, { kind: 'writeRow', entityType: 'N', collection: 'N', id: 'a', data: { title: 'x', n: 1 } }, scope());
      expect(first).toEqual({ kind: 'row', result: { ok: { title: 'x', n: 1, id: 'a' } } });
      const second = await answerRequest(p, { kind: 'writeRow', entityType: 'N', collection: 'N', id: 'a', data: { n: 2 } }, scope());
      expect(second).toEqual({ kind: 'row', result: { ok: { title: 'x', n: 2, id: 'a' } } });
      const stored: EntityRow | null = await persistence.getById('N', 'a');
      expect(stored).toEqual({ title: 'x', n: 2, id: 'a' });
    });

    it('reading a missing row answers null, which the kernel reads as absent', async () => {
      const answer = await answerRequest(ports(), { kind: 'readRow', entityType: 'N', collection: 'N', id: 'zz' }, scope());
      expect(answer).toEqual({ kind: 'row', result: { ok: null } });
    });

    it('control: a store failure on a read is an error answer, not a throw', async () => {
      const failing = ports();
      failing.persistence.getById = async () => {
        throw new Error('backend down');
      };
      const answer = await answerRequest(failing, { kind: 'readRow', entityType: 'N', collection: 'N', id: 'a' }, scope());
      expect(answer).toEqual({ kind: 'row', result: { error: 'backend down' } });
    });

    it('a keyed call is cancelled by cancelCall', async () => {
      const inFlightCalls = new InFlightCalls();
      const p = ports({ inFlightCalls, callService: () => new Promise(() => undefined) });
      const pending = answerRequest(p, { kind: 'callService', service: 's', method: 'm', args: null, key: 'k' }, scope());
      await Promise.resolve();
      expect(inFlightCalls.inFlight('k')).toBe(true);
      expect(await answerRequest(p, { kind: 'cancelCall', key: 'k' }, scope())).toEqual({ kind: 'cancelled', result: { ok: null } });
      expect(await pending).toEqual({ kind: 'serviceCancelled' });
    });

    it('a failing provider is an error answer, not a throw', async () => {
      const p = ports({ callService: async () => { throw new Error('model down'); } });
      expect(await answerRequest(p, { kind: 'callService', service: 's', method: 'm', args: {} }, scope())).toEqual({ kind: 'service', result: { error: 'model down' } });
    });

    it('a call lends the running app as the caller, and a live message reaches the route the site declares', async () => {
      const delivered: Array<{ site: { orbital: string; trait: string; event: string }; payload: EventPayload; origin: string | undefined }> = [];
      const seen: Array<ServiceHostPorts | undefined> = [];
      const p = ports({
        callService: async (_s, _a, _p, context) => { seen.push(context?.host); context?.host?.message({ text: 'reading' }); return { done: true }; },
        deliverLive: (site, payload, origin) => { delivered.push({ site, payload, origin }); },
      });
      const site = { orbital: 'Main', trait: 'Assistant', followOn: false, emit: { onMessage: 'STEP' } };
      const answer = await answerRequest(p, { kind: 'callService', service: 's', method: 'm', args: {}, site }, scope({ originClientId: 'tab-1' }));
      expect(answer).toEqual({ kind: 'service', result: { ok: { done: true } } });
      expect(seen[0]?.caller).toEqual({ orbital: 'Main', trait: 'Assistant' });
      expect(delivered).toEqual([{ site: { orbital: 'Main', trait: 'Assistant', event: 'STEP' }, payload: { text: 'reading' }, origin: 'tab-1' }]);
    });

    it('control: a call site without onMessage drops the provider\'s live messages', async () => {
      const delivered: unknown[] = [];
      const p = ports({
        callService: async (_s, _a, _p, context) => { context?.host?.message({ text: 'reading' }); return null; },
        deliverLive: (...args) => { delivered.push(args); },
      });
      const site = { orbital: 'Main', trait: 'Assistant', followOn: false, emit: {} };
      await answerRequest(p, { kind: 'callService', service: 's', method: 'm', args: {}, site }, scope());
      expect(delivered).toEqual([]);
    });

    it('a follow-on call is deferred when the host can deliver its outcome, and the outcome arrives as its success dispatch', async () => {
      const outcomes: DeferredCallOutcome[] = [];
      const p = ports({ callService: async () => ({ answer: 42 }), deferCallOutcome: () => (call) => { outcomes.push(call); } });
      const site = { orbital: 'Main', trait: 'Helper', followOn: true, emit: { success: 'ANSWERED', failure: 'FAILED' } };
      const answer = await answerRequest(p, { kind: 'callService', service: 's', method: 'm', args: {}, site }, scope({ originClientId: 'tab-1', entityId: 'e1' }));
      expect(answer).toEqual({ kind: 'serviceDeferred' });
      await new Promise((r) => setTimeout(r, 5));
      expect(outcomes).toEqual([{ orbital: 'Main', request: { event: 'ANSWERED', payload: { value: { answer: 42 } }, targetTrait: 'Helper', heldPayload: expect.any(Number) } }]);
    });

    it('control: a follow-on call with no sink to deliver to holds the request', async () => {
      const p = ports({ callService: async () => ({ answer: 42 }) });
      const site = { orbital: 'Main', trait: 'Helper', followOn: true, emit: { success: 'ANSWERED' } };
      expect(await answerRequest(p, { kind: 'callService', service: 's', method: 'm', args: {}, site }, scope())).toEqual({ kind: 'service', result: { ok: { answer: 42 } } });
    });

    it('a deferred call that fails arrives as its failure event, and a cancelled keyed one as its cancelled event', async () => {
      const outcomes: DeferredCallOutcome[] = [];
      const inFlightCalls = new InFlightCalls();
      const failing = ports({ callService: async () => { throw new Error('model down'); }, deferCallOutcome: () => (call) => { outcomes.push(call); } });
      const site = { orbital: 'Main', trait: 'Helper', followOn: true, emit: { success: 'ANSWERED', failure: 'FAILED', cancelled: 'STOPPED' } };
      await answerRequest(failing, { kind: 'callService', service: 's', method: 'm', args: {}, site }, scope());
      const keyed = ports({ inFlightCalls, callService: () => new Promise(() => undefined), deferCallOutcome: () => (call) => { outcomes.push(call); } });
      await answerRequest(keyed, { kind: 'callService', service: 's', method: 'm', args: {}, key: 'job', site }, scope());
      inFlightCalls.cancel('job');
      await new Promise((r) => setTimeout(r, 5));
      expect(outcomes.map((o) => [o.request.event, o.request.payload])).toEqual([['FAILED', { error: 'model down' }], ['STOPPED', { key: 'job' }]]);
    });

    it('a substrate operator is refused without a program host, and carries issues when it fails', async () => {
      const none = await answerRequest(ports(), { kind: 'substrate', op: 'program/eval', args: [] }, scope());
      expect(none).toEqual({ kind: 'unprovided' });
      const p = ports({
        programEffect: () => async (op, args, context) => ({ ok: false, error: `${op} refused`, errors: [{ code: 'ORB_X', message: 'bad', path: 'a.b' }], ...(context ? {} : {}), ...(args.length > 0 ? {} : {}) }),
      });
      const failed = await answerRequest(p, { kind: 'substrate', op: 'program/eval', args: [] }, scope());
      expect(failed).toEqual({
        kind: 'substrate',
        result: { error: { message: 'program/eval refused', errors: [{ code: 'ORB_X', message: 'bad', path: 'a.b' }] } },
      });
    });
  });
});
