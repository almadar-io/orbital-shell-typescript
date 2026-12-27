import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { BusRoute, TraitSurface } from '@almadar/core/kernel-wire';
import { useBusIngress, type BusDispatch, type BusEmitDelivery, type BusRouter } from '../../src/hooks/circuit/useBusIngress';
import { useEventBus } from '../../src/core';

// Which key reaches whom is the kernel's (`contract_query` tests); these pin that the hook does what is answered.
const pickerSurface: TraitSurface = {
  name: 'Picker',
  orbital: 'IngressOrbital',
  shared: false,
  browser: false,
  frameKey: 'Picker',
  paintsGuestViews: false,
  ticks: [],
  emits: [],
  states: ['idle'],
  initial: 'idle',
  events: ['PICK'],
  listens: [],
  transitions: [{ from: 'idle', to: 'idle', event: 'PICK' }],
};

function mount(surfaces: ReadonlyMap<string, TraitSurface>, answer: BusRoute) {
  const route = vi.fn<BusRouter>(() => answer);
  const settle = vi.fn<BusDispatch>(async () => {});
  const deliver = vi.fn<BusEmitDelivery>(async () => {});
  const { result: bus } = renderHook(() => useEventBus());
  renderHook(() => useBusIngress(surfaces, route, settle, deliver, bus.current));
  return { route, settle, deliver, bus: bus.current };
}

const page = new Map([['Picker', pickerSurface]]);

describe('useBusIngress', () => {
  it('asks the kernel with the key, the source and the page traits, and dispatches what it answers', () => {
    const { route, settle, deliver, bus } = mount(page, { kind: 'dispatch', trait: 'Picker', event: 'PICK' });
    bus.emit('UI:IngressOrbital.Picker.PICK', { id: 'a' });
    expect(route).toHaveBeenCalledWith('UI:IngressOrbital.Picker.PICK', undefined, undefined, ['Picker']);
    expect(settle).toHaveBeenCalledWith('Picker', 'PICK', { id: 'a' }, undefined);
    expect(deliver).not.toHaveBeenCalled();
  });

  it('hands a delivered emit to the kernel whole', () => {
    const { settle, deliver, bus } = mount(page, { kind: 'deliver', event: 'PICK' });
    const source = { trait: 'Ticker', tick: 'beat' };
    bus.emit('UI:PICK', { id: 'beat' }, source);
    expect(settle).not.toHaveBeenCalled();
    expect(deliver).toHaveBeenCalledWith({ event: 'PICK', payload: { id: 'beat' }, source });
  });

  it('control: an unheard key does nothing', () => {
    const { settle, deliver, bus } = mount(page, { kind: 'unheard' });
    bus.emit('UI:PICK', {});
    expect(settle).not.toHaveBeenCalled();
    expect(deliver).not.toHaveBeenCalled();
  });

  it('control: a circuit the kernel has not answered holds no trait, so nothing is asked', () => {
    const { route, bus } = mount(new Map(), { kind: 'unheard' });
    bus.emit('UI:PICK', { id: 'y' });
    expect(route).not.toHaveBeenCalled();
  });
});
