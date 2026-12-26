// @vitest-environment jsdom
// A kernel instance's streams end with the instance: on a rebuild, on unmount and on a trap.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { OrbitalSchema } from '@almadar/core';
import { useCircuitKernel } from '../../src/hooks/circuit/useCircuitKernel';
import { KERNEL_AVAILABLE, KERNEL_ENGINE, warmKernel, TEST_STAMP } from '../../src/test-support/kernel-engine';
import { circuitReady } from '../../src/test-support/circuit';

const program = (score: number): OrbitalSchema['orbitals'] => [{
  name: 'Main',
  pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Driver' }] }],
  entity: { name: 'Board', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }, { name: 'score', type: 'number', default: score }] },
  traits: [{
    name: 'Driver',
    dispatch: 'client',
    linkedEntity: 'Board',
    stateMachine: {
      states: [{ name: 'idle', isInitial: true }],
      events: [],
      transitions: [
        { from: 'idle', to: 'idle', event: 'INIT', effects: [] },
        { from: 'idle', to: 'idle', event: 'BUMP', effects: [['set', '@entity.score', 1]] },
      ],
    },
  }],
}];

const first = program(0);
const bump = { event: 'BUMP', targetTrait: 'Driver' };

async function mount(engine = KERNEL_ENGINE) {
  const hook = renderHook(
    ({ orbitals }: { orbitals: OrbitalSchema['orbitals'] }) => useCircuitKernel({ stamp: TEST_STAMP, orbitals, engine }),
    { initialProps: { orbitals: first } },
  );
  await circuitReady(hook.result);
  await waitFor(() => hook.result.current.engine.hostAsker());
  const stop = vi.fn();
  const close = vi.fn();
  const { streams } = hook.result.current.engine.hostAsker();
  streams.audio.set('mic', { stop });
  streams.video.set('cam', { decoder: { width: 1, height: 1, feed: () => undefined, close } });
  return { hook, stop, close, streams };
}

(KERNEL_AVAILABLE ? describe : describe.skip)('the streams of a kernel instance', () => {
  beforeAll(warmKernel);
  afterEach(() => vi.restoreAllMocks());

  it('a rebuilt instance closes the streams of the one it replaces', async () => {
    const { hook, stop, close } = await mount();
    await act(async () => { hook.rerender({ orbitals: program(5) }); });
    await circuitReady(hook.result);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(hook.result.current.engine.hostAsker().streams.audio.size).toBe(0);
  });

  it('an unmounted view closes its streams', async () => {
    const { hook, stop, close } = await mount();
    hook.unmount();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('control: an equal program in a new array keeps the instance and its streams', async () => {
    const { hook, stop, close, streams } = await mount();
    await act(async () => { hook.rerender({ orbitals: program(0) }); });
    await act(async () => { await hook.result.current.kernel.dispatch(bump); });
    expect(stop).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
    expect(streams.audio.size).toBe(1);
  });

  it('a trapped kernel closes its streams, a trace stream that can no longer reach it included', async () => {
    const engine = KERNEL_ENGINE.isolated();
    const module = await engine.loadModule();
    const { hook, stop, close, streams } = await mount(engine);
    await act(async () => {
      streams.trace.set('trace', hook.result.current.engine.traceStream(['Driver'], () => undefined, { cost: false, steps: false }));
    });
    const trap = (): never => { throw new WebAssembly.RuntimeError('unreachable'); };
    vi.spyOn(module.Kernel.prototype, 'post').mockImplementation(trap);
    vi.spyOn(module.Kernel.prototype, 'setTraceCost').mockImplementation(trap);

    await act(async () => { await hook.result.current.kernel.dispatch(bump).catch(() => undefined); });

    await waitFor(() => expect(hook.result.current.circuit.status).toBe('failed'));
    expect(stop).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(streams.trace.size).toBe(0);
  });
});
