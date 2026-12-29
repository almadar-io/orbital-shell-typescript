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
import { PATTERN_PROP_TYPE_ERROR_TESTID } from '@almadar/core';
import { ENTER_SLOT_CLASS } from '../../src/lib/enter';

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

const PAGE_TRAITS = ["ItemBrowse", "ItemStats"];

function Provide({ store, embedded, traits = PAGE_TRAITS, children }: { store: CircuitStore; embedded?: ReadonlySet<string>; traits?: readonly string[]; children: React.ReactNode }) {
  const source = useAwaitedDrawingSource(store, embedded, traits);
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

  it('sends nothing from its controls; the real drawing mounts fresh and does', async () => {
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
    expect(real).not.toBe(drawn);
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

const main = (drawing: AwaitingTrait['renders'][number]['drawing']) => awaiting([{ trait: 'ItemBrowse', slot: 'main', drawing }]);

async function mounted(extra: { embedded?: ReadonlySet<string>; traits?: readonly string[] } = {}) {
  const store = await setup();
  const held: { manager?: UISlotManager } = {};
  const view = harness(
    <Provide store={store} {...extra}>
      <ManagerGrabber onReady={(m) => { held.manager = m; }} />
      <UISlotComponent slot="main" />
    </Provide>,
  );
  const real = (pattern: string, props: Parameters<UISlotManager['render']>[0]['props']) =>
    act(() => { held.manager?.render({ target: 'main', pattern, props, sourceTrait: 'ItemBrowse' }); });
  return { store, view, held, real };
}

const approvals = () => sent.filter((type) => type.includes('APPROVE')).length;

describe('the awaited drawing is its own instance', () => {
  it('does not replay the slot entry when the real drawing replaces it, whatever its pattern', async () => {
    const { store, real } = await mounted();
    act(() => store.awaiting.begin([MAIN]));
    real('typography', { content: 'Answered' });
    act(() => store.awaiting.end(['ItemBrowse']));
    expect(screen.getByTestId('ui-slot-main')).not.toHaveClass(ENTER_SLOT_CLASS);
  });

  it('control: a later pattern change plays the entry; a data refresh keeps its element', async () => {
    const { real } = await mounted();
    real('button', { label: 'One', action: 'APPROVE' });
    const first = screen.getByRole('button', { name: 'One' });
    real('button', { label: 'Two', action: 'APPROVE' });
    expect(screen.getByRole('button', { name: 'Two' })).toBe(first);
    real('typography', { content: 'Other' });
    expect(screen.getByTestId('ui-slot-main')).toHaveClass(ENTER_SLOT_CLASS);
  });
});

describe('a prop the answer brings', () => {
  it('paints loading lines in an awaited drawing, not the error box', async () => {
    const { store, view } = await mounted();
    act(() => store.awaiting.begin([main({ type: 'accordion', isLoading: true })]));
    expect(screen.queryByTestId(PATTERN_PROP_TYPE_ERROR_TESTID)).toBeNull();
    expect(view.container.querySelector('[data-skeleton]')).not.toBeNull();
  });

  it('control: a real drawing that lacks it still reports the error', async () => {
    const { real } = await mounted();
    real('accordion', { isLoading: true });
    expect(screen.getByTestId(PATTERN_PROP_TYPE_ERROR_TESTID)).toBeInTheDocument();
  });
});

describe('a childless stack', () => {
  it('that is loading paints', async () => {
    const { store, view } = await mounted();
    act(() => store.awaiting.begin([main({ type: 'stack', children: [{ type: 'stack', isLoading: true }] })]));
    expect(view.container.querySelector('[data-skeleton]')).not.toBeNull();
  });

  it('control: that is not loading paints nothing', async () => {
    const { store, view } = await mounted();
    act(() => store.awaiting.begin([main({ type: 'stack', children: [{ type: 'stack' }] })]));
    expect(view.container.querySelectorAll('[data-pattern-type="stack"]')).toHaveLength(1);
  });
});

describe('a live trait frame inside an awaited drawing', () => {
  it('stays usable on the page bus; the drawing around it does not', async () => {
    const { store, held } = await mounted({ embedded: new Set(['ItemStats']) });
    act(() => { held.manager?.updateTraitContent('ItemStats', { pattern: 'button', props: { label: 'Live', action: 'APPROVE' }, slot: 'main', priority: 0 }); });
    act(() => store.awaiting.begin([main({ type: 'stack', children: ['@trait.ItemStats', button('Drawn')] })]));
    const live = screen.getByRole('button', { name: 'Live' });
    expect(live.closest('[inert]')).toBeNull();
    fireEvent.click(live);
    expect(approvals()).toBe(1);
    const drawn = screen.getByRole('button', { name: 'Drawn' });
    expect(drawn.closest('[inert]')).not.toBeNull();
    fireEvent.click(drawn);
    expect(approvals()).toBe(1);
  });
});

describe('a key map', () => {
  const keys = { type: 'stack', keyMap: { ArrowUp: 'APPROVE' }, children: [button('Drawn')] };

  it('does not listen in an awaited drawing', async () => {
    const { store } = await mounted();
    act(() => store.awaiting.begin([main(keys)]));
    expect(fireEvent.keyDown(window, { code: 'ArrowUp' })).toBe(true);
  });

  it('control: listens in the real one', async () => {
    const { real } = await mounted();
    real('stack', { keyMap: keys.keyMap, children: keys.children });
    expect(fireEvent.keyDown(window, { code: 'ArrowUp' })).toBe(false);
    expect(approvals()).toBe(1);
  });
});

describe('a modal node inside an inline drawing', () => {
  const modal = { isOpen: true, title: 'Drawn dialog' };

  it('is not painted while awaited', async () => {
    const { store } = await mounted();
    act(() => store.awaiting.begin([main({ type: 'modal', ...modal })]));
    expect(screen.queryByText('Drawn dialog')).toBeNull();
  });

  it('control: is painted when real', async () => {
    const { real } = await mounted();
    real('modal', modal);
    expect(screen.getByText('Drawn dialog')).toBeInTheDocument();
  });
});

describe('the page on screen', () => {
  it('paints nothing for a trait it does not have', async () => {
    const { store } = await mounted({ traits: ['ItemStats'] });
    act(() => store.awaiting.begin([MAIN]));
    expect(screen.queryByText('Approve')).toBeNull();
  });

  it('control: paints for a trait it has', async () => {
    const { store } = await mounted({ traits: ['ItemBrowse'] });
    act(() => store.awaiting.begin([MAIN]));
    expect(screen.getByText('Approve')).toBeInTheDocument();
  });
});
