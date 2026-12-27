import { describe, expect, it } from 'vitest';
import type { EventResponse } from '@almadar/core';
import { createMemoryCircuitStore, type FrameOutcome, type PaintedVersion } from '@almadar/shell-runtime/client/circuit-store';
import { CascadeCapError, EventBus } from '@almadar/shell-runtime/events/EventBus';
import { CROSS_TRAIT_CASCADE_CAP } from '@almadar/core/kernel-wire';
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

/** A store whose kernel answers `outcomes` in turn, recording what it was asked to judge against. */
function judged(outcomes: FrameOutcome[]) {
  const asked: PaintedVersion[] = [];
  const store = createMemoryCircuitStore();
  store.followNewKernel((painted) => {
    asked.push(painted);
    const outcome = outcomes.shift();
    if (outcome === undefined) throw new Error('unscripted frame delta');
    return outcome;
  });
  return { store, asked };
}

describe('local paint', () => {
  it('mirrors rows, and traces only when asked', () => {
    const store = createMemoryCircuitStore([{ name: 'T', states: [{ name: 'idle', isInitial: true }, { name: 'running' }], transitions: [{ from: 'idle', to: 'running', event: 'GO' }] }]);
    store.followNewKernel(() => 'applied');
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

describe('the store paints what its kernel admits', () => {
  const delta = (from: number, to: number, ops: FrameDelta['ops']): FrameDelta => ({ session: '$program', from, to, ops });

  it('an applied delta moves the painted version; a stale or gapped one changes nothing', () => {
    const { store, asked } = judged(['applied', 'stale', 'gap']);
    expect(store.applyFrames(delta(0, 1, [['put', 'F', { n: 1 }]]))).toBe('applied');
    expect(store.applyFrames(delta(0, 1, [['put', 'F', { n: 9 }]]))).toBe('stale');
    expect(store.applyFrames(delta(3, 4, [['set', { 'F': { n: 4 } }]]))).toBe('gap');
    expect(store.frames.get('F')).toEqual({ n: 1 });
    expect(store.frameVersion).toBe(1);
    expect(asked.map((painted) => painted.version)).toEqual([0, 1, 1]);
  });

  it('control: a new kernel counts from the start', () => {
    const { store } = judged(['applied']);
    store.applyFrames(delta(0, 3, [['put', 'F', { n: 3 }]]));
    store.followNewKernel(() => 'applied');
    expect(store.frameVersion).toBe(0);
  });

  it('an unversioned delta applies wherever it lands and moves no version', () => {
    const store = createMemoryCircuitStore();
    expect(store.applyFrames({ from: 0, to: 0, ops: [['set', { 'F': { n: 7 } }]] })).toBe('applied');
    expect(store.frameVersion).toBe(0);
    expect(store.frames.get('F')).toEqual({ n: 7 });
  });
});

describe('a loop of nested emits ends', () => {
  // The stack of a page may end before the kernel's cap does (G-ORBITAL-SHELL-TYPESCRIPT-293): either way the loop ends.
  it('delivers no more than the kernel cascade cap and comes back to the outermost emitter', () => {
    const bus = new EventBus();
    let delivered = 0;
    let told: unknown = null;
    bus.on('LOOP', () => { delivered += 1; bus.emit('LOOP'); });
    try { bus.emit('LOOP'); } catch (error) { told = error; }
    expect(delivered).toBeGreaterThan(10);
    expect(delivered).toBeLessThanOrEqual(CROSS_TRAIT_CASCADE_CAP);
    if (told !== null) expect(told).toBeInstanceOf(CascadeCapError);
    let after = 0;
    bus.on('NEXT', () => { after += 1; });
    bus.emit('NEXT');
    expect(after).toBe(1);
  });
});
