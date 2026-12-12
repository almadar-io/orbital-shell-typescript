// G-ORBITAL-SHELL-TYPESCRIPT-219: once an input settles, the store's trait states agree with the kernel's.
import { describe, expect, it } from 'vitest';
import type { TraitDefinition } from '@almadar/core';
import { createMemoryCircuitStore } from '../src/index.js';
import { divergedTraits } from '../src/lib/kernel-client';

const trait = (name: string): TraitDefinition => ({
  name,
  states: [{ name: 'idle', isInitial: true }, { name: 'open' }],
  transitions: [{ from: 'idle', to: 'open', event: 'GO' }],
});

describe('divergedTraits', () => {
  it('names a trait the store holds in an old state while the kernel is past it', () => {
    const store = createMemoryCircuitStore([trait('PlaygroundStage')]);
    store.states.seedState('PlaygroundStage', 'open');
    const kernel: Record<string, string> = { PlaygroundStage: 'idle' };
    expect(divergedTraits(store, (t) => kernel[t] ?? '')).toEqual([{ trait: 'PlaygroundStage', store: 'open', kernel: 'idle' }]);
  });

  it('control: a store that mirrors the kernel reports nothing', () => {
    const store = createMemoryCircuitStore([trait('PlaygroundStage')]);
    store.states.seedState('PlaygroundStage', 'open');
    expect(divergedTraits(store, () => 'open')).toEqual([]);
  });

  it('control: a trait the kernel does not know is not a divergence', () => {
    const store = createMemoryCircuitStore([trait('Local')]);
    expect(divergedTraits(store, () => '')).toEqual([]);
  });
});
