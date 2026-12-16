// G-ORBITAL-SHELL-TYPESCRIPT-169: a route change builds a new client and store over the same kernel while an answer is in flight.
import { describe, expect, it } from 'vitest';
import type { TraitDefinition } from '@almadar/core';
import { createMemoryCircuitStore } from '../src/index.js';
import { createKernelClient } from '../src/lib/kernel-client';
import { NO_CIRCUIT, type CircuitSurface } from '../src/lib/circuit-surface';
import type { KernelInstance } from '../src/lib/kernel-wire';

const trait: TraitDefinition = {
  name: 'Catalog',
  states: [{ name: 'idle', isInitial: true }, { name: 'open' }],
  transitions: [{ from: 'idle', to: 'open', event: 'OPEN' }],
};

function heldKernel() {
  let late = false;
  let release = false;
  const kernel: KernelInstance = {
    keepScenes: () => undefined,
    post: (message) => {
      if (message.includes('"dispatch"')) late = true;
      return 1;
    },
    run: () => undefined,
    take: () => {
      if (!late || !release) return '[]';
      late = false;
      return JSON.stringify([{ kind: 'done', input: 1, responses: [{ success: true, transitioned: true, states: { Catalog: 'open' }, emittedEvents: [] }], rejections: [] }]);
    },
    answerFramed: () => 1,
    installGpu: () => undefined,
    registerLazy: () => undefined,
    heldReleased: () => '[]',
    blobsReleased: () => '[]',
    framesSince: () => JSON.stringify({ session: '$program', from: 0, to: 1, ops: [['clear'], ['put', 'Catalog', { n: 2 }]] }),
    sessionTheme: () => undefined,
    sessionLocale: () => undefined,
    sessionIdentity: () => undefined,
    dispatchMode: () => '"hybridClientOnly"',
    traitConfig: () => '{}',
    getState: () => 'open',
    setViewerLocale: () => undefined,
    setRecordEntityAfter: () => undefined,
    setHopEffects: () => undefined,
    setTraceOn: () => undefined,
    takeTrace: () => '[]',
    setTraceCost: () => undefined,
    setTraceSteps: () => undefined,
    takeTraceViews: () => '[]',
    setFrameEffectResults: () => undefined,
    bootMounts: () => '[]',
    routeMounts: () => '[]',
    pageCircuit: () => '{}',
    contractQuery: () => '{}',
    seed: () => undefined,
    free: () => undefined,
  };
  return { kernel, release: () => { release = true; } };
}

describe('two clients over one kernel with an answer in flight across the swap', () => {
  it('paints the newest store without throwing, and leaves the retired store untouched', async () => {
    const { kernel, release } = heldKernel();
    const options = (store: ReturnType<typeof createMemoryCircuitStore>) => ({
      instance: Promise.resolve(kernel),
      store,
      traitIndex: NO_CIRCUIT,
      registered: Promise.resolve({ kind: 'unreachable' as const, message: 'none' }),
      clientId: 'test',
    });
    const oldStore = createMemoryCircuitStore([trait]);
    const newStore = createMemoryCircuitStore([trait]);
    const oldClient = createKernelClient(options(oldStore));
    const inFlight = oldClient.dispatch({ event: 'OPEN', targetTrait: 'Catalog' }, { onLocal: () => undefined, onServer: () => undefined });
    await Promise.resolve();
    const newClient = createKernelClient(options(newStore));
    const successor = newClient.dispatch({ event: 'OPEN', targetTrait: 'Catalog' }, { onLocal: () => undefined, onServer: () => undefined });
    release();
    await expect(Promise.all([inFlight, successor])).resolves.toBeDefined();
    expect(newStore.states.getState('Catalog')?.currentState).toBe('open');
    expect(oldStore.states.getState('Catalog')?.currentState).toBe('idle');
  });
});

const catalogCircuit: CircuitSurface = {
  byName: new Map([['Catalog', {
    name: 'Catalog', orbital: 'Shop', shared: false, browser: false, frameKey: 'Catalog', paintsGuestViews: false,
    ticks: [], emits: [], states: ['idle', 'open'], initial: 'idle', events: ['OPEN'], listens: [],
    transitions: [{ from: 'idle', to: 'open', event: 'OPEN' }],
  }]]),
};

describe('a successor client over the same kernel', () => {
  it("seeds its store with the kernel's state and rows before any response", async () => {
    const { kernel } = heldKernel();
    const options = (store: ReturnType<typeof createMemoryCircuitStore>) => ({
      instance: Promise.resolve(kernel),
      store,
      traitIndex: catalogCircuit,
      registered: Promise.resolve({ kind: 'unreachable' as const, message: 'none' }),
      clientId: 'test',
    });
    await createKernelClient(options(createMemoryCircuitStore([trait]))).routeMounts('/');
    const next = createMemoryCircuitStore([trait]);
    await createKernelClient(options(next)).routeMounts('/');
    expect(next.states.getState('Catalog')?.currentState).toBe('open');
    expect(next.frames.get('Catalog')).toEqual({ n: 2 });
  });
});

describe('kernel client — the host\'s copies of an event the browser already delivered', () => {
  const scene = (phase: string) => ({ event: 'SCENE', payload: { phase }, source: { trait: 'Viewer' } });
  const echoed = async (alreadyDelivered: Array<[string, string]>) => {
    const wire: DispatchWire = { ...dispatchWire, alreadyDelivered };
    const kernel: KernelInstance = { ...fakeKernel([]), dispatch: () => JSON.stringify(wire) };
    const transport: EventTransport = {
      register: async () => ({ success: true, carriesCircuitState: false }),
      unregister: async () => undefined,
      send: async () => response({ emittedEvents: [scene('opening'), scene('loaded')] }),
    };
    const client = createKernelClient({ instance: Promise.resolve(kernel), store: createMemoryCircuitStore(), traitIndex, transport, topology: Promise.resolve({ carriesCircuitState: false }) });
    const outcome = await client.dispatch({ event: 'READ_BACK', targetTrait: 'Viewer' });
    return outcome.response.emittedEvents.filter((e) => e.event === 'SCENE').map((e) => (e.payload as { phase: string }).phase);
  };

  it('drops only the first copy, the echo, and hands on the later one from a step the browser never ran', async () => {
    expect(await echoed([['Viewer', 'SCENE']])).toEqual(['loaded']);
  });

  it('control: an event the browser did not deliver hands on every copy', async () => {
    expect(await echoed([])).toEqual(['opening', 'loaded']);
  });
});
