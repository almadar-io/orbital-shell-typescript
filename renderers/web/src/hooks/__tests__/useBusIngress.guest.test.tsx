/**
 * One click on a guest control fans to a key per enclosing host trait scope, all with one `source`. The hook tells the
 * kernel the painter with each key; whom a guest's emit reaches is the kernel's answer (`contract_query` tests).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import type { TraitSurface } from '@almadar/core/kernel-wire';
import { EventBusProvider, TraitScopeProvider, useEventBus, useRootEventBus } from '../../core';
import type { EventBusContextType } from '../../core';
import { useBusIngress } from '../circuit/useBusIngress';
import type { BusDispatch, BusEmitDelivery, BusRouter } from '../circuit/useBusIngress';

const surfaces = new Map<string, TraitSurface>([['GuestStage', {
  name: 'GuestStage',
  orbital: 'Launchpad',
  shared: false,
  browser: false,
  frameKey: 'GuestStage',
  ticks: [],
  states: ['idle'],
  initial: 'idle',
  events: [],
  emits: [],
  listens: [],
  transitions: [],
  paintsGuestViews: true,
}]]);

function Probe(props: { route: BusRouter; settle: BusDispatch; deliver: BusEmitDelivery }) {
  useBusIngress(surfaces, props.route, props.settle, props.deliver, useRootEventBus());
  return null;
}

function Emitter(props: { onBus: (bus: EventBusContextType) => void }) {
  const bus = useEventBus();
  React.useEffect(() => props.onBus(bus), [bus, props]);
  return null;
}

describe('a guest control inside a host trait', () => {
  it('asks with its painter and dispatches the one key the kernel answers', async () => {
    const route = vi.fn<BusRouter>((key) => key === 'UI:Launchpad.GuestStage.ASK'
      ? { kind: 'dispatch', trait: 'GuestStage', event: 'OrbConversation.ASK' }
      : { kind: 'unheard' });
    const settle = vi.fn<BusDispatch>(() => Promise.resolve());
    const deliver = vi.fn<BusEmitDelivery>(() => Promise.resolve());
    let guest: EventBusContextType | undefined;
    render(
      <EventBusProvider debug={false}>
        <Probe route={route} settle={settle} deliver={deliver} />
        <TraitScopeProvider orbital="Launchpad" trait="GuestStage">
          <TraitScopeProvider orbital="OrbDesk" trait="OrbConversation" guest>
            <Emitter onBus={(b) => { guest = b; }} />
          </TraitScopeProvider>
        </TraitScopeProvider>
      </EventBusProvider>,
    );
    if (guest === undefined) throw new Error('no bus');
    const live = guest;
    act(() => { live.emit('UI:ASK', { text: 'hi' }, {}); });
    await Promise.resolve();
    expect(route.mock.calls.every(([, , painter]) => painter === 'OrbConversation')).toBe(true);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith('GuestStage', 'OrbConversation.ASK', { text: 'hi' }, undefined);
    expect(deliver).not.toHaveBeenCalled();
  });
});
