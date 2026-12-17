// G-ORBITAL-SHELL-TYPESCRIPT-219: once an input settles, the store's trait states agree with the kernel's.
import { describe, expect, it } from 'vitest';
import type { TraitDefinition } from '@almadar/core';
import { createMemoryCircuitStore } from '../src/index.js';
import { divergedTraits } from '../src/lib/kernel-client';
import { PortDriver, sinklessInput, type PortHost } from '../src/lib/kernel-port';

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

describe('sinklessInput', () => {
  const host: PortHost = {
    now: () => 0,
    wakeAfter: () => () => undefined,
    registered: () => Promise.resolve({ kind: 'answered', status: 200, body: '{}' }),
    post: () => Promise.resolve({ kind: 'answered', status: 200, body: '{}' }),
    feeds: false,
    openFeed: () => () => undefined,
    keepIdentity: () => undefined,
    keepLocale: () => undefined,
    keepTrails: () => undefined,
    readLazy: () => Promise.resolve({ kind: 'unreadable', message: 'none' }),
  };
  const kernel = { post: () => 0, run: () => undefined, take: () => JSON.stringify([{ kind: 'done', input: 0 }]), dispatchStages: () => undefined, answerFramed: () => 0 };

  it('settles the done of a send with no sink silently', () => {
    const unclaimed: string[] = [];
    const driver = new PortDriver(kernel, host, (text) => JSON.parse(text), { unclaimed: (o) => unclaimed.push(o.kind), drained: () => undefined });
    driver.send({ kind: 'pause' });
    driver.send({ kind: 'pause' }, sinklessInput);
    expect(unclaimed).toEqual([]);
  });

  it('control: an out for an input never sent through the driver is reported unclaimed', () => {
    const unclaimed: string[] = [];
    const strayKernel = { ...kernel, take: () => JSON.stringify([{ kind: 'done', input: 99 }]) };
    const driver = new PortDriver(strayKernel, host, (text) => JSON.parse(text), { unclaimed: (o) => unclaimed.push(o.kind), drained: () => undefined });
    driver.send({ kind: 'pause' });
    expect(unclaimed).toEqual(['done']);
  });
});
