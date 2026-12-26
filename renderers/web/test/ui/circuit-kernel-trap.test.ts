// @vitest-environment jsdom
// A trapped kernel is the page's failure: it is shown with the kernel's message and nothing is rebuilt or re-posted.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { OrbitalSchema } from '@almadar/core';
import { useCircuitKernel } from '../../src/hooks/circuit/useCircuitKernel';
import { KERNEL_AVAILABLE, KERNEL_ENGINE, warmKernel, TEST_STAMP } from '../../src/test-support/kernel-engine';
import { circuitReady } from '../../src/test-support/circuit';

const orbitals: OrbitalSchema['orbitals'] = [{
  name: 'Main',
  pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Driver' }] }],
  entity: { name: 'Board', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }, { name: 'score', type: 'number', default: 0 }] },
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

const bump = { event: 'BUMP', targetTrait: 'Driver' };

(KERNEL_AVAILABLE ? describe : describe.skip)('a kernel that traps', () => {
  beforeAll(warmKernel);
  afterEach(() => vi.restoreAllMocks());

  it('fails the circuit with the kernel message, and nothing is rebuilt or re-posted', async () => {
    const engine = KERNEL_ENGINE.isolated();
    const module = await engine.loadModule();
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals, engine }));
    await circuitReady(result);
    const client = result.current.engine;
    const post = vi.spyOn(module.Kernel.prototype, 'post').mockImplementation(() => {
      throw new WebAssembly.RuntimeError('unreachable');
    });

    await act(async () => { await result.current.kernel.dispatch(bump).catch(() => undefined); });

    await waitFor(() => expect(result.current.circuit.status).toBe('failed'));
    expect(result.current.circuit.status === 'failed' ? result.current.circuit.error.message : '').toBe('unreachable');
    expect(result.current.engine).toBe(client);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('a view mounted again over the trapped module fails with the same trap and runs nothing on it', async () => {
    const engine = KERNEL_ENGINE.isolated();
    const module = await engine.loadModule();
    const first = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals, engine }));
    await circuitReady(first.result);
    vi.spyOn(module.Kernel.prototype, 'post').mockImplementation(() => {
      throw new WebAssembly.RuntimeError('unreachable');
    });
    await act(async () => { await first.result.current.kernel.dispatch(bump).catch(() => undefined); });
    first.unmount();
    vi.restoreAllMocks();
    const post = vi.spyOn(module.Kernel.prototype, 'post');

    const again = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals, engine }));

    await waitFor(() => expect(again.result.current.circuit.status).toBe('failed'));
    expect(again.result.current.circuit.status === 'failed' ? again.result.current.circuit.error.message : '').toBe('unreachable');
    expect(post).not.toHaveBeenCalled();
  });

  it('control: a healthy kernel stays ready and runs the dispatch', async () => {
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals, engine: KERNEL_ENGINE }));
    await circuitReady(result);
    await act(async () => { await result.current.kernel.dispatch(bump); });
    expect(result.current.circuit.status).toBe('ready');
    expect(result.current.store.frames.get('Driver')?.score).toBe(1);
  });
});
