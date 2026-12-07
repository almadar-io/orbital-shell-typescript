/**
 * One click on a guest control fans to a key per enclosing host trait scope, all with one `source`. Only the trait
 * that paints guest views hears it, as `<Painter>.<EVENT>`; no host trait reacts to the guest's event name.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, act } from '@testing-library/react';
import type { TraitSurface } from '@almadar/core/kernel-wire';
import { EventBusProvider, TraitScopeProvider, useEventBus, useRootEventBus } from '../../core';
import type { EventBusContextType } from '../../core';
import { useBusIngress } from '../circuit/useBusIngress';
import type { BusDispatch, BusEmitDelivery } from '../circuit/useBusIngress';
import type { CircuitSurface } from '../../lib/circuit-surface';

function surface(name: string, events: string[], paintsGuestViews: boolean): TraitSurface {
  return {
    name,
    orbital: 'Launchpad',
    shared: false,
    browser: false,
    frameKey: name,
    ticks: [],
    states: ['idle'],
    initial: 'idle',
    events,
    emits: [],
    listens: [],
    transitions: [],
    paintsGuestViews,
  };
}

function Probe(props: {
  stageEvents: string[];
  settle: BusDispatch;
  deliver: BusEmitDelivery;
  onBus: (bus: EventBusContextType) => void;
}) {
  const bus = useRootEventBus();
  const surfaces = React.useMemo(
    () =>
      new Map<string, TraitSurface>([
        ['GuestStage', surface('GuestStage', props.stageEvents, true)],
        ['LaunchpadStage', surface('LaunchpadStage', [], false)],
        ['LaunchpadFrame', surface('LaunchpadFrame', ['ASK'], false)],
      ]),
    [props.stageEvents],
  );
  const traitIndex = React.useMemo<CircuitSurface>(() => ({ byName: surfaces }), [surfaces]);
  const appTraitNames = React.useMemo(() => new Set(surfaces.keys()), [surfaces]);
  useBusIngress(surfaces, traitIndex, props.settle, props.deliver, bus, appTraitNames);
  React.useEffect(() => props.onBus(bus), [bus, props]);
  return null;
}

function Emitter(props: { onBus: (bus: EventBusContextType) => void }) {
  const bus = useEventBus();
  React.useEffect(() => props.onBus(bus), [bus, props]);
  return null;
}

function setup(stageEvents: string[]) {
  const settle = vi.fn<BusDispatch>(() => Promise.resolve());
  const deliver = vi.fn<BusEmitDelivery>(() => Promise.resolve());
  let root: EventBusContextType | undefined;
  let guest: EventBusContextType | undefined;
  render(
    <EventBusProvider debug={false}>
      <Probe stageEvents={stageEvents} settle={settle} deliver={deliver} onBus={(b) => { root = b; }} />
      <TraitScopeProvider orbital="Launchpad" trait="LaunchpadFrame">
        <TraitScopeProvider orbital="Launchpad" trait="LaunchpadStage">
          <TraitScopeProvider orbital="Launchpad" trait="GuestStage">
            <TraitScopeProvider orbital="OrbDesk" trait="OrbConversation" guest>
              <Emitter onBus={(b) => { guest = b; }} />
            </TraitScopeProvider>
          </TraitScopeProvider>
        </TraitScopeProvider>
      </TraitScopeProvider>
    </EventBusProvider>,
  );
  if (root === undefined || guest === undefined) throw new Error('no bus');
  const liveRoot = root;
  const liveGuest = guest;
  const guestClick = () => act(() => { liveGuest.emit('UI:ASK', { text: 'hi' }, {}); });
  const hostClick = () => act(() => { liveRoot.emit('UI:Launchpad.LaunchpadFrame.ASK', { text: 'hi' }, {}); });
  return { settle, deliver, guestClick, hostClick };
}

describe('a guest control inside a host trait', () => {
  it("a guest control's emit reaches only the guest painter's dispatch", async () => {
    const { settle, deliver, guestClick } = setup([]);
    guestClick();
    await Promise.resolve();
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith('GuestStage', 'OrbConversation.ASK', { text: 'hi' }, undefined);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("a guest control's emit is the guest's even when the painting trait declares the same event", async () => {
    const { settle, deliver, guestClick } = setup(['ASK']);
    guestClick();
    await Promise.resolve();
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith('GuestStage', 'OrbConversation.ASK', { text: 'hi' }, undefined);
    expect(deliver).not.toHaveBeenCalled();
  });

  it("a guest control is the guest's even when its trait is named like a host trait", async () => {
    const settle = vi.fn<BusDispatch>(() => Promise.resolve());
    const deliver = vi.fn<BusEmitDelivery>(() => Promise.resolve());
    let guest: EventBusContextType | undefined;
    render(
      <EventBusProvider debug={false}>
        <Probe stageEvents={[]} settle={settle} deliver={deliver} onBus={() => {}} />
        <TraitScopeProvider orbital="Launchpad" trait="GuestStage">
          <TraitScopeProvider orbital="OrbDesk" trait="LaunchpadFrame" guest>
            <Emitter onBus={(b) => { guest = b; }} />
          </TraitScopeProvider>
        </TraitScopeProvider>
      </EventBusProvider>,
    );
    if (guest === undefined) throw new Error('no bus');
    const live = guest;
    act(() => { live.emit('UI:ASK', { text: 'hi' }, {}); });
    await Promise.resolve();
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith('GuestStage', 'LaunchpadFrame.ASK', { text: 'hi' }, undefined);
  });

  it("control: a host control's emit still dispatches its own trait", async () => {
    const { settle, hostClick } = setup([]);
    hostClick();
    await Promise.resolve();
    expect(settle).toHaveBeenCalledTimes(1);
    expect(settle).toHaveBeenCalledWith('LaunchpadFrame', 'ASK', { text: 'hi' }, undefined);
  });

  it("control: a later host emit is not treated as the guest's", async () => {
    const { settle, guestClick, hostClick } = setup([]);
    guestClick();
    hostClick();
    await Promise.resolve();
    expect(settle).toHaveBeenCalledTimes(2);
    expect(settle).toHaveBeenLastCalledWith('LaunchpadFrame', 'ASK', { text: 'hi' }, undefined);
  });
});
