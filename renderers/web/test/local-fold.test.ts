import { describe, expect, it } from 'vitest';
import type { EventResponse } from '@almadar/core';
import { createMemoryCircuitStore } from '@almadar/shell-runtime/client/circuit-store';
import type { FrameDelta } from '@almadar/core/kernel-wire';
import { paintResponse, traceResponse } from '@almadar/shell-runtime/client/local-fold';
const response: EventResponse = {
  success: true,
  transitioned: true,
  states: { T: 'running' },
  frames: { session: '$program', from: 0, to: 1, ops: [['clear'], ['put', 'T-frame', { n: 2 }]] },
  emittedEvents: [],
  transitions: [{ trait: 'T', from: 'idle', to: 'running', event: 'GO', owner: 'session', crossing: false, effects: [] }],
};

const none = (): FrameDelta => ({ session: '$program', from: 0, to: 0, ops: [] });

describe('local paint', () => {
  it('mirrors rows, and traces only when asked', () => {
    const store = createMemoryCircuitStore([{ name: 'T', states: [{ name: 'idle', isInitial: true }, { name: 'running' }], transitions: [{ from: 'idle', to: 'running', event: 'GO' }] }]);
    const hops: Array<string | undefined> = [];
    const observer = { onTransition: (t: { event?: string }) => { hops.push(t.event); } };
    paintResponse(store, () => ({ session: '$program', from: 0, to: 1, ops: [['clear']] }), response);
    expect(hops).toEqual([]);
    expect(store.frames.get('T-frame')).toEqual({ n: 2 });
    expect(store.frameVersion).toBe(1);
    traceResponse(observer, response, 'dispatch');
    expect(hops).toEqual(['GO']);
  });

  it('a set delta painted over an existing frame keeps the fields it does not name', () => {
    const store = createMemoryCircuitStore();
    store.frames.set('T-frame', { id: 'r1', n: 1, items: ['a', 'b'] });
    paintResponse(store, none, { ...response, frames: { from: 0, to: 0, ops: [['set', { 'T-frame': { n: 2 } }]] } });
    expect(store.frames.get('T-frame')).toEqual({ id: 'r1', n: 2, items: ['a', 'b'] });
  });

  it('control: a set for a frame never seen creates a frame of just that field', () => {
    const store = createMemoryCircuitStore();
    paintResponse(store, none, { ...response, frames: { from: 0, to: 0, ops: [['set', { 'T-frame': { n: 2 } }]] } });
    expect(store.frames.get('T-frame')).toEqual({ n: 2 });
  });
});

describe('the store paints frame deltas by version', () => {
  const delta = (from: number, to: number, ops: FrameDelta['ops']): FrameDelta => ({ session: '$program', from, to, ops });

  it('applies a delta at its from version and a repeat of it changes nothing', () => {
    const store = createMemoryCircuitStore();
    expect(store.applyFrames(delta(0, 1, [['put', 'F', { n: 1 }]]))).toBe('applied');
    expect(store.applyFrames(delta(1, 2, [['set', { 'F': { n: 2 } }]]))).toBe('applied');
    expect(store.applyFrames(delta(1, 2, [['set', { 'F': { n: 2 } }]]))).toBe('stale');
    expect(store.frames.get('F')).toEqual({ n: 2 });
    expect(store.frameVersion).toBe(2);
  });

  it('a stale repaint does not overwrite a newer value', () => {
    const store = createMemoryCircuitStore();
    store.applyFrames(delta(0, 1, [['put', 'F', { n: 1 }]]));
    store.applyFrames(delta(1, 2, [['set', { 'F': { n: 2 } }]]));
    expect(store.applyFrames(delta(0, 1, [['clear'], ['put', 'F', { n: 1 }]]))).toBe('stale');
    expect(store.frames.get('F')).toEqual({ n: 2 });
    expect(store.applyFrames(delta(0, 1, [['set', { 'F': { n: 1 } }]]))).toBe('stale');
    expect(store.frames.get('F')).toEqual({ n: 2 });
  });

  it('control: a new kernel counts from the start, so its first snapshot lands', () => {
    const store = createMemoryCircuitStore();
    store.applyFrames(delta(0, 3, [['clear'], ['put', 'F', { n: 3 }]]));
    store.followNewKernel();
    expect(store.applyFrames(delta(0, 1, [['clear'], ['put', 'F', { n: 1 }]]))).toBe('applied');
    expect(store.frames.get('F')).toEqual({ n: 1 });
  });

  it('a gap applies nothing and the snapshot heals it', () => {
    const store = createMemoryCircuitStore();
    store.applyFrames(delta(0, 1, [['put', 'F', { n: 1 }]]));
    expect(store.applyFrames(delta(3, 4, [['set', { 'F': { n: 4 } }]]))).toBe('gap');
    expect(store.frames.get('F')).toEqual({ n: 1 });
    expect(store.applyFrames(delta(0, 4, [['clear'], ['put', 'F', { n: 4, m: 1 }]]))).toBe('applied');
    expect(store.frames.get('F')).toEqual({ n: 4, m: 1 });
    expect(store.applyFrames(delta(4, 5, [['del', 'F']]))).toBe('applied');
    expect(store.frames.has('F')).toBe(false);
  });

  it('an unversioned delta applies wherever it lands and moves no version', () => {
    const store = createMemoryCircuitStore();
    expect(store.applyFrames({ from: 0, to: 0, ops: [['set', { 'F': { n: 7 } }]] })).toBe('applied');
    expect(store.frameVersion).toBe(0);
    expect(store.frames.get('F')).toEqual({ n: 7 });
  });
});
