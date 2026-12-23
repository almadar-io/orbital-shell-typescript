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
    store.states.readFrom(() => 'busy'); // a raw book change — no auto-notify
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

// G-ORBITAL-SHELL-TYPESCRIPT-249: the kernel owns state; the book reads it, so a move no output names is never stale.
describe('StateBook — reads the kernel', () => {
  it('reads a state the kernel moved that no output named', () => {
    const kernel: Record<string, string> = { T: 'idle' };
    const book = new StateBook([trait('T')]);
    book.readFrom((t) => kernel[t] ?? '');
    kernel['T'] = 'busy';
    expect(book.getState('T')?.currentState).toBe('busy');
    expect(book.getAllStates().get('T')?.currentState).toBe('busy');
  });

  it('control: a trait the kernel has no state for reads its initial state; one not on the page has none', () => {
    const book = new StateBook([trait('T')]);
    book.readFrom(() => '');
    expect(book.getState('T')?.currentState).toBe('idle');
    expect(book.getState('Other')).toBeUndefined();
  });
});

describe('StateBook — the initial state is declared', () => {
  it('c84_a_trait_with_no_initial_state_is_an_error', () => {
    const book = new StateBook([{ name: 'T', states: [{ name: 'idle' }, { name: 'busy' }], transitions: [] }]);
    expect(() => book.getState('T')).toThrow('T: the trait marks no initial state');
  });

  it('control_c84_the_initial_state_is_painted', () => {
    const book = new StateBook([{ name: 'T', states: [{ name: 'idle' }, { name: 'busy', isInitial: true }], transitions: [] }]);
    expect(book.getState('T')?.currentState).toBe('busy');
  });
});

describe('StateBook — the states the kernel reports', () => {
  it('reads the initial state while the kernel holds none, then the kernel\'s', () => {
    const book = new StateBook([trait('T')]);
    expect(book.getState('T')?.currentState).toBe('idle');
    book.readFrom(() => 'busy');
    expect(book.getState('T')?.currentState).toBe('busy');
  });

  it('control: a trait not on the page has no state', () => {
    const book = new StateBook([trait('T')]);
    book.readFrom(() => 'busy');
    expect(book.getState('Other')).toBeUndefined();
    expect([...book.getAllStates().keys()]).toEqual(['T']);
  });

  it('keeps each entity scope apart from the singleton', () => {
    const book = new StateBook([trait('T')]);
    book.readFrom((_trait, entity) => (entity === 'row-1' ? 'busy' : ''));
    expect(book.getState('T', 'row-1')?.currentState).toBe('busy');
    expect(book.getState('T')?.currentState).toBe('idle');
  });
});
