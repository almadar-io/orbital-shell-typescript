// @vitest-environment jsdom
// The kernel engine (`@almadar/kernel`, the Rust client-role kernel as WebAssembly), the one client engine: a
// `KernelEngineProvider` supplies its loader, and a circuit with none above it refuses to run.
import React from 'react';
import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { Effect, OrbitalSchema } from '@almadar/core';
import { registeredInProcess, replyOf, type EventTransport, type EventTransportRegisterResult, type LegReply } from '../../src';
import type { EventRequest, EventResponse } from '@almadar/core';
import { useCircuitKernel } from '../../src/hooks/circuit/useCircuitKernel';
import { usePortNavigation } from '../../src/hooks/usePortNavigation';
import { useTraitStateMachine } from '../../src/hooks/useTraitStateMachine';
import { mountsSettled, usePortedTraitStateMachine } from '../../src/test-support/ported-page';
import { useEventBus } from '../../src/core';
import { useEntityBindingSource } from '../../src/hooks/circuit/useEntityBindingSource';
import type { KernelClock } from '../../src/lib/kernel-frames';
import type { UISlotManager } from '../../src/hooks/useUISlots';
import { KernelEngineProvider, KernelLoaderMissingError, useKernelEngine } from '../../src/providers/KernelEngineContext';
import { resolveRenderBindingMarkers } from '../../src/lib/resolve-render-bindings';
import { kernelEvaluator } from '@almadar/core';
import type { KernelModule } from '../../src/lib/kernel-wire';

// The provider's own contract: the shared setup's test kernel is not used here.
vi.unmock('../../src/providers/KernelEngineContext');
import { KERNEL_AVAILABLE, KERNEL_ENGINE, warmKernel, TEST_TYPE_CONTRACT_VERSION, TEST_STAMP } from '../../src/test-support/kernel-engine';
import { circuitReady } from '../../src/test-support/circuit';

const describeKernel = KERNEL_AVAILABLE ? describe : describe.skip;

type Dispatch = 'client' | 'server';

const driverTrait = (name: string, bump: unknown[], dispatch: Dispatch | undefined): OrbitalSchema['orbitals'][number]['traits'][number] => ({
  name,
  ...(dispatch !== undefined ? { dispatch } : {}),
  linkedEntity: 'Board',
  stateMachine: {
    states: [{ name: 'idle', isInitial: true }, { name: 'busy' }],
    events: [],
    transitions: [
      { from: 'idle', to: 'idle', event: 'INIT', effects: [] },
      { from: 'idle', to: 'busy', event: 'BUMP', effects: bump as never },
    ],
  },
  ticks: [{ name: 'beat', interval: 1000, effects: [['set', '@entity.score', ['+', '@entity.score', 1]]] }],
});

/** The mode is only the trait's declared `dispatch`: a runtime entity is client-only here because its traits say `client`. */
const orbitals = (persistence: 'runtime' | 'persistent', bump: unknown[], traits: readonly string[] = ['Driver'], dispatch: Dispatch | undefined = persistence === 'runtime' ? 'client' : undefined): OrbitalSchema['orbitals'] => [{
  name: 'Main',
  pages: [{ name: 'Home', path: '/', traits: traits.map((name) => ({ ref: name })) }],
  entity: { name: 'Board', persistence, fields: [{ name: 'id', type: 'string' }, { name: 'score', type: 'number', default: 0 }] },
  traits: traits.map((name) => driverTrait(name, bump, dispatch)),
}];

class Server implements EventTransport {
  readonly sent: EventRequest[] = [];
  constructor(private readonly answer: EventResponse | Error) {}
  register(): Promise<EventTransportRegisterResult> { return Promise.resolve({ success: true, answer: registeredInProcess(false) }); }
  unregister(): Promise<void> { return Promise.resolve(); }
  send(_orbital: string, request: EventRequest): Promise<EventResponse> {
    this.sent.push(request);
    return this.answer instanceof Error ? Promise.reject(this.answer) : Promise.resolve(this.answer);
  }
  post(orbital: string, request: EventRequest): Promise<LegReply> { return replyOf(this.send(orbital, request)); }
}

const persistBump = [['set', '@entity.score', 5], ['persist', 'create', 'Board', { score: 5 }]];

describe('KernelEngineProvider', () => {
  it('supplies no kernel without a provider', () => {
    const { result } = renderHook(() => useKernelEngine());
    expect(result.current).toBeNull();
  });

  it('a circuit with no kernel loader above it refuses to run', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', []), engine: null }))).toThrow(KernelLoaderMissingError);
    quiet.mockRestore();
  });

  it('loads the module once for every circuit under it', async () => {
    const loader = vi.fn(() => KERNEL_ENGINE.loadModule());
    const wrapper = ({ children }: { children: React.ReactNode }) => <KernelEngineProvider loader={loader}>{children}</KernelEngineProvider>;
    const { result } = renderHook(() => useKernelEngine(), { wrapper });
    await waitFor(() => expect(result.current).not.toBeNull());
    await result.current?.loadModule();
    await result.current?.loadModule();
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('renders its children only once the kernel it loads is installed, since render reads the evaluator', async () => {
    let resolve: (module: KernelModule) => void = () => undefined;
    const loader = vi.fn(() => new Promise<KernelModule>((done) => { resolve = done; }));
    const render = vi.fn(() => kernelEvaluator());
    const wrapper = ({ children }: { children: React.ReactNode }) => <KernelEngineProvider loader={loader} opening="opening">{children}</KernelEngineProvider>;
    const { result } = renderHook(() => render(), { wrapper });
    expect(render).not.toHaveBeenCalled();
    expect(loader).toHaveBeenCalledTimes(1);
    const module = await KERNEL_ENGINE.loadModule();
    await act(async () => { resolve(module); });
    await waitFor(() => expect(result.current).toBe(kernelEvaluator()));
  });

  it('control: a loader that fails is thrown to the nearest error boundary, never rendered past', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failure = new Error('no kernel module');
    const loader = vi.fn(() => Promise.reject(failure));
    const caught = vi.fn();
    class Boundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError(): { failed: boolean } { return { failed: true }; }
      componentDidCatch(error: Error): void { caught(error); }
      render(): React.ReactNode { return this.state.failed ? null : this.props.children; }
    }
    const child = vi.fn(() => null);
    const wrapper = ({ children }: { children: React.ReactNode }) => <Boundary><KernelEngineProvider loader={loader}>{children}</KernelEngineProvider></Boundary>;
    renderHook(() => child(), { wrapper });
    await waitFor(() => expect(caught).toHaveBeenCalledWith(failure));
    expect(child).not.toHaveBeenCalled();
    quiet.mockRestore();
  });
});

describeKernel('an isolated kernel engine (a guest\'s own instance, G-ORBITAL-WASM-009)', () => {
  const provided = async () => {
    const loader = vi.fn(() => KERNEL_ENGINE.loadModule());
    const gpu = vi.fn((module: KernelModule) => new module.GpuHost());
    const wrapper = ({ children }: { children: React.ReactNode }) => <KernelEngineProvider loader={loader} gpu={gpu}>{children}</KernelEngineProvider>;
    const { result } = renderHook(() => useKernelEngine(), { wrapper });
    await waitFor(() => expect(result.current).not.toBeNull());
    const engine = result.current;
    if (engine === null) throw new Error('the provider supplies an engine');
    return { engine, loader, gpu };
  };

  it('loads a new instance of the module, its own memory, and loads the parent once', async () => {
    const { engine, loader } = await provided();
    const parent = await engine.loadModule();
    const isolated = engine.isolated();
    const own = await isolated.loadModule();
    expect(own).not.toBe(parent);
    expect(own.Kernel).not.toBe(parent.Kernel);
    expect(await isolated.loadModule()).toBe(own);
    expect(await engine.isolated().loadModule()).not.toBe(own);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('leaves the evaluator every render reads on the parent\'s instance', async () => {
    const { engine } = await provided();
    await engine.loadModule();
    const evaluator = kernelEvaluator();
    await engine.isolated().loadModule();
    expect(kernelEvaluator()).toBe(evaluator);
  });

  it('makes its GPU answerer from its own module, as its kernels install only their own', async () => {
    const { engine, gpu } = await provided();
    const isolated = engine.isolated();
    const own = await isolated.loadModule();
    isolated.gpu?.();
    expect(gpu).toHaveBeenCalledWith(own);
    await engine.loadModule();
    engine.gpu?.();
    expect(gpu).toHaveBeenLastCalledWith(await engine.loadModule());
  });

  it('runs a circuit on the isolated instance', async () => {
    const { engine } = await provided();
    const isolated = engine.isolated();
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', [['set', '@entity.score', 1]]), engine: isolated }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Driver' }); });
    expect(result.current.store.frames.get('Driver')?.score).toBe(1);
  });
});

describeKernel('useCircuitKernel on the kernel engine', () => {
  beforeAll(warmKernel);

  it('exposes the kernel client the circuit runs on', () => {
    const kernel = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', []), engine: KERNEL_ENGINE }));
    expect(kernel.result.current.engine).toBeDefined();
  });

  it('an equal orbital set passed as a new array keeps the same kernel client (G-UI-102)', async () => {
    const { result, rerender } = renderHook(
      ({ set }: { set: ReturnType<typeof orbitals> }) => useCircuitKernel({ stamp: TEST_STAMP, orbitals: set, engine: KERNEL_ENGINE }),
      { initialProps: { set: orbitals('runtime', []) } },
    );
    await circuitReady(result);
    const first = result.current.engine;
    rerender({ set: orbitals('runtime', []) });
    expect(result.current.engine).toBe(first);
  });

  it('control: a changed orbital set builds a new kernel client', async () => {
    const { result, rerender } = renderHook(
      ({ set }: { set: ReturnType<typeof orbitals> }) => useCircuitKernel({ stamp: TEST_STAMP, orbitals: set, engine: KERNEL_ENGINE }),
      { initialProps: { set: orbitals('runtime', []) } },
    );
    await circuitReady(result);
    const first = result.current.engine;
    rerender({ set: orbitals('runtime', [['set', '@entity.score', 5]]) });
    expect(result.current.engine).not.toBe(first);
  });

  it('mirrors the kernel run into the store the hooks read', async () => {
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', [['set', '@entity.score', 5]]), engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Driver' }); });
    expect(result.current.store.states.getState('Driver')?.currentState).toBe('busy');
    expect(result.current.store.frames.get('Driver')?.score).toBe(5);
    expect(result.current.engine?.traitState('Driver')).toBe('busy');
  });

  it('a program stamped only with `resolved` registers on the kernel', async () => {
    const stamp: OrbitalSchema['resolved'] = { orb: '18.0.5', typeContractVersion: 2 };
    const stamped = { resolved: stamp };
    const { result } = renderHook(() => useCircuitKernel({ stamp: stamped, orbitals: orbitals('runtime', [['set', '@entity.score', 5]]), engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Driver' }); });
    expect(result.current.store.states.getState('Driver')?.currentState).toBe('busy');
  });

  it('control: an unstamped program is refused with the kernel\'s own error', async () => {
    const { result } = renderHook(() => useCircuitKernel({ orbitals: orbitals('runtime', []), engine: KERNEL_ENGINE }));
    await waitFor(() => expect(result.current.circuit.status).toBe('failed'));
    expect(result.current.circuit.status === 'failed' ? result.current.circuit.error.message : '').toMatch(/carries no type-contract stamp/);
  });

  it('posts the kernel leg and paints the server render after the local arm', async () => {
    const server = new Server({
      success: true, transitioned: true, states: { Driver: 'busy' }, emittedEvents: [],
      clientEffectsByTrait: [{ traitName: 'Driver', effect: ['render-ui', 'main', { type: 'box', className: 'server' }] }],
    });
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('persistent', persistBump), transport: server, engine: KERNEL_ENGINE }));
    await circuitReady(result);
    const painted: string[] = [];
    const outcome = await result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Driver' }, { onLocal: () => painted.push('local') });
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]).toMatchObject({ event: 'BUMP', targetTrait: 'Driver' });
    expect(server.sent[0]?.traits).toBeUndefined();
    expect(painted).toEqual(['local']);
    expect(outcome.localPainted).toBe(true);
    expect(outcome.serverEffects?.clientEffectsByTrait?.map((e) => e.effect)).toEqual([['render-ui', 'main', { type: 'box', className: 'server' }]]);
    expect(result.current.store.states.getState('Driver')?.currentState).toBe('busy');
  });

  it('control: a client-only dispatch posts nothing', async () => {
    const server = new Server({ success: true, transitioned: true, states: {}, emittedEvents: [] });
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', [['set', '@entity.score', 5]]), transport: server, engine: KERNEL_ENGINE }));
    await circuitReady(result);
    const outcome = await result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Driver' });
    expect(server.sent).toHaveLength(0);
    expect(outcome.localPainted).toBeUndefined();
  });

  it('a stateful host is posted the event of a server-backed dispatch that delegated nothing', async () => {
    const server = new Server({ success: true, transitioned: true, states: { Driver: 'idle' }, emittedEvents: [] });
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('persistent', []), transport: server, engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatch({ event: 'INIT', targetTrait: 'Driver' }); });
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]).toMatchObject({ event: 'INIT', targetTrait: 'Driver', sourceTrait: 'Driver' });
    expect(server.sent[0]?.traits).toBeUndefined();
  });

  it('a host that keeps no browser copy is still posted the event of a server trait (P-071: the browser steps no server trait)', async () => {
    const server = new Server({ success: true, transitioned: true, states: {}, emittedEvents: [] });
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('persistent', []), transport: server, registered: registeredInProcess(true), engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatch({ event: 'INIT', targetTrait: 'Driver' }); });
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]?.traits).toBeUndefined();
  });

  it('a mount posts one leg for all the seeds of an orbital', async () => {
    const server = new Server({ success: true, transitioned: true, states: { Driver: 'idle', Second: 'idle' }, emittedEvents: [] });
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('persistent', [], ['Driver', 'Second']), transport: server, engine: KERNEL_ENGINE }));
    await circuitReady(result);
    const outcome = await act(async () => result.current.kernel.dispatchMount([{ trait: 'Driver', event: 'INIT' }, { trait: 'Second', event: 'INIT' }], undefined, {}));
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]?.mount?.map((m) => m.trait)).toEqual(['Driver', 'Second']);
    expect(outcome.posted).toBe(true);
  });

  it('control: a mount of client-only seeds posts nothing', async () => {
    const server = new Server({ success: true, transitioned: true, states: {}, emittedEvents: [] });
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', []), transport: server, engine: KERNEL_ENGINE }));
    await circuitReady(result);
    const outcome = await act(async () => result.current.kernel.dispatchMount([{ trait: 'Driver', event: 'INIT' }], undefined, {}));
    expect(server.sent).toHaveLength(0);
    expect(outcome.posted).toBe(false);
  });

  it('hands the observer every executed hop of a dispatch', async () => {
    const hops: Array<{ traitName: string; from: string; to: string; event?: string }> = [];
    const observer = { onTransition: (trace: { traitName: string; from: string; to: string; event?: string }) => { hops.push({ traitName: trace.traitName, from: trace.from, to: trace.to, event: trace.event }); } };
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', [['set', '@entity.score', 5]]), observer, engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Driver' }); });
    expect(hops).toEqual([{ traitName: 'Driver', from: 'idle', to: 'busy', event: 'BUMP' }]);
  });

  it('a hop of a mount is not told to the observer as a dispatch', async () => {
    const opened: string[] = [];
    const observer = { onTransition: (trace: { openedBy: string }) => { opened.push(trace.openedBy); } };
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', []), observer, engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatchMount([{ trait: 'Driver', event: 'INIT' }], undefined, {}); });
    expect(opened).toEqual(['mount']);
  });

  it('control: a hop of a dispatch is told as a dispatch', async () => {
    const opened: string[] = [];
    const observer = { onTransition: (trace: { openedBy: string }) => { opened.push(trace.openedBy); } };
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', []), observer, engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Driver' }); });
    expect(opened).toEqual(['dispatch']);
  });

  it('control: a rejected dispatch leaves the observer silent', async () => {
    const hops: Array<string | undefined> = [];
    const observer = { onTransition: (trace: { event?: string }) => { hops.push(trace.event); } };
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', []), observer, engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Driver' }).catch(() => undefined); });
    await act(async () => { await result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Driver' }).catch(() => undefined); });
    expect(hops.filter((e) => e === 'BUMP')).toHaveLength(1);
  });

  it('reports a dispatch to a trait the program does not declare', async () => {
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', []), engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await expect(result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Ghost' })).rejects.toThrow();
  });
});

describeKernel('useTraitStateMachine on the kernel engine', () => {
  beforeAll(warmKernel);

  function stubSlots(): UISlotManager {
    return {
      slots: {}, render: vi.fn(() => 'id'), clear: vi.fn(), clearBySource: vi.fn(), clearById: vi.fn(), clearAll: vi.fn(),
      subscribe: vi.fn(() => () => undefined), hasContent: vi.fn(() => false), getContent: vi.fn(() => null),
      getTraitContent: vi.fn(() => null), subscribeTrait: vi.fn(() => () => undefined), setDeclaredTraitOrder: vi.fn(), notePaint: vi.fn(), traitPaints: vi.fn(() => 0), subscribeTraitPaints: vi.fn(() => () => undefined), updateTraitContent: vi.fn(() => 'id'),
    };
  }

  /** The page clock as a test drives it: `step` moves now and fires the wake the kernel asked for once it is due. */
  function clock(): { clock: KernelClock; step: (nowMs: number) => Promise<void>; pending: () => number } {
    let now = 0;
    let wake: { at: number; fire: () => void } | undefined;
    return {
      clock: {
        now: () => now,
        wakeAfter: (inMs, fire) => {
          const held = { at: now + inMs, fire };
          wake = held;
          return () => { if (wake === held) wake = undefined; };
        },
        wakeAtPicture: () => () => undefined,
      },
      step: async (nowMs) => {
        now = nowMs;
        const due = wake;
        if (due === undefined || due.at > nowMs) return;
        wake = undefined;
        await act(async () => { due.fire(); });
      },
      pending: () => (wake === undefined ? 0 : 1),
    };
  }

  const mountWith = (frames: ReturnType<typeof clock>) => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <KernelEngineProvider loader={() => KERNEL_ENGINE.loadModule!()} clock={frames.clock}>{children}</KernelEngineProvider>
    );
    const orbs = orbitals('runtime', []);
    return renderHook(() => usePortedTraitStateMachine(stubSlots(), { stamp: TEST_STAMP, orbitals: orbs }, { path: '/' }), { wrapper });
  };

  it('runs a declared tick from the kernel frame and shows its row to the binding source', async () => {
    const frames = clock();
    const { result } = mountWith(frames);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await frames.step(0);
    expect(result.current.entityBindingSource.getEntitySnapshot('Driver').score).toBeUndefined();
    await frames.step(1000);
    expect(result.current.entityBindingSource.getEntitySnapshot('Driver').score).toBe(1);
    await frames.step(2000);
    expect(result.current.entityBindingSource.getEntitySnapshot('Driver').score).toBe(2);
  });

  it('control: no tick is due before its interval', async () => {
    const frames = clock();
    const { result } = mountWith(frames);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await frames.step(0);
    await frames.step(400);
    expect(result.current.entityBindingSource.getEntitySnapshot('Driver').score).toBeUndefined();
  });

  it('an untagged tick keeps running while the document is hidden', async () => {
    const frames = clock();
    const { result } = mountWith(frames);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    await frames.step(0);
    const visibility = vi.spyOn(document, 'visibilityState', 'get');
    visibility.mockReturnValue('hidden');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await frames.step(5000);
    expect(result.current.entityBindingSource.getEntitySnapshot('Driver').score).toBe(1);
    visibility.mockRestore();
  });

  // Driver is mounted by the page; Rival is in the schema only, and its tick emits SURGE, which adds 100 to Driver's row.
  const rivalOrbitals = (withInit = true): OrbitalSchema['orbitals'] => {
    const base = orbitals('runtime', []);
    const board = base[0]!;
    const listening = {
      name: 'Driver', linkedEntity: 'Board', dispatch: 'client' as const,
      listens: [{ event: 'SURGE', source: { kind: 'any' as const }, triggers: 'SURGE_IN' }],
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        events: [],
        transitions: [
          ...(withInit ? [{ from: 'idle', to: 'idle', event: 'INIT', effects: [] }] : []),
          { from: 'idle', to: 'idle', event: 'SURGE_IN', effects: [['set', '@entity.score', ['+', '@entity.score', 100]]] as never },
        ],
      },
      ticks: [{ name: 'beat', interval: 1000, effects: [['set', '@entity.score', ['+', '@entity.score', 1]]] as never }],
    };
    const rival = {
      name: 'Rival', linkedEntity: 'Board', dispatch: 'client' as const,
      emits: [{ event: 'SURGE', scope: 'external' as const }],
      stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [], transitions: [] },
      ticks: [{ name: 'surge', interval: 1000, effects: [['emit', 'SURGE', {}]] as never }],
    };
    return [{ ...board, pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Driver' }] }, { name: 'Both', path: '/both', traits: [{ ref: 'Driver' }, { ref: 'Rival' }] }], traits: [listening, rival] }];
  };

  const mountPage = (frames: ReturnType<typeof clock>, route: '/' | '/both', withInit = true) => {
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <KernelEngineProvider loader={() => KERNEL_ENGINE.loadModule!()} clock={frames.clock}>{children}</KernelEngineProvider>
    );
    const orbs = rivalOrbitals(withInit);
    return renderHook(() => usePortedTraitStateMachine(stubSlots(), { stamp: TEST_STAMP, orbitals: orbs }, { path: route }), { wrapper });
  };

  const settle = async (frames: ReturnType<typeof clock>): Promise<void> => {
    for (let i = 0; i < 500 && frames.pending() === 0; i++) await act(async () => { await Promise.resolve(); });
  };

  it('opens the page the address names when the browser goes back, posting a location', async () => {
    const frames = clock();
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <KernelEngineProvider loader={() => KERNEL_ENGINE.loadModule!()} clock={frames.clock}>{children}</KernelEngineProvider>
    );
    const orbs = rivalOrbitals();
    let address = '/';
    const { result } = renderHook(() => {
      const nav = usePortNavigation({ program: orbs, path: '/', credential: 'absent', onViewerChanged: () => undefined, readAddress: () => address });
      const machine = useTraitStateMachine(stubSlots(), {
        stamp: TEST_STAMP, orbitals: orbs, onClient: nav.onClient,
        ...(nav.shown !== null ? { page: nav.shown.page.page, routePath: nav.shown.mountedPath, initPayload: nav.shown.page.params, opened: nav.shown.opened } : { routePath: '/' }),
      });
      return { nav, machine };
    }, { wrapper });
    await waitFor(() => expect(result.current.nav.shown?.page.path).toBe('/'));
    address = '/both';
    await act(async () => { window.dispatchEvent(new PopStateEvent('popstate')); });
    await waitFor(() => expect(result.current.nav.shown?.page.path).toBe('/both'));
    expect(result.current.nav.shown?.page.history).toBe('keep');
  });

  it('a frame before any mount seed ticks no unmounted trait', async () => {
    const frames = clock();
    const { result } = mountPage(frames, '/', false);
    await settle(frames);
    await frames.step(0);
    await settle(frames);
    await frames.step(1000);
    expect(result.current.entityBindingSource.getEntitySnapshot('Driver').score).toBe(1);
  });

  it('control: a mounted trait ticks alongside', async () => {
    const frames = clock();
    const { result } = mountPage(frames, '/both');
    await settle(frames);
    await frames.step(0);
    await settle(frames);
    await frames.step(1000);
    expect(result.current.entityBindingSource.getEntitySnapshot('Driver').score).toBe(101);
  });

  it('an unmounted trait stops ticking', async () => {
    const frames = clock();
    const engine = { ...KERNEL_ENGINE, clock: frames.clock };
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: rivalOrbitals(), route: '/both', engine }));
    await circuitReady(result);
    const client = result.current.engine!;
    await client.enter(undefined, 'page', ['Driver', 'Rival']);
    await result.current.kernel.dispatch({ event: 'INIT', targetTrait: 'Driver' });
    const stop = client.startFrames(() => undefined);
    await settle(frames);
    await frames.step(0);
    await settle(frames);
    await frames.step(1000);
    expect(result.current.store.frames.get('Driver')?.score).toBe(101);
    await client.enter(undefined, 'page', ['Driver']);
    await settle(frames);
    await frames.step(2000);
    expect(result.current.store.frames.get('Driver')?.score).toBe(102);
    stop();
  });

  it('c68_a_payload_field_names_no_row', async () => {
    const orbs = orbitals('runtime', [['set', '@entity.score', 5]]);
    let bus!: ReturnType<typeof useEventBus>;
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <KernelEngineProvider loader={() => KERNEL_ENGINE.loadModule!()}>{children}</KernelEngineProvider>
    );
    const { result } = renderHook(() => {
      bus = useEventBus();
      return usePortedTraitStateMachine(stubSlots(), { stamp: TEST_STAMP, orbitals: orbs }, { path: '/' });
    }, { wrapper });
    await mountsSettled(result, 1);
    await act(async () => { bus.emit('UI:Main.Driver.BUMP', { entityId: 'r1' }); });
    await waitFor(() => expect(result.current.getTraitState('Driver')?.currentState).toBe('busy'));
  });

  it('control_c68_an_addressed_row_is_stepped', async () => {
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', [['set', '@entity.score', 5]]), engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatch({ event: 'BUMP', targetTrait: 'Driver', entityId: 'r1' }); });
    expect(result.current.store.states.getState('Driver', 'r1')?.currentState).toBe('busy');
    expect(result.current.store.states.getState('Driver')?.currentState).toBe('idle');
  });

  it('reads @state from the kernel', async () => {
    const frames = clock();
    const { result } = mountWith(frames);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(result.current.entityBindingSource.getState('Driver')).toBe('idle');
    expect(result.current.entityBindingSource.getState('Ghost')).toBe('');
  });
});

describe('useEntityBindingSource kernel state', () => {
  it('reads the state from the kernel client when one is given, the store otherwise', async () => {
    const { result: stateless } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: orbitals('runtime', []), engine: KERNEL_ENGINE }));
    await circuitReady(stateless);
    const withKernel = renderHook(() => useEntityBindingSource(stateless.current.store, stateless.current.traitIndex, { traitState: () => 'from-kernel', traitConfig: () => undefined }));
    const withStore = renderHook(() => useEntityBindingSource(stateless.current.store, stateless.current.traitIndex));
    expect(withKernel.result.current.getState('Driver')).toBe('from-kernel');
    expect(withStore.result.current.getState('Driver')).toBe('idle');
  });
});

describe('resolveRenderBindingMarkers on kernel-resolved content', () => {
  it('passes the kernel\'s already-resolved render through untouched', () => {
    const resolved = { type: 'typography', content: 'Score: 7' };
    expect(resolveRenderBindingMarkers(resolved, 'typography', 'Driver', { score: 7 }, undefined, 'idle')).toBe(resolved);
  });
});

// Behaviors the kernel client pins (docs/Almadar_Embedded_Kernel_Census.md section 5).
describeKernel('kernel engine parity', () => {
  beforeAll(warmKernel);

  describe.each([['kernel', KERNEL_ENGINE]] as const)('[%s engine]', (_name, engine) => {
    it('an unset @config knob renders as an unset prop, not null', async () => {
      const unset: OrbitalSchema['orbitals'] = [{
        name: 'O', pages: [{ name: 'Home', path: '/', traits: [{ ref: 'T' }] }],
        entity: { name: 'E', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [{
          name: 'T', linkedEntity: 'E', dispatch: 'client',
          config: { hint: { type: 'string' } },
          stateMachine: {
            states: [{ name: 'idle', isInitial: true }], events: [],
            transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'input-group', placeholder: '@config.hint', value: 'x' }]] }],
          },
        }],
      }];
      const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: unset, engine }));
      await circuitReady(result);
      const outcome = await result.current.kernel.dispatch({ event: 'INIT', targetTrait: 'T' });
      const rendered = outcome.response.clientEffectsByTrait?.[0]?.effect;
      const pattern = rendered?.[0] === 'render-ui' ? rendered[2] : null;
      expect(pattern).not.toBeNull();
      expect(pattern !== null && typeof pattern === 'object' && pattern.type === 'input-group' ? pattern.placeholder : 'not an input-group').toBeUndefined();
    });

    it('a host\'s state for a client-only trait does not override the client\'s', async () => {
      const split = () => renderHook(() => useCircuitKernel({
        stamp: TEST_STAMP,
        orbitals: [
          {
            name: 'SearchOrbital', pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Searcher' }] }],
            entity: { name: 'Query', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
            traits: [{
              name: 'Searcher', linkedEntity: 'Query', dispatch: 'client',
              emits: [{ event: 'REQUESTED', scope: 'external' }],
              stateMachine: { states: [{ name: 'idle', isInitial: true }, { name: 'searching' }], events: [], transitions: [{ from: 'idle', to: 'searching', event: 'GO', effects: [['emit', 'REQUESTED', {}]] }] },
            }],
          },
          {
            name: 'TaskOrbital', pages: [],
            entity: { name: 'Task', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
            traits: [{
              name: 'Responder', linkedEntity: 'Task',
              listens: [{ event: 'REQUESTED', source: { kind: 'any' }, triggers: 'REQUESTED' }],
              stateMachine: { states: [{ name: 'idle', isInitial: true }, { name: 'answering' }], events: [], transitions: [{ from: 'idle', to: 'answering', event: 'REQUESTED', effects: [['fetch', 'Task', {}]] }] },
            }],
          },
        ],
        transport: new Server({ success: true, transitioned: true, states: { Responder: 'answering', Searcher: 'idle' }, emittedEvents: [] }),
        engine,
      }));
      const { result } = split();
      await circuitReady(result);
      await act(async () => { await result.current.kernel.dispatch({ event: 'GO', targetTrait: 'Searcher' }); });
      expect(result.current.store.states.getState('Searcher')?.currentState).toBe('searching');
    });

    it('a listen whose event is trait-qualified reaches its listener', async () => {
      const qualified: OrbitalSchema['orbitals'] = [{
        name: 'Snake', pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Play' }, { ref: 'Mechanic' }] }],
        entity: { name: 'S', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
        traits: [
          {
            name: 'Play', linkedEntity: 'S', dispatch: 'client',
            stateMachine: { states: [{ name: 'on', isInitial: true }], events: [], transitions: [{ from: 'on', to: 'on', event: 'UP', effects: [['emit', 'TURN', { dir: 'up' }]] }] },
          },
          {
            name: 'Mechanic', linkedEntity: 'S', dispatch: 'client',
            listens: [{ event: 'Play.TURN', triggers: 'STEER' }],
            stateMachine: { states: [{ name: 'on', isInitial: true }], events: [], transitions: [{ from: 'on', to: 'on', event: 'STEER', effects: [['set', '@entity.dir', '@payload.dir']] }] },
          },
        ],
      }];
      const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals: qualified, engine }));
      await circuitReady(result);
      await act(async () => { await result.current.kernel.dispatch({ event: 'UP', targetTrait: 'Play' }); });
      expect(result.current.store.frames.get('Mechanic')?.dir).toBe('up');
    });
  });
});

describeKernel('a kv ask is answered from its own kernel\'s store', () => {
  beforeAll(warmKernel);
  beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); });
  afterEach(() => { vi.unstubAllGlobals(); });

  function stubSlots(): UISlotManager {
    return {
      slots: {}, render: vi.fn(() => 'id'), clear: vi.fn(), clearBySource: vi.fn(), clearById: vi.fn(), clearAll: vi.fn(),
      subscribe: vi.fn(() => () => undefined), hasContent: vi.fn(() => false), getContent: vi.fn(() => null),
      getTraitContent: vi.fn(() => null), subscribeTrait: vi.fn(() => () => undefined), setDeclaredTraitOrder: vi.fn(), notePaint: vi.fn(), traitPaints: vi.fn(() => 0), subscribeTraitPaints: vi.fn(() => () => undefined), updateTraitContent: vi.fn(() => 'id'),
    };
  }

  /** One client trait: SAVE keeps the orbital's own word under `themes/theme`, RECALL reads it, and the state names what was read. */
  const keeper = (orbital: string, word: string): OrbitalSchema['orbitals'] => {
    const put: Effect = ['kv/put', 'themes', 'theme', word, { emit: { success: 'KEPT', failure: 'REFUSED' } }];
    const get: Effect = ['kv/get', 'themes', 'theme', { key: 'theme', emit: { success: 'READ', failure: 'REFUSED' } }];
    const reads = (from: string) => [
      { from, to: 'empty', event: 'READ', guard: ['=', '@payload.value.found', false], effects: [] },
      { from, to: 'alpha', event: 'READ', guard: ['=', '@payload.value.value', 'alpha'], effects: [] },
      { from, to: 'beta', event: 'READ', guard: ['=', '@payload.value.value', 'beta'], effects: [] },
    ];
    return [{
      name: orbital,
      osGrants: { kv: { themes: ['read', 'write'] } },
      pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Keeper' }] }],
      entity: { name: 'Board', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: [{
        name: 'Keeper',
        dispatch: 'client',
        linkedEntity: 'Board',
        stateMachine: {
          states: [{ name: 'idle', isInitial: true }, { name: 'kept' }, { name: 'empty' }, { name: 'alpha' }, { name: 'beta' }, { name: 'refused' }],
          events: [],
          transitions: [
            { from: 'idle', to: 'idle', event: 'INIT', effects: [] },
            { from: 'idle', to: 'idle', event: 'SAVE', effects: [put] },
            { from: 'idle', to: 'kept', event: 'KEPT', effects: [] },
            { from: 'idle', to: 'idle', event: 'RECALL', effects: [get] },
            { from: 'kept', to: 'kept', event: 'RECALL', effects: [get] },
            { from: 'idle', to: 'refused', event: 'REFUSED', effects: [] },
            { from: 'kept', to: 'refused', event: 'REFUSED', effects: [] },
            ...reads('idle'),
            ...reads('kept'),
          ],
        },
      }],
    }];
  };

  const open = async (app: string, orbital: string, word: string) => {
    const orbs = keeper(orbital, word);
    const slots = stubSlots();
    const options = { stamp: TEST_STAMP, orbitals: orbs, programName: app };
    let bus!: ReturnType<typeof useEventBus>;
    const wrapper = ({ children }: { children: React.ReactNode }) => (
      <KernelEngineProvider loader={() => KERNEL_ENGINE.loadModule!()}>{children}</KernelEngineProvider>
    );
    const { result } = renderHook(() => {
      bus = useEventBus();
      return usePortedTraitStateMachine(slots, options, { path: '/' });
    }, { wrapper });
    await mountsSettled(result, 1);
    return {
      send: async (event: 'SAVE' | 'RECALL') => { await act(async () => { bus.emit(`UI:${orbital}.Keeper.${event}`, {}); }); },
      reaches: (state: string) => waitFor(() => expect(result.current.getTraitState('Keeper')?.currentState).toBe(state)),
    };
  };

  it('an app reads back its own value after a second app is opened, which does not see it', async () => {
    const a = await open('alpha-app', 'Alpha', 'alpha');
    await a.send('SAVE');
    await a.reaches('kept');
    const b = await open('beta-app', 'Beta', 'beta');
    await a.send('RECALL');
    await a.reaches('alpha');
    await b.send('RECALL');
    await b.reaches('empty');
  });

  it('a write made while a second app is open stays out of that app\'s store', async () => {
    const a = await open('alpha-app', 'Alpha', 'alpha');
    const b = await open('beta-app', 'Beta', 'beta');
    await a.send('SAVE');
    await a.reaches('kept');
    await b.send('RECALL');
    await b.reaches('empty');
  });

  it('control: one app reads back what it wrote', async () => {
    const a = await open('alpha-app', 'Alpha', 'alpha');
    await a.send('SAVE');
    await a.reaches('kept');
    await a.send('RECALL');
    await a.reaches('alpha');
  });
});
