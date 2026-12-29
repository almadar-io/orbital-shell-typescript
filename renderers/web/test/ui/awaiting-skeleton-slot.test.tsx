// @vitest-environment jsdom
/**
 * Awaited drawings: while a trait's server round trip is in flight
 * (`store.awaiting`), an EMPTY slot or embedded frame paints the drawing the
 * kernel names for it, inert; content already on screen stays; a portal slot
 * never opens for one; the real drawing takes its place.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import type { AwaitingTrait, OrbitalSchema } from '@almadar/core';
import { memoryTraitDefinitions, programCircuit } from '../../src/lib/circuit-surface';
import { kernelOrbitals } from '../../src/lib/kernel-schema';
import { loadTestKernel, TEST_TYPE_CONTRACT_VERSION } from '../../src/test-support/kernel-engine';
import { createMemoryCircuitStore, type CircuitStore } from '../../src';
import { EventBusProvider, useEventBus } from '../../src/core';
import { UISlotProvider, useUISlots } from '../../src/providers/UISlotContext';
import type { UISlotManager } from '../../src/hooks/useUISlots';
import { AwaitedDrawingContext } from '../../src/providers/AwaitedDrawingContext';
import { useAwaitedDrawingSource } from '../../src/hooks/circuit/useAwaitedDrawingSource';
import { UISlotComponent } from '../../src/components/core/organisms/UISlotRenderer';
import { TraitFrame } from '../../src/components/core/atoms/TraitFrame';

function schema(): OrbitalSchema {
  return {
    typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
    name: 'AwaitApp',
    schemaVersion: 4,
    orbitals: [
      {
        name: 'ItemOrbital',
        entity: { name: 'Item', persistence: 'persistent', fields: [{ name: 'id', type: 'string' }] },
        traits: ['ItemBrowse', 'ItemStats'].map((name) => ({
          name,
          linkedEntity: 'Item',
          stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [], transitions: [] },
        })),
        pages: [],
      },
    ],
  };
}

async function setup(): Promise<CircuitStore> {
  const module = await loadTestKernel();
  const program = schema();
  const kernel = new module.Kernel(new TextEncoder().encode(JSON.stringify({ ...program, orbitals: kernelOrbitals(program.orbitals) })), 'awaited-drawing-test', 'whole');
  const traitIndex = programCircuit(kernel);
  kernel.free();
  return createMemoryCircuitStore(memoryTraitDefinitions(traitIndex));
}

function Provide({ store, embedded, children }: { store: CircuitStore; embedded?: ReadonlySet<string>; children: React.ReactNode }) {
  const source = useAwaitedDrawingSource(store, embedded, undefined);
  return <AwaitedDrawingContext.Provider value={source}>{children}</AwaitedDrawingContext.Provider>;
}

function ManagerGrabber({ onReady }: { onReady: (manager: UISlotManager) => void }): null {
  onReady(useUISlots());
  return null;
}

const sent: string[] = [];
function Listen(): null {
  const bus = useEventBus();
  React.useEffect(() => bus.onAny((event) => { sent.push(event.type); }), [bus]);
  return null;
}

function harness(children: React.ReactNode) {
  sent.length = 0;
  return render(
    <EventBusProvider isolated>
      <Listen />
      <UISlotProvider>{children}</UISlotProvider>
    </EventBusProvider>,
  );
}

const button = (label: string) => ({ type: 'button', label, action: 'APPROVE' });

const awaiting = (renders: AwaitingTrait['renders']): AwaitingTrait => ({ trait: 'ItemBrowse', event: 'INIT', from: 'idle', renders });

const MAIN = awaiting([{ trait: 'ItemBrowse', slot: 'main', drawing: button('Approve') }]);

describe('an awaited drawing', () => {
  it('paints in an empty slot, busy and inert, and goes when the leg ends', async () => {
    const store = await setup();
    harness(<Provide store={store}><UISlotComponent slot="main" /></Provide>);
    expect(screen.getByTestId('ui-slot-main')).toHaveAttribute('data-slot-mode', 'empty');

    act(() => store.awaiting.begin([MAIN]));
    const slot = screen.getByTestId('ui-slot-main');
    expect(slot).toHaveAttribute('data-slot-mode', 'awaiting');
    expect(slot).toHaveAttribute('aria-busy', 'true');
    expect(slot).toHaveAttribute('inert');
    expect(screen.getByText('Approve')).toBeInTheDocument();

    act(() => store.awaiting.end(['ItemBrowse']));
    expect(screen.getByTestId('ui-slot-main')).toHaveAttribute('data-slot-mode', 'empty');
    expect(screen.queryByText('Approve')).toBeNull();
  });

  it('sends nothing from its controls; the real drawing takes the same place and does', async () => {
    const store = await setup();
    let manager!: UISlotManager;
    harness(
      <Provide store={store}>
        <ManagerGrabber onReady={(m) => { manager = m; }} />
        <UISlotComponent slot="main" />
      </Provide>,
    );
    act(() => store.awaiting.begin([MAIN]));
    const drawn = screen.getByRole('button', { name: 'Approve' });
    fireEvent.click(drawn);
    expect(sent.filter((type) => type.includes('APPROVE'))).toEqual([]);

    act(() => {
      manager.render({ target: 'main', pattern: 'button', props: { label: 'Approve', action: 'APPROVE' }, sourceTrait: 'ItemBrowse' });
      store.awaiting.end(['ItemBrowse']);
    });
    const real = screen.getByRole('button', { name: 'Approve' });
    expect(real).toBe(drawn);
    expect(screen.getByTestId('ui-slot-main')).not.toHaveAttribute('inert');
    fireEvent.click(real);
    expect(sent.filter((type) => type.includes('APPROVE')).length).toBeGreaterThan(0);
  });

  it('never replaces content already on screen', async () => {
    const store = await setup();
    let manager!: UISlotManager;
    harness(
      <Provide store={store}>
        <ManagerGrabber onReady={(m) => { manager = m; }} />
        <UISlotComponent slot="main" />
      </Provide>,
    );
    act(() => { manager.render({ target: 'main', pattern: 'typography', props: { content: 'Existing' } }); });
    act(() => store.awaiting.begin([MAIN]));
    expect(screen.getByText('Existing')).toBeInTheDocument();
    expect(screen.queryByText('Approve')).toBeNull();
  });

  it('shows in an embedded trait frame and never claims the top-level slot', async () => {
    const store = await setup();
    harness(
      <Provide store={store} embedded={new Set(['ItemBrowse'])}>
        <UISlotComponent slot="main" />
        <TraitFrame traitName="ItemBrowse" fallback={<span>fb</span>} />
      </Provide>,
    );
    act(() => store.awaiting.begin([MAIN]));
    expect(screen.getByTestId('ui-slot-main')).toHaveAttribute('data-slot-mode', 'empty');
    expect(screen.getByText('Approve')).toBeInTheDocument();
    expect(screen.queryByText('fb')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(sent.filter((type) => type.includes('APPROVE'))).toEqual([]);
  });

  it('never opens a portal slot', async () => {
    const store = await setup();
    harness(<Provide store={store}><UISlotComponent slot="modal" portal /><UISlotComponent slot="drawer" portal /></Provide>);
    act(() => store.awaiting.begin([awaiting([
      { trait: 'ItemBrowse', slot: 'modal', drawing: button('In modal') },
      { trait: 'ItemStats', slot: 'drawer', drawing: button('In drawer') },
    ])]));
    expect(screen.queryByText('In modal')).toBeNull();
    expect(screen.queryByText('In drawer')).toBeNull();
  });

  it('control: no provider shows the fallback and nothing awaited', async () => {
    const store = await setup();
    harness(<><UISlotComponent slot="main" /><TraitFrame traitName="ItemStats" fallback={<span>fb</span>} /></>);
    act(() => store.awaiting.begin([MAIN]));
    expect(screen.getByTestId('ui-slot-main')).toHaveAttribute('data-slot-mode', 'empty');
    expect(screen.getByText('fb')).toBeInTheDocument();
  });
});
