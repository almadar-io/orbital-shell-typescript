import { describe, it, expect, vi } from 'vitest';
import { getTraitName, type OrbitalSchema } from '@almadar/core';
import { linkedProgram } from '../../src/lib/kernel-schema';
import type { KernelInstance } from '../../src/lib/kernel-wire';

const linkedJson = JSON.stringify({
  name: 'App',
  orbitals: [
    {
      name: 'TaskOrbital',
      traits: [{ name: 'TaskList', stateMachine: { states: [], events: [], transitions: [] } }],
      pages: [{ name: 'Tasks', path: '/tasks', traits: [{ ref: 'TaskList' }] }],
    },
  ],
});

function fakeKernel(): { kernel: KernelInstance; registeredSchema: ReturnType<typeof vi.fn> } {
  const registeredSchema = vi.fn(() => linkedJson);
  const kernel = { registeredSchema } as Partial<KernelInstance> as KernelInstance;
  return { kernel, registeredSchema };
}

describe('linkedProgram', () => {
  it('a Bound trait is seen by name through the kernel-linked schema, parsed once', () => {
    const { kernel, registeredSchema } = fakeKernel();
    const linked: OrbitalSchema = linkedProgram(kernel, 'App');
    expect(linkedProgram(kernel, 'App')).toBe(linked);
    expect(registeredSchema).toHaveBeenCalledTimes(1);
    expect(linked.orbitals.map((orbital) => [orbital.name, (orbital.traits ?? []).map(getTraitName)])).toEqual([['TaskOrbital', ['TaskList']]]);
  });

  it('refuses a kernel answer that is not a program', () => {
    const kernel = { registeredSchema: () => '{}' } as Partial<KernelInstance> as KernelInstance;
    expect(() => linkedProgram(kernel, 'App')).toThrow('not a program');
  });
});
