import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { EmittedEvent, EventPayload, EventRequest, EventResponse, OrbitalSchema } from '@almadar/core';
import type { HopBatch } from '@almadar/core/kernel-wire';
import type { EventTransport } from '@almadar/shell-runtime/client/EventTransport';
import type { SchemaLoader } from '@almadar/shell-runtime';
import type { TransitionTap } from '../../../../hooks/circuit/transitionTap';
import { GuestView, type GuestHostDispatch, type GuestLazyAnswer, type GuestPaintEntry } from '../GuestView';
import { EventBusProvider, TraitScopeProvider, useEventBus } from '../../../../core';
import { guestPainterOf } from '../../../../core/lib/guestEmit';
import { blobs, type BlobMarker } from '@almadar/shell-runtime/kernel/blobs';
import { HeldValues } from '@almadar/shell-runtime/kernel/held-values';

const previewHeard: Array<{ orbitalName: string; request: EventRequest; response: EventResponse }> = [];
const previewPushed: Array<{ emitted: EmittedEvent; target: string }> = [];
let previewSubscribed = 0;
let previewOpened = 0;
type FeedFrame =
  | { type: 'dispatch'; orbitalName: string; request: EventRequest; response: EventResponse }
  | { type: 'bus'; event: string; payload?: EmittedEvent['payload']; source?: EmittedEvent['source']; target: string };
let previewSchema: OrbitalSchema | string | undefined;
const schemaShown = (): OrbitalSchema | string | undefined => previewSchema;
let previewLoader: SchemaLoader | undefined;
const loaderGiven = (): SchemaLoader | undefined => previewLoader;
let previewTraced: ((batch: HopBatch) => void) | undefined;
let previewTransition: TransitionTap | undefined;
const tapGiven = (): TransitionTap | undefined => previewTransition;

vi.mock('../../../../preview/OrbPreview', async () => {
  const react = await import('react');
  return {
    OrbPreview: ({ schema, transport, lazyLoader, onTraced, onTransition }: { schema?: OrbitalSchema | string; transport?: EventTransport; lazyLoader?: SchemaLoader; onTraced?: (batch: HopBatch) => void; onTransition?: TransitionTap }) => {
      previewTraced = onTraced;
      previewTransition = onTransition;
      previewLoader = lazyLoader;
      previewSchema = schema;
      react.useEffect(() => {
        const stop = transport?.openFeed?.(undefined, {}, {
          opened: () => { previewOpened += 1; },
          closed: () => undefined,
          frame: (_id, data) => {
            const frame: FeedFrame = JSON.parse(data);
            if (frame.type === 'dispatch') {
              previewHeard.push({ orbitalName: frame.orbitalName, request: frame.request, response: frame.response });
              return;
            }
            const emitted: EmittedEvent = { event: frame.event, ...(frame.payload !== undefined ? { payload: frame.payload } : {}), ...(frame.source !== undefined ? { source: frame.source } : {}) };
            previewPushed.push({ emitted, target: frame.target });
          },
        });
        previewSubscribed += 1;
        return () => { stop?.(); };
      }, [transport]);
      return null;
    },
  };
});

const wrap = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);

describe('GuestView', () => {
  it('paints its children', () => {
    wrap(<GuestView guest="guest-1" source="Counter" deliver="GUEST_CLICK"><span>painted</span></GuestView>);
    expect(screen.getByText('painted')).toBeTruthy();
  });

  it('control: guest, source and deliver are not rendered as text or attributes', () => {
    const { container } = wrap(<GuestView guest="guest-77" source="TraitSrc" deliver="GUEST_CLICK"><span>x</span></GuestView>);
    const html = container.innerHTML;
    for (const v of ['guest-77', 'TraitSrc', 'GUEST_CLICK']) expect(html).not.toContain(v);
  });
});

describe('GuestView embedded paints', () => {
  it('seeds a scoped slot manager with the guest paints', async () => {
    const { UISlotContext } = await import('../../../../providers/UISlotContext');
    const Probe = () => {
      const slots = React.useContext(UISlotContext);
      const [seen, setSeen] = React.useState('none');
      React.useEffect(() => setSeen(slots?.getTraitContent('Child')?.pattern ?? 'missing'), [slots]);
      return <span>{`seen:${seen}`}</span>;
    };
    wrap(
      <GuestView
        guest="guest-1"
        source="Root"
        deliver="GUEST_CLICK"
        paints={[{ slot: 'main', trait: 'Child', embedded: true, content: { type: 'typography', content: 'child' } }]}
      >
        <Probe />
      </GuestView>,
    );
    expect(screen.getByText('seen:typography')).toBeTruthy();
  });
});

describe('GuestView routes an embedded trait\'s portal paint to its slot', () => {
  const mapPaints = (): GuestPaintEntry[] => [
    { slot: 'main', trait: 'Map', embedded: true, content: { type: 'typography', content: 'map failed' } },
    { slot: 'toast', trait: 'Map', embedded: true, content: { type: 'alert', variant: 'error', message: 'map toast' } },
  ];

  it('keeps the inline paint in the trait frame, shows the toast in its slot, and settles on an identical repaint', async () => {
    const { UISlotContext } = await import('../../../../providers/UISlotContext');
    const notified: string[] = [];
    const Probe = () => {
      const slots = React.useContext(UISlotContext);
      React.useEffect(() => slots?.subscribeTrait('Map', (content) => notified.push(content?.pattern ?? 'null')), [slots]);
      return <span>{`frame:${slots?.getTraitContent('Map')?.pattern ?? 'missing'}`}</span>;
    };
    const view = (paints: ReturnType<typeof mapPaints>) => (
      <EventBusProvider debug={false}>
        <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" paints={paints}><Probe /></GuestView>
      </EventBusProvider>
    );
    const { container, rerender } = render(view(mapPaints()));
    rerender(view(mapPaints()));
    expect(container.textContent).toContain('frame:typography');
    expect(container.textContent).toContain('map toast');
    notified.length = 0;
    rerender(view(mapPaints()));
    expect(notified).toEqual([]);
  });

  it('edge: an embedded trait that paints only a toast leaves its frame empty', async () => {
    const { UISlotContext } = await import('../../../../providers/UISlotContext');
    const Probe = () => {
      const slots = React.useContext(UISlotContext);
      return <span>{`frame:${slots?.getTraitContent('Map')?.pattern ?? 'missing'}`}</span>;
    };
    const { container } = wrap(
      <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" paints={[mapPaints()[1]]}><Probe /></GuestView>,
    );
    expect(container.textContent).toContain('map toast');
    expect(container.textContent).toContain('frame:missing');
  });
});

describe('GuestView keeps the guest inside its frame', () => {
  it('renders a slot the guest paints besides main inside the view, never the host portal root', () => {
    const { container } = wrap(
      <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" paints={[{ slot: 'modal', trait: 'Dialog', embedded: false, content: { type: 'typography', content: 'guest dialog' } }]}>
        <span>page</span>
      </GuestView>,
    );
    expect(container.textContent).toContain('guest dialog');
    expect(document.getElementById('ui-slot-portal-root')?.textContent ?? '').not.toContain('guest dialog');
  });

  it("a guest dialog's close is known as the guest's, so its opener hands it to the painter", async () => {
    const heard: Array<{ type: string; painter?: string }> = [];
    const Listen = (): null => {
      const bus = useEventBus();
      React.useEffect(() => bus.onAny?.((event) => { heard.push({ type: event.type, painter: guestPainterOf(event.source) }); }), [bus]);
      return null;
    };
    wrap(
      <TraitScopeProvider orbital="Host" trait="Opener">
        <Listen />
        <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" paints={[{ slot: 'modal', trait: 'Dialog', embedded: false, content: { type: 'typography', content: 'guest dialog' } }]}>
          <span>page</span>
        </GuestView>
      </TraitScopeProvider>,
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(heard).toContainEqual({ type: 'UI:Host.Opener.CLOSE', painter: 'Dialog' }));
  });

  it('control: the main paint shows once, from children', () => {
    const { container } = wrap(
      <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" paints={[{ slot: 'main', trait: 'Root', embedded: false, content: { type: 'typography', content: 'root paint' } }]}>
        <span>page</span>
      </GuestView>,
    );
    expect(screen.getAllByText('page')).toHaveLength(1);
    expect(container.textContent).not.toContain('root paint');
  });
});

describe('GuestView keeps a toast on its own clock and its overlays inside the frame', () => {
  const toast = { slot: 'toast' as const, trait: 'Modal', embedded: false, content: { type: 'alert', message: 'Cancelled' } };
  const page = { slot: 'main' as const, trait: 'Root', embedded: false, content: { type: 'typography', content: 'page' } };

  it('a toast that leaves the paints is not torn down with them', async () => {
    const view = (paints: typeof toast[] | Array<typeof page | typeof toast>) => (
      <EventBusProvider debug={false}><GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" paints={paints}><span>root</span></GuestView></EventBusProvider>
    );
    const { container, rerender } = render(view([page, toast]));
    await waitFor(() => expect(container.textContent).toContain('Cancelled'));
    rerender(view([page]));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container.textContent).toContain('Cancelled');
  });

  it('the frame is the containing block of anything the guest fixes in place', () => {
    const { container } = wrap(<GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK"><span>x</span></GuestView>);
    const frame = container.querySelector<HTMLElement>('[data-guest-frame]');
    expect(frame?.style.contain).toBe('layout');
  });

  it('control: the frame that scrolls sits inside it, so a fixed button stays put', () => {
    const { container } = wrap(<GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK"><span>x</span></GuestView>);
    const frame = container.querySelector<HTMLElement>('[data-guest-frame]');
    expect(frame?.className).not.toContain('overflow-auto');
    expect(frame?.querySelector('.overflow-auto')).not.toBeNull();
  });
});

describe('GuestView navigation', () => {
  const seen: Array<{ type: string; payload: unknown }> = [];
  const Listen = () => {
    const bus = useEventBus();
    React.useEffect(() => bus.onAny?.((e) => { seen.push({ type: e.type, payload: e.payload }); }), [bus]);
    return null;
  };
  const renderLinks = (navigate?: string) => {
    seen.length = 0;
    return wrap(
      <MemoryRouter initialEntries={['/catalog']}>
        <Listen />
        <GuestView guest="guest-9" source="Root" deliver="GUEST_CLICK" navigate={navigate}>
          <a href="/pages">pages</a>
          <a href="https://example.com/x">external</a>
        </GuestView>
      </MemoryRouter>,
    );
  };

  it('an in-app link inside the guest emits navigate with the guest and route', () => {
    renderLinks('GUEST_ROUTE');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    screen.getByText('pages').dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(seen.filter((e) => e.type === 'UI:GUEST_ROUTE').map((e) => e.payload)).toEqual([{ guest: 'guest-9', route: '/pages' }]);
  });

  it('control: an external link emits no navigate and opens a new tab instead of the host page', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderLinks('GUEST_ROUTE');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    screen.getByText('external').dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith('https://example.com/x', '_blank', 'noopener,noreferrer');
    expect(seen.some((e) => e.type === 'UI:GUEST_ROUTE')).toBe(false);
    open.mockRestore();
  });

  it('edge: without a navigate event an in-app link still never navigates the host', () => {
    renderLinks(undefined);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    screen.getByText('pages').dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(seen.some((e) => e.type.startsWith('UI:GUEST'))).toBe(false);
  });
});

describe('GuestView route', () => {
  it('the guest\'s route is the current page path of everything it paints, not the host router\'s', async () => {
    const { useCurrentPagePath } = await import('../../../../providers/CurrentPagePathContext');
    const Probe = () => <span>{`at:${useCurrentPagePath() ?? 'none'}`}</span>;
    render(
      <MemoryRouter initialEntries={['/']}>
        <EventBusProvider debug={false}>
          <GuestView guest="guest-1" source="T" deliver="GUEST_CLICK" route="/people"><Probe /></GuestView>
        </EventBusProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('at:/people')).toBeTruthy();
  });

  it('control: with no route the host\'s current page path stands', async () => {
    const { useCurrentPagePath, CurrentPagePathProvider } = await import('../../../../providers/CurrentPagePathContext');
    const Probe = () => <span>{`at:${useCurrentPagePath() ?? 'none'}`}</span>;
    render(
      <EventBusProvider debug={false}>
        <CurrentPagePathProvider value="/host">
          <GuestView guest="guest-1" source="T" deliver="GUEST_CLICK"><Probe /></GuestView>
        </CurrentPagePathProvider>
      </EventBusProvider>,
    );
    expect(await screen.findByText('at:/host')).toBeTruthy();
  });
});

describe('GuestView scopes each guest paint to its painter', () => {
  const keys: string[] = [];
  const Listen = () => {
    const bus = useEventBus();
    React.useEffect(() => bus.onAny?.((e) => { keys.push(e.type); }), [bus]);
    return null;
  };
  const Click = () => {
    const bus = useEventBus();
    return <button onClick={() => bus.emit('UI:CREATE', {})}>add</button>;
  };

  it('a control in the page-root paint emits under the guest trait that drew it', () => {
    keys.length = 0;
    wrap(
      <>
        <Listen />
        <GuestView guest="guest-1" source="BudgetLayout" deliver="GUEST_CLICK" paints={[{ slot: 'main', trait: 'BudgetLayout', orbital: 'Budgets', embedded: false, content: null }]}>
          <Click />
        </GuestView>
      </>,
    );
    screen.getByText('add').click();
    expect(keys).toContain('UI:Budgets.BudgetLayout.CREATE');
  });

  it('control: a paint whose orbital the guest did not name is not scoped', () => {
    keys.length = 0;
    wrap(
      <>
        <Listen />
        <GuestView guest="guest-1" source="BudgetLayout" deliver="GUEST_CLICK" paints={[{ slot: 'main', trait: 'BudgetLayout', embedded: false, content: null }]}>
          <Click />
        </GuestView>
      </>,
    );
    screen.getByText('add').click();
    expect(keys.some((key) => key.includes('BudgetLayout'))).toBe(false);
  });
});

describe('GuestView scopes each page root to its own trait', () => {
  const keys: string[] = [];
  const Listen = () => {
    const bus = useEventBus();
    React.useEffect(() => bus.onAny?.((e) => { keys.push(e.type); }), [bus]);
    return null;
  };
  const Click = ({ label }: { label: string }) => {
    const bus = useEventBus();
    return <button onClick={() => bus.emit('UI:CREATE', {})}>{label}</button>;
  };
  const paints = [
    { slot: 'main' as const, trait: 'BudgetList', orbital: 'Budgets', embedded: false, content: null },
    { slot: 'main' as const, trait: 'PledgeList', orbital: 'Pledges', embedded: false, content: null },
  ];
  const view = (roots?: string[]) => wrap(
    <>
      <Listen />
      <GuestView guest="guest-1" source="BudgetList" roots={roots} deliver="GUEST_CLICK" paints={paints}>
        <Click label="first" />
        <Click label="second" />
      </GuestView>
    </>,
  );

  it('a control in the second root emits under the trait that drew it', () => {
    keys.length = 0;
    view(['BudgetList', 'PledgeList']);
    screen.getByText('second').click();
    expect(keys).toContain('UI:Pledges.PledgeList.CREATE');
    expect(keys.some((key) => key.includes('BudgetList'))).toBe(false);
  });

  it('control: the first root still emits under its own trait', () => {
    keys.length = 0;
    view(['BudgetList', 'PledgeList']);
    screen.getByText('first').click();
    expect(keys).toContain('UI:Budgets.BudgetList.CREATE');
    expect(keys.some((key) => key.includes('PledgeList'))).toBe(false);
  });

  it('edge: roots that do not name every child scope none of them', () => {
    keys.length = 0;
    view(['BudgetList']);
    screen.getByText('second').click();
    expect(keys.some((key) => key.includes('BudgetList') || key.includes('PledgeList'))).toBe(false);
  });

  it('edge: a root whose orbital the guest did not name is left unscoped while its sibling is scoped', () => {
    keys.length = 0;
    wrap(
      <>
        <Listen />
        <GuestView guest="guest-1" source="BudgetList" roots={['BudgetList', 'PledgeList']} deliver="GUEST_CLICK" paints={[paints[0], { slot: 'main', trait: 'PledgeList', embedded: false, content: null }]}>
          <Click label="first" />
          <Click label="second" />
        </GuestView>
      </>,
    );
    screen.getByText('second').click();
    screen.getByText('first').click();
    expect(keys.some((key) => key.includes('PledgeList'))).toBe(false);
    expect(keys).toContain('UI:Budgets.BudgetList.CREATE');
  });
});

describe('GuestView clears what the guest stopped painting', () => {
  const dialog = { slot: 'modal' as const, trait: 'Create', embedded: false, content: { type: 'typography', content: 'the form' } };
  const page = { slot: 'main' as const, trait: 'Root', embedded: false, content: { type: 'typography', content: 'page' } };

  it('a modal paint that leaves the paints is cleared from the view', async () => {
    const { container, rerender } = wrap(<GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" paints={[page, dialog]}><span>root</span></GuestView>);
    expect(container.textContent).toContain('the form');
    rerender(<EventBusProvider debug={false}><GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" paints={[page]}><span>root</span></GuestView></EventBusProvider>);
    await waitFor(() => expect(container.textContent).not.toContain('the form'));
  });

  it('control: a paint still held stays', () => {
    const { container, rerender } = wrap(<GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" paints={[page, dialog]}><span>root</span></GuestView>);
    rerender(<EventBusProvider debug={false}><GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" paints={[page, dialog]}><span>root</span></GuestView></EventBusProvider>);
    expect(container.textContent).toContain('the form');
  });
});

describe('GuestView theme', () => {
  const taif = { name: 'taif', tokens: { colors: { primary: '#0e7c7b' } } };

  it('paints the guest inside its own inline theme', () => {
    const { container } = wrap(<GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" theme={taif}><span>painted</span></GuestView>);
    const scope = container.querySelector('[data-orbital-theme="taif"]');
    expect(scope).not.toBeNull();
    expect(scope?.getAttribute('style')).toContain('--color-primary: #0e7c7b');
    expect(scope?.contains(screen.getByText('painted'))).toBe(true);
  });

  it('paints the guest inside its own registry theme', () => {
    const { container } = wrap(<GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" theme="arabesque-light"><span>painted</span></GuestView>);
    expect(container.querySelector('[data-theme="arabesque-light"]')?.contains(screen.getByText('painted'))).toBe(true);
  });

  it("the host's pick replaces the guest's theme", () => {
    const { container } = wrap(<GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" theme={taif} themeOverride="arabesque-dark"><span>painted</span></GuestView>);
    expect(container.querySelector('[data-theme="arabesque-dark"]')?.contains(screen.getByText('painted'))).toBe(true);
    expect(container.querySelector('[data-orbital-theme]')).toBeNull();
  });

  it('control: a guest that declares no theme gets no theme scope', () => {
    const { container } = wrap(<GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK"><span>painted</span></GuestView>);
    expect(container.querySelector('[data-orbital-theme]')).toBeNull();
    expect(container.querySelector('[data-theme]')).toBeNull();
  });
});

describe('GuestView folds the host-run dispatches of a split guest', () => {
  const program = JSON.stringify({ name: 'Guest', orbitals: [] });
  const dispatch = (seq: number): GuestHostDispatch => ({
    kind: 'dispatch',
    target: 'origin',
    clientId: 'tab-1',
    orbitalName: 'Orb',
    request: { event: 'DONE', payload: { n: seq } },
    response: { success: true, transitioned: true, states: {}, emittedEvents: [] },
    seq,
  });
  const taken: Array<{ guest: string; seq: number }> = [];
  const Listen = () => {
    const bus = useEventBus();
    React.useEffect(() => bus.onAny?.((e) => {
      if (e.type === 'UI:GUEST_DISPATCHES_TAKEN') taken.push({ guest: e.payload?.guest as string, seq: e.payload?.seq as number });
    }), [bus]);
    return null;
  };
  const view = (hostDispatches?: ReadonlyArray<GuestHostDispatch>) => (
    <EventBusProvider debug={false}>
      <Listen />
      <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" program={program} leg="GUEST_LEG_SENT" hostDispatches={hostDispatches} dispatchesTaken="GUEST_DISPATCHES_TAKEN">
        <span>x</span>
      </GuestView>
    </EventBusProvider>
  );
  const mounted = async (hostDispatches?: ReadonlyArray<GuestHostDispatch>) => {
    previewHeard.length = 0;
    previewPushed.length = 0;
    previewSubscribed = 0;
    taken.length = 0;
    const out = render(view(hostDispatches));
    await waitFor(() => expect(previewSubscribed).toBeGreaterThan(0));
    return out;
  };

  it('tells the guest kernel its feed is opened', async () => {
    previewOpened = 0;
    await mounted([]);
    await waitFor(() => expect(previewOpened).toBe(1));
  });

  it('posts a dispatch to the guest kernel once and reports the seq it folded', async () => {
    const { rerender } = await mounted([]);
    rerender(view([dispatch(1)]));
    await waitFor(() => expect(previewHeard).toHaveLength(1));
    expect(previewHeard[0].orbitalName).toBe('Orb');
    expect(previewHeard[0].request).toEqual(dispatch(1).request);
    rerender(view([dispatch(1)]));
    expect(previewHeard).toHaveLength(1);
    expect(taken).toEqual([{ guest: 'guest-1', seq: 1 }]);
  });

  it('a later dispatch folds on its own, the earlier one is not posted again', async () => {
    const { rerender } = await mounted([]);
    rerender(view([dispatch(1)]));
    await waitFor(() => expect(previewHeard).toHaveLength(1));
    rerender(view([dispatch(1), dispatch(2)]));
    await waitFor(() => expect(previewHeard).toHaveLength(2));
    expect(previewHeard[1].request).toEqual(dispatch(2).request);
    expect(taken.map((t) => t.seq)).toEqual([1, 2]);
  });

  it('control: a dispatch that is not a request and a response is not posted, and is still taken', async () => {
    const { rerender } = await mounted([]);
    rerender(view([{ ...dispatch(1), request: { event: 5 } }]));
    await waitFor(() => expect(taken).toEqual([{ guest: 'guest-1', seq: 1 }]));
    expect(previewHeard).toHaveLength(0);
  });

  const push = (seq: number, target: 'origin' | 'peers'): GuestHostDispatch => ({
    kind: 'push',
    clientId: 'tab-1',
    target,
    emitted: { event: 'BUILD_COMPLETE', payload: { n: seq }, source: { orbital: 'Orb' } },
    seq,
  });

  it('posts a pushed emit as a push with its target once and reports its seq', async () => {
    const { rerender } = await mounted([]);
    rerender(view([push(1, 'peers')]));
    await waitFor(() => expect(previewPushed).toHaveLength(1));
    expect(previewPushed[0]).toEqual({ emitted: push(1, 'peers').emitted, target: 'peers' });
    rerender(view([push(1, 'peers')]));
    expect(previewPushed).toHaveLength(1);
    expect(previewHeard).toHaveLength(0);
    expect(taken).toEqual([{ guest: 'guest-1', seq: 1 }]);
  });

  it('a push to the origin keeps its target', async () => {
    const { rerender } = await mounted([]);
    rerender(view([push(1, 'origin')]));
    await waitFor(() => expect(previewPushed).toHaveLength(1));
    expect(previewPushed[0].target).toBe('origin');
  });

  it('a dispatch and a push in one batch each reach their own listener', async () => {
    const { rerender } = await mounted([]);
    rerender(view([dispatch(1), push(2, 'origin')]));
    await waitFor(() => expect(previewPushed).toHaveLength(1));
    expect(previewHeard).toHaveLength(1);
    expect(taken.map((t) => t.seq)).toEqual([2]);
  });

  it('control: a push whose emitted event is malformed is not posted, and is still taken', async () => {
    const { rerender } = await mounted([]);
    rerender(view([{ ...push(1, 'peers'), emitted: { event: 5 } }]));
    await waitFor(() => expect(taken).toEqual([{ guest: 'guest-1', seq: 1 }]));
    expect(previewPushed).toHaveLength(0);
    expect(previewHeard).toHaveLength(0);
  });

  it('control: a dispatch posts no push', async () => {
    const { rerender } = await mounted([]);
    rerender(view([dispatch(1)]));
    await waitFor(() => expect(previewHeard).toHaveLength(1));
    expect(previewPushed).toHaveLength(0);
  });

  it('control: with no dispatches nothing is posted and nothing is reported', async () => {
    const { rerender } = await mounted([]);
    rerender(view([]));
    rerender(view(undefined));
    expect(previewHeard).toHaveLength(0);
    expect(taken).toHaveLength(0);
  });
});

describe('GuestView forwards a split guest\'s traced hops', () => {
  const program = JSON.stringify({ name: 'Guest', orbitals: [] });
  const batch: HopBatch = JSON.parse('{"type":"trace","hops":[{"seq":1},{"seq":2}]}');
  const emitted: Array<{ type: string; payload?: EventPayload }> = [];
  const Listen = () => {
    const bus = useEventBus();
    React.useEffect(() => bus.onAny?.((e) => { emitted.push({ type: e.type, payload: e.payload }); }), [bus]);
    return null;
  };
  const mounted = async (traced?: string) => {
    previewTraced = undefined;
    emitted.length = 0;
    wrap(
      <>
        <Listen />
        <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" program={program} leg="GUEST_LEG_SENT" traced={traced}><span>x</span></GuestView>
      </>,
    );
    await waitFor(() => expect(previewTraced).toBeDefined());
  };

  it('emits one traced event per batch with the hops unchanged', async () => {
    await mounted('GUEST_TRACED');
    previewTraced?.(batch);
    expect(emitted).toEqual([{ type: 'UI:GUEST_TRACED', payload: { guest: 'guest-1', hops: batch.hops } }]);
  });

  it('control: with no traced event nothing is emitted', async () => {
    await mounted();
    previewTraced?.(batch);
    expect(emitted).toEqual([]);
  });
});

describe('GuestView reports a split guest\'s moves with the arm that ran', () => {
  const program = JSON.stringify({ name: 'Guest', orbitals: [] });
  const emitted: Array<{ type: string; payload?: EventPayload }> = [];
  const Listen = () => {
    const bus = useEventBus();
    React.useEffect(() => bus.onAny?.((e) => { emitted.push({ type: e.type, payload: e.payload }); }), [bus]);
    return null;
  };
  const moved = async (firedArm?: number) => {
    previewTransition = undefined;
    emitted.length = 0;
    wrap(
      <>
        <Listen />
        <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" program={program} leg="GUEST_LEG_SENT" moved="GUEST_VIEW_MOVED"><span>x</span></GuestView>
      </>,
    );
    await waitFor(() => expect(tapGiven()).toBeDefined());
    tapGiven()?.({ traitName: 'Ghoul', from: 'coming', to: 'coming', event: 'TIMEOUT', openedBy: 'wake', effects: [], ...(firedArm !== undefined ? { firedArm } : {}) });
    await waitFor(() => expect(emitted).toHaveLength(1));
    return emitted[0];
  };
  const move = { trait: 'Ghoul', event: 'TIMEOUT', from: 'coming', to: 'coming' };

  it('two rules on the same event and states are told apart by their arm', async () => {
    expect(await moved(1)).toEqual({ type: 'UI:GUEST_VIEW_MOVED', payload: { guest: 'guest-1', moves: [{ ...move, fired: true, arm: 1 }], input: false } });
  });

  it('edge: the first arm is reported as 0', async () => {
    expect(await moved(0)).toEqual({ type: 'UI:GUEST_VIEW_MOVED', payload: { guest: 'guest-1', moves: [{ ...move, fired: true, arm: 0 }], input: false } });
  });

  it('control: a step no rule took names no arm', async () => {
    expect(await moved()).toEqual({ type: 'UI:GUEST_VIEW_MOVED', payload: { guest: 'guest-1', moves: [{ ...move, fired: false }], input: false } });
  });
});

describe('GuestView asks for a split guest\'s lazy page when its route needs it', () => {
  const program = JSON.stringify({ name: 'Guest', orbitals: [] });
  const late: OrbitalSchema = { name: 'Late', orbitals: [{ name: 'Late', entity: { name: 'LateRow', fields: [] }, traits: [], pages: [] }] };
  const heard: Array<{ type: string; payload: Record<string, unknown> | undefined }> = [];
  const Listen = () => {
    const bus = useEventBus();
    React.useEffect(() => bus.onAny?.((e) => {
      if (e.type === 'UI:GUEST_LAZY' || e.type === 'UI:GUEST_LAZY_TAKEN') heard.push({ type: e.type, payload: e.payload });
    }), [bus]);
    return null;
  };
  const view = (lazyAnswers?: ReadonlyArray<GuestLazyAnswer>, lazy: string | null = 'GUEST_LAZY') => (
    <EventBusProvider debug={false}>
      <Listen />
      <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" program={program} leg="GUEST_LEG_SENT" lazy={lazy ?? undefined} lazyTaken="GUEST_LAZY_TAKEN" lazyAnswers={lazyAnswers}>
        <span>x</span>
      </GuestView>
    </EventBusProvider>
  );
  const mounted = async (lazy: string | null = 'GUEST_LAZY') => {
    heard.length = 0;
    previewSubscribed = 0;
    previewLoader = undefined;
    const out = render(view([], lazy));
    await waitFor(() => expect(previewSubscribed).toBeGreaterThan(0));
    return out;
  };

  it('asks the opener for the page by its file and loads it from the answer the opener hands back', async () => {
    const { rerender } = await mounted();
    const loading = previewLoader?.load('lazy/Late.orb');
    expect(heard).toEqual([{ type: 'UI:GUEST_LAZY', payload: { guest: 'guest-1', file: 'lazy/Late.orb' } }]);
    rerender(view([{ file: 'lazy/Late.orb', program: late }]));
    const loaded = await loading;
    expect(loaded?.success && loaded.data.schema.name).toBe('Late');
    await waitFor(() => expect(heard).toContainEqual({ type: 'UI:GUEST_LAZY_TAKEN', payload: { guest: 'guest-1', file: 'lazy/Late.orb' } }));
  });

  it('control: a refused page fails its load with the guest\'s reason', async () => {
    const { rerender } = await mounted();
    const loading = previewLoader?.load('lazy/Gone.orb');
    rerender(view([{ file: 'lazy/Gone.orb', error: 'program/lazy: the guest carries no lazy program `lazy/Gone.orb`' }]));
    const loaded = await loading;
    expect(loaded?.success).toBe(false);
    expect(loaded !== undefined && !loaded.success && loaded.error).toContain('lazy/Gone.orb');
  });

  it('edge: without a lazy event the view has no lazy loader, so it asks for nothing', async () => {
    await mounted(null);
    expect(previewLoader).toBeUndefined();
  });
});

describe('GuestView reads a lazy page\'s program its paint names after the kernel let go of it (EXEC-DIST-16b)', () => {
  const framed = (head: string, blob: string): Uint8Array => {
    const parts = [head, blob].map((part) => new TextEncoder().encode(part));
    const body = new Uint8Array(parts.reduce((n, part) => n + 4 + part.length, 0));
    let at = 0;
    for (const part of parts) {
      new DataView(body.buffer).setUint32(at, part.length, true);
      body.set(part, at + 4);
      at += 4 + part.length;
    }
    return body;
  };
  /** A program handed as a blob, then named in a paint the kernel answers. */
  const painted = (name: string): { program: BlobMarker; id: number } => {
    const { handed: [id] } = blobs.readFramed(framed('{"program":{"$blob":0}}', JSON.stringify({ name, orbitals: [] })));
    return { id, program: new HeldValues(undefined, blobs).read<{ program: BlobMarker }>(JSON.stringify({ program: { $blob: id } })).program };
  };
  const shown = async (program: BlobMarker): Promise<string | undefined> => {
    previewLoader = undefined;
    const view = (lazyAnswers: GuestLazyAnswer[]) => <EventBusProvider debug={false}><GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" program={JSON.stringify({ name: 'Guest', orbitals: [] })} leg="GUEST_LEG_SENT" lazy="GUEST_LAZY_SENT" lazyTaken="GUEST_LAZY_TAKEN" lazyAnswers={lazyAnswers}><span>x</span></GuestView></EventBusProvider>;
    const { rerender } = render(view([]));
    await waitFor(() => expect(previewLoader).toBeDefined());
    const loading = loaderGiven()?.load('lazy/Late.orb');
    rerender(view([{ file: 'lazy/Late.orb', program }]));
    const loaded = await loading;
    return loaded?.success ? loaded.data.schema.name : undefined;
  };

  it('a second change that lands before the first one is drawn leaves the first one readable', async () => {
    const first = painted('First');
    blobs.release(JSON.stringify([first.id]));
    expect(await shown(first.program)).toBe('First');
    expect(blobs.size).toBe(0);
  });

  it("the guest's own client program text, handed as a blob, is given to the preview as that text", async () => {
    const text = JSON.stringify({ name: 'Guest', orbitals: [] });
    const { handed: [id] } = blobs.readFramed(framed('{"program":{"$blob":0}}', JSON.stringify(text)));
    const { program } = new HeldValues(undefined, blobs).read<{ program: BlobMarker }>(JSON.stringify({ program: { $blob: id } }));
    previewSchema = undefined;
    wrap(<GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" program={program} leg="GUEST_LEG_SENT"><span>x</span></GuestView>);
    await waitFor(() => expect(previewSchema).toBeDefined());
    expect(schemaShown()).toBe(text);
    blobs.release(JSON.stringify([id]));
  });

  it('control: a program the kernel still holds is shown', async () => {
    const { program, id } = painted('Held');
    expect(await shown(program)).toBe('Held');
    blobs.release(JSON.stringify([id]));
  });
});

describe("GuestView theme font preload", () => {
  const preloads = () => Array.from(document.head.querySelectorAll('link[rel="preload"][as="fetch"]'), (el) => el.getAttribute('href'));
  const view = (bodyFile?: string) => (
    <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" theme={{ name: 'guest-theme', tokens: { typeScale: bodyFile === undefined ? {} : { bodyFile } } }}>
      <span>x</span>
    </GuestView>
  );

  it('control: a theme naming no font file preloads nothing', () => {
    const before = preloads();
    wrap(view());
    expect(preloads()).toEqual(before);
  });

  it("asks for the guest theme's font file as soon as the theme is known, once", () => {
    const file = 'https://fonts.test/GuestBody.ttf';
    wrap(view(file));
    wrap(view(file));
    expect(preloads().filter((href) => href === file)).toHaveLength(1);
  });

  // jsdom's custom-property cascade is not the browser's: the probe's computed style is modelled here. A key's own
  // block wins; otherwise the probe inherits the root's file unless its parent unsets it.
  const registryView = (key: string, root: string, block?: string) => {
    const real = window.getComputedStyle.bind(window);
    const spy = vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      if (el.getAttribute('data-theme') !== key) return real(el, pseudo);
      const unset = el.parentElement?.style.getPropertyValue('--font-file-body') === 'initial';
      const style = document.createElement('div').style;
      style.setProperty('--font-file-body', block ?? (unset ? '' : root));
      return style;
    });
    wrap(
      <GuestView guest="guest-1" source="Root" deliver="GUEST_CLICK" theme={key}>
        <span>x</span>
      </GuestView>,
    );
    spy.mockRestore();
  };

  it('preloads nothing for a registry key with no theme block of its own', () => {
    const root = 'https://fonts.test/HostBody.ttf';
    registryView('probe-without-block', root);
    expect(preloads()).not.toContain(root);
  });

  it("control: a registry key's own block names the file preloaded", () => {
    const block = 'https://fonts.test/BlockBody.ttf';
    registryView('probe-with-block', 'https://fonts.test/HostBody.ttf', block);
    expect(preloads()).toContain(block);
  });
});
