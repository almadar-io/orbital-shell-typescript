/**
 * CircuitStore — subscribe/notify; the state book it holds.
 */
import { describe, it, expect, vi } from 'vitest';
import { createMemoryCircuitStore, StateBook } from '../src/index.js';
import type { TraitDefinition } from '@almadar/core';

function trait(name: string): TraitDefinition {
  return {
    name,
    states: [{ name: 'idle', isInitial: true }, { name: 'busy' }],
    transitions: [{ from: 'idle', to: 'busy', event: 'GO' }],
  };
}

describe('CircuitStore — subscribe/notify', () => {
  it('notifies subscribers and bumps the version only on notify()', () => {
    const store = createMemoryCircuitStore([trait('T')]);
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);

    expect(store.getVersion()).toBe(0);
    store.states.seedState('T', 'busy'); // a raw book write — no auto-notify
    expect(listener).not.toHaveBeenCalled();
    expect(store.getVersion()).toBe(0);

    store.notify();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getVersion()).toBe(1);

    unsubscribe();
    store.notify();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.getVersion()).toBe(2);
  });
});

describe('StateBook — the states the kernel reports', () => {
  it('reads the initial state until a state is recorded, then the recorded one', () => {
    const book = new StateBook([trait('T')]);
    expect(book.getState('T')?.currentState).toBe('idle');
    book.seedState('T', 'busy');
    expect(book.getState('T')).toMatchObject({ currentState: 'busy', previousState: 'idle' });
  });

  it('control: a trait not on the page has no state and records nothing', () => {
    const book = new StateBook([trait('T')]);
    book.seedState('Other', 'busy');
    expect(book.getState('Other')).toBeUndefined();
    expect([...book.getAllStates().keys()]).toEqual(['T']);
  });

  it('keeps each entity scope apart from the singleton', () => {
    const book = new StateBook([trait('T')]);
    book.seedState('T', 'busy', 'row-1');
    expect(book.getState('T', 'row-1')?.currentState).toBe('busy');
    expect(book.getState('T')?.currentState).toBe('idle');
  });
});
