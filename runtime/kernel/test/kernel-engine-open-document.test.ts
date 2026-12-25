import { inlineTraitRefs, type OrbitalSchema } from '@almadar/core';
import { describe, expect, it, vi } from 'vitest';
import { KernelEngine } from '../src/kernel/engine.js';
import type { KernelHostPorts } from '../src/kernel/host.js';
import { InFlightCalls } from '../src/effects/in-flight-calls.js';
import { NativeMemoryPersistenceAdapter } from '../src/persistence/native-memory.js';
import { writeDefsJson } from '../src/kernel/blobs.js';

const trait = {
  name: 'NoteTrait',
  linkedEntity: 'Note',
  stateMachine: {
    events: [{ key: 'GO', name: 'GO' }],
    states: [{ name: 'idle', isInitial: true }, { name: 'done' }],
    transitions: [{ from: 'idle', to: 'done', event: 'GO', effects: [] }],
  },
};

function program(): OrbitalSchema {
  return {
    typeContractVersion: 1,
    name: 'Doc',
    orbitals: [{ name: 'NoteOrbital', entity: { name: 'Note', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] }, traits: [trait], pages: [] }],
  } satisfies OrbitalSchema;
}

function ports(persistence: NativeMemoryPersistenceAdapter): KernelHostPorts {
  return {
    persistence,
    inFlightCalls: new InFlightCalls(),
    callService: async () => null,
    programEffect: () => undefined,
    servicePorts: () => { throw new Error('unexpected service call'); },
    deliverLive: () => undefined,
    deferCallOutcome: () => undefined,
    clockMoved: vi.fn(),
  };
}

describe('inlineTraitRefs on a resolved program', () => {
  it('changes nothing', () => {
    const { orbitals } = program();
    expect(inlineTraitRefs(orbitals)).toEqual(orbitals);
  });
});

describe.skipIf(!process.env.ORBITAL_KERNEL_MEMORY_WASM)('KernelEngine.openDocument (WASM)', () => {
  it('opens the same program as the object path', async () => {
    const { loadRealKernel } = await import('./real-kernel.js');
    const kernel = loadRealKernel(process.env.ORBITAL_KERNEL_MEMORY_WASM ?? '');
    const schema = program();
    const fromObject = KernelEngine.open(kernel, schema, ports(new NativeMemoryPersistenceAdapter(new kernel.MemoryStore())), 'whole');
    const fromText = KernelEngine.openDocument(kernel, writeDefsJson(schema), ports(new NativeMemoryPersistenceAdapter(new kernel.MemoryStore())), 'whole');
    expect(fromText.programSurface()).toEqual(fromObject.programSurface());
    fromObject.dispose();
    fromText.dispose();
  });
});
