// @vitest-environment jsdom
// G-RUNTIME-053: one click in an embedded child is ONE kernel dispatch; the kernel bubbles it to the host and the listen routes (EXEC-DISP).
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import React from 'react';
import { useBusIngress, type BusDispatch, type BusEmitDelivery, type BusRouter } from '../../src/hooks/circuit/useBusIngress';
import type { TraitSurface } from '@almadar/core/kernel-wire';
import { useEventBus } from '../../src/core';
import { EventBusProvider } from '../../src/core';
import { TraitScopeProvider } from '../../src/core';

const ORBITAL = 'EmbedOrbital';

const host: TraitSurface = {
  name: 'Host',
  orbital: ORBITAL,
  shared: false,
  browser: false,
  frameKey: 'Host',
  paintsGuestViews: false,
  ticks: [],
  emits: [],
  states: ['idle'],
  initial: 'idle',
  events: ['REQUEST'],
  listens: [],
  transitions: [{ from: 'idle', to: 'idle', event: 'REQUEST' }],
};

function mount(chain: string[]) {
  const settle = vi.fn<BusDispatch>(async () => {});
  const deliver = vi.fn<BusEmitDelivery>(async () => {});
  // Every scope's key is answered with its own trait; the hook takes the innermost, raised first.
  const route: BusRouter = (key) => ({ kind: 'dispatch', trait: key.split('.')[1], event: 'REQUEST' });
  const surfaces = new Map([['Host', host]]);
  const wrapper = ({ children }: { children?: React.ReactNode }): React.JSX.Element => (
    <EventBusProvider isolated>
      {chain.reduceRight<React.JSX.Element>(
        (inner, trait) => <TraitScopeProvider orbital={ORBITAL} trait={trait}>{inner}</TraitScopeProvider>,
        <>{children}</>,
      )}
    </EventBusProvider>
  );
  const { result } = renderHook(() => {
    const bus = useEventBus();
    useBusIngress(surfaces, route, settle, deliver, bus);
    return bus;
  }, { wrapper });
  return { settle, bus: result };
}

const dispatches = (settle: ReturnType<typeof vi.fn>): Array<[string, string]> =>
  settle.mock.calls.map(([trait, event]) => [trait, event]);

describe('useBusIngress — one physical emit is one kernel dispatch', () => {
  it('an embedded child is dispatched once, the host is the kernel\'s', () => {
    const { settle, bus } = mount(['Host', 'Child']);
    bus.current.emit('UI:REQUEST', { n: 1 });
    expect(dispatches(settle)).toEqual([['Child', 'REQUEST']]);
  });

  it('holds through a transitive embed (Child in Mid in Host)', () => {
    const { settle, bus } = mount(['Host', 'Mid', 'Child']);
    bus.current.emit('UI:REQUEST');
    expect(dispatches(settle)).toEqual([['Child', 'REQUEST']]);
  });

  it('edge: the claim is per physical emit, so a second click dispatches again', () => {
    const { settle, bus } = mount(['Host', 'Child']);
    bus.current.emit('UI:REQUEST');
    bus.current.emit('UI:REQUEST');
    expect(dispatches(settle)).toEqual([['Child', 'REQUEST'], ['Child', 'REQUEST']]);
  });
});
