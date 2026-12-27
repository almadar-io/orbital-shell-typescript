// @vitest-environment jsdom
// A navigation no page will paint is released, so the kernel's frame paints do not wait behind it.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { OrbitalSchema } from '@almadar/core';
import { useTraitStateMachine } from '../../src/hooks/useTraitStateMachine';
import type { Opened } from '../../src/lib/kernel-client';
import type { UISlotManager } from '../../src/hooks/useUISlots';
import { KERNEL_AVAILABLE, warmKernel, TEST_STAMP } from '../../src/test-support/kernel-engine';

const forced = vi.hoisted(() => ({ failed: false }));
vi.mock('../../src/hooks/circuit/useCircuitKernel', async (original) => {
  const real = await original<typeof import('../../src/hooks/circuit/useCircuitKernel')>();
  return {
    ...real,
    useCircuitKernel: (options: Parameters<typeof real.useCircuitKernel>[0]) => {
      const kernel = real.useCircuitKernel(options);
      return forced.failed ? { ...kernel, circuit: { status: 'failed' as const, error: new Error('no circuit') } } : kernel;
    },
  };
});

const orbitals: OrbitalSchema['orbitals'] = [{
  name: 'Main',
  pages: [{ name: 'Home', path: '/', traits: [] }],
  entity: { name: 'Board', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
  traits: [],
}];

const slots: UISlotManager = {
  slots: {}, render: vi.fn(() => 'id'), clear: vi.fn(), clearBySource: vi.fn(), clearById: vi.fn(), clearAll: vi.fn(),
  subscribe: vi.fn(() => () => undefined), hasContent: vi.fn(() => false), getContent: vi.fn(() => null),
  getTraitContent: vi.fn(() => null), subscribeTrait: vi.fn(() => () => undefined), setDeclaredTraitOrder: vi.fn(), notePaint: vi.fn(), traitPaints: vi.fn(() => 0), subscribeTraitPaints: vi.fn(() => () => undefined), updateTraitContent: vi.fn(() => 'id'),
};

const unpainted = (): Opened => ({
  page: new Promise(() => undefined),
  external: new Promise(() => undefined),
  failure: () => undefined,
  attach: vi.fn(),
  release: vi.fn(),
  waiting: () => true,
});

(KERNEL_AVAILABLE ? describe : describe.skip)('a navigation and the circuit that would paint it', () => {
  beforeAll(warmKernel);

  it('a failed circuit releases its navigation', async () => {
    forced.failed = true;
    const opened = unpainted();
    renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals, opened }));
    await waitFor(() => expect(opened.release).toHaveBeenCalledTimes(1));
  });

  it('control: a circuit that has not failed keeps its navigation', async () => {
    forced.failed = false;
    const opened = unpainted();
    const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals, opened }));
    await waitFor(() => expect(result.current.circuit.status).toBe('ready'));
    expect(opened.release).not.toHaveBeenCalled();
  });
});
