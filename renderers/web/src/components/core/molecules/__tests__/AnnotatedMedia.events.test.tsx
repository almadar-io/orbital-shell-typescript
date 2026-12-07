import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import type { EventPayload } from '@almadar/core';
import { EventBusProvider, useEventBus } from '../../../../core';
import { AnnotatedMedia } from '../AnnotatedMedia';

type Seen = { name: string; payload: EventPayload }[];

function Recorder({ into }: { into: Seen }): null {
  const { on } = useEventBus();
  React.useEffect(() => {
    const offs = ['UI:PLACE', 'UI:PICK', 'UI:SELECTED', 'UI:CLOSE'].map((name) => on(name, (e) => { into.push({ name, payload: e.payload ?? {} }); }));
    return () => offs.forEach((off) => off());
  }, [on, into]);
  return null;
}

function mount(node: React.ReactNode, seen: Seen) {
  return render(<EventBusProvider debug={false}><Recorder into={seen} />{node}</EventBusProvider>);
}

function sizeRegion(): HTMLElement {
  const region = screen.getByRole('region');
  region.getBoundingClientRect = () => ({ left: 100, top: 50, width: 400, height: 200, right: 500, bottom: 250, x: 100, y: 50, toJSON: () => ({}) });
  return region;
}

afterEach(cleanup);

describe('AnnotatedMedia (image)', () => {
  it('a click on the media places a pin at the clicked spot, as percentages', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia src="/design.png" placeEvent="PLACE" pinSelectEvent="PICK" />, seen);
    fireEvent.click(sizeRegion(), { clientX: 200, clientY: 100 });
    expect(seen).toEqual([{ name: 'UI:PLACE', payload: { x: 25, y: 25, time: 0 } }]);
  });

  it('control: with placing off a click places nothing', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia src="/design.png" placing={false} placeEvent="PLACE" />, seen);
    fireEvent.click(sizeRegion(), { clientX: 200, clientY: 100 });
    expect(seen).toEqual([]);
  });

  it('draws pins numbered in order and a pin click selects it without placing a new one', () => {
    const seen: Seen = [];
    mount(
      <AnnotatedMedia
        src="/design.png"
        placeEvent="PLACE"
        pinSelectEvent="PICK"
        pins={[{ id: 'a', x: 10, y: 20, label: 'Logo too small' }, { id: 'b', x: 60, y: 40, resolved: true }]}
      />,
      seen,
    );
    sizeRegion();
    expect(screen.getByRole('button', { name: 'Logo too small' }).textContent).toBe('1');
    fireEvent.click(screen.getByRole('button', { name: '2' }));
    expect(seen).toEqual([{ name: 'UI:PICK', payload: { id: 'b' } }]);
  });

  it('while placing, existing pins and their checkboxes let the click through so a new pin lands on a pinned spot', () => {
    mount(<AnnotatedMedia src="/design.png" placeEvent="PLACE" selectable pins={[{ id: 'a', x: 10, y: 20 }]} />, []);
    expect(screen.getByRole('button', { name: '1' }).className).toContain('pointer-events-none');
    expect(screen.getByRole('checkbox').className).toContain('pointer-events-none');
  });

  it('control: with placing off the pins take clicks', () => {
    mount(<AnnotatedMedia src="/design.png" placing={false} placeEvent="PLACE" selectable pins={[{ id: 'a', x: 10, y: 20 }]} />, []);
    expect(screen.getByRole('button', { name: '1' }).className).not.toContain('pointer-events-none');
    expect(screen.getByRole('checkbox').className).not.toContain('pointer-events-none');
  });

  it('control: a pin with no position is not drawn on the media', () => {
    mount(<AnnotatedMedia src="/design.png" pins={[{ id: 'a', time: 3 }]} />, []);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('AnnotatedMedia (content)', () => {
  it('renders the wrapped content', () => {
    mount(<AnnotatedMedia mediaType="content" placing={false}><button type="button">Live</button></AnnotatedMedia>, []);
    expect(screen.getByRole('button', { name: 'Live' })).toBeTruthy();
  });

  it('with placing off a click reaches the content and places nothing', () => {
    const seen: Seen = [];
    let clicked = 0;
    mount(
      <AnnotatedMedia mediaType="content" placing={false} placeEvent="PLACE">
        <button type="button" onClick={() => { clicked += 1; }}>Live</button>
      </AnnotatedMedia>,
      seen,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Live' }));
    expect(clicked).toBe(1);
    expect(seen).toEqual([]);
  });

  it('with placing on a click emits percentages of the full scroll size', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia mediaType="content" placing placeEvent="PLACE"><div>Page</div></AnnotatedMedia>, seen);
    const region = sizeRegion();
    Object.defineProperty(region, 'scrollWidth', { value: 400, configurable: true });
    Object.defineProperty(region, 'scrollHeight', { value: 800, configurable: true });
    fireEvent.click(region, { clientX: 200, clientY: 250 });
    expect(seen).toEqual([{ name: 'UI:PLACE', payload: { x: 25, y: 25, time: 0 } }]);
  });

  it('draws numbered pins over the content', () => {
    mount(<AnnotatedMedia mediaType="content" placing={false} pins={[{ id: 'a', x: 10, y: 20 }]}><div>Page</div></AnnotatedMedia>, []);
    expect(screen.getByRole('button', { name: '1' }).textContent).toBe('1');
  });
});

describe('AnnotatedMedia (content inspector)', () => {
  const page = (
    <div data-trait-presence="AppLayout">
      <nav data-pattern="nav-menu">
        <button type="button">Bonus</button>
      </nav>
    </div>
  );

  function pointAt(target: Element | null): void {
    const overlay = document.querySelector('[data-annotated-overlay]');
    document.elementsFromPoint = () => [overlay, target].filter((el): el is Element => el !== null);
  }

  it('a click names the listed trait under it, its pattern and the clicked text', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia mediaType="content" placing placeEvent="PLACE" inspectTraits={['AppLayout']}>{page}</AnnotatedMedia>, seen);
    const region = sizeRegion();
    pointAt(screen.getByRole('button', { name: 'Bonus' }));
    fireEvent.click(region, { clientX: 200, clientY: 100 });
    expect(seen).toEqual([{ name: 'UI:PLACE', payload: { x: 25, y: 25, time: 0, trait: 'AppLayout', pattern: 'nav-menu', text: 'Bonus', orbital: '', state: '', event: '', slot: '', path: '' } }]);
  });

  it('a click inside a nested trait names the innermost listed trait and where it rendered', () => {
    const seen: Seen = [];
    const nestedPage = (
      <div data-trait-presence="AppLayout" data-orb-trait="AppLayout" data-orb-orbital="App" data-orb-state="idle" data-orb-transition="INIT" data-orb-slot="main" data-orb-path="root">
        <div data-trait-presence="WelcomeCard" data-orb-trait="WelcomeCard" data-orb-orbital="Home" data-orb-state="shown" data-orb-transition="OPEN" data-orb-slot="main" data-orb-path="root.children[0]">
          <h2 data-pattern="typography">Welcome Back</h2>
        </div>
      </div>
    );
    mount(<AnnotatedMedia mediaType="content" placing placeEvent="PLACE" inspectTraits={['AppLayout', 'WelcomeCard']}>{nestedPage}</AnnotatedMedia>, seen);
    const region = sizeRegion();
    pointAt(screen.getByText('Welcome Back'));
    fireEvent.click(region, { clientX: 200, clientY: 100 });
    expect(seen).toEqual([{ name: 'UI:PLACE', payload: { x: 25, y: 25, time: 0, trait: 'WelcomeCard', pattern: 'typography', text: 'Welcome Back', orbital: 'Home', state: 'shown', event: 'OPEN', slot: 'main', path: 'root.children[0]' } }]);
  });

  it('control: a click on output of a trait that is not listed sends only the spot', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia mediaType="content" placing placeEvent="PLACE" inspectTraits={['PeopleCatalog']}>{page}</AnnotatedMedia>, seen);
    const region = sizeRegion();
    pointAt(screen.getByRole('button', { name: 'Bonus' }));
    fireEvent.click(region, { clientX: 200, clientY: 100 });
    expect(seen).toEqual([{ name: 'UI:PLACE', payload: { x: 25, y: 25, time: 0 } }]);
  });

  it('control: without inspectTraits a click sends only the spot', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia mediaType="content" placing placeEvent="PLACE">{page}</AnnotatedMedia>, seen);
    const region = sizeRegion();
    pointAt(screen.getByRole('button', { name: 'Bonus' }));
    fireEvent.click(region, { clientX: 200, clientY: 100 });
    expect(seen).toEqual([{ name: 'UI:PLACE', payload: { x: 25, y: 25, time: 0 } }]);
  });

  it('hovering outlines the listed trait under the pointer and names it', () => {
    mount(<AnnotatedMedia mediaType="content" placing placeEvent="PLACE" inspectTraits={['AppLayout']}>{page}</AnnotatedMedia>, []);
    sizeRegion();
    const nav = document.querySelector('nav') as HTMLElement;
    nav.getBoundingClientRect = () => ({ left: 110, top: 60, width: 120, height: 40, right: 230, bottom: 100, x: 110, y: 60, toJSON: () => ({}) });
    pointAt(screen.getByRole('button', { name: 'Bonus' }));
    fireEvent.mouseMove(document.querySelector('[data-annotated-overlay]') as Element, { clientX: 200, clientY: 100 });
    expect(document.querySelector('[data-annotated-inspect]')?.textContent).toBe('AppLayout');
  });

  it('control: hovering where no listed trait drew draws no outline', () => {
    mount(<AnnotatedMedia mediaType="content" placing placeEvent="PLACE" inspectTraits={['AppLayout']}><div>Plain</div></AnnotatedMedia>, []);
    sizeRegion();
    pointAt(screen.getByText('Plain'));
    fireEvent.mouseMove(document.querySelector('[data-annotated-overlay]') as Element, { clientX: 200, clientY: 100 });
    expect(document.querySelector('[data-annotated-inspect]')).toBeNull();
  });
});

describe('AnnotatedMedia (selection, status, draft card)', () => {
  const pins = [{ id: 'a', x: 10, y: 20, label: 'Rename Workload', selected: true }, { id: 'b', x: 60, y: 40, label: 'Hide Bonus', status: 'queued · 2nd' }];

  it('a pin shows its status chip next to it', () => {
    mount(<AnnotatedMedia mediaType="content" placing={false} pins={pins}><div>Page</div></AnnotatedMedia>, []);
    expect(screen.getByText('queued · 2nd')).toBeTruthy();
  });

  it('a selectable pin has a checkbox, and ticking one adds it to the selection', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia mediaType="content" placing={false} selectable selectionEvent="SELECTED" pinSelectEvent="PICK" pins={pins}><div>Page</div></AnnotatedMedia>, seen);
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.length).toBe(2);
    expect((boxes[0] as HTMLInputElement).checked).toBe(true);
    fireEvent.click(boxes[1]);
    expect(seen).toEqual([{ name: 'UI:SELECTED', payload: { selectedIds: ['a', 'b'] } }]);
  });

  it('unticking a selected pin removes it from the selection', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia mediaType="content" placing={false} selectable selectionEvent="SELECTED" pins={pins}><div>Page</div></AnnotatedMedia>, seen);
    fireEvent.click(screen.getAllByRole('checkbox')[0]);
    expect(seen).toEqual([{ name: 'UI:SELECTED', payload: { selectedIds: [] } }]);
  });

  it('shift-click on a pin toggles its selection instead of opening it', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia mediaType="content" placing={false} selectable selectionEvent="SELECTED" pinSelectEvent="PICK" pins={pins}><div>Page</div></AnnotatedMedia>, seen);
    fireEvent.click(screen.getByRole('button', { name: 'Hide Bonus' }), { shiftKey: true });
    expect(seen).toEqual([{ name: 'UI:SELECTED', payload: { selectedIds: ['a', 'b'] } }]);
  });

  it('control: a plain click on a pin still opens it', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia mediaType="content" placing={false} selectable selectionEvent="SELECTED" pinSelectEvent="PICK" pins={pins}><div>Page</div></AnnotatedMedia>, seen);
    fireEvent.click(screen.getByRole('button', { name: 'Hide Bonus' }));
    expect(seen).toEqual([{ name: 'UI:PICK', payload: { id: 'b' } }]);
  });

  it('control: without selectable no pin has a checkbox', () => {
    mount(<AnnotatedMedia mediaType="content" placing={false} pins={pins}><div>Page</div></AnnotatedMedia>, []);
    expect(screen.queryAllByRole('checkbox').length).toBe(0);
  });

  it('the draft card sits at the draft pin and a click inside it drops no new pin', () => {
    const seen: Seen = [];
    mount(
      <AnnotatedMedia mediaType="content" placing placeEvent="PLACE" pins={[{ id: 'draft', x: 30, y: 30 }]} draftContent={<button type="button">Save</button>}>
        <div>Page</div>
      </AnnotatedMedia>,
      seen,
    );
    sizeRegion();
    const card = document.querySelector('[data-annotated-draft]') as HTMLElement;
    expect(card).toBeTruthy();
    expect(card.style.left).toBe('30%');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(seen).toEqual([]);
  });

  it('a pointer down outside the open card emits the dismiss event', () => {
    const seen: Seen = [];
    mount(
      <AnnotatedMedia mediaType="content" placing={false} pins={[{ id: 'p1', x: 30, y: 30, label: 'Rename' }]} draftPinId="p1" dismissEvent="CLOSE" draftContent={<button type="button">Change</button>}>
        <div>Page</div>
      </AnnotatedMedia>,
      seen,
    );
    sizeRegion();
    fireEvent.pointerDown(screen.getByText('Page'));
    expect(seen).toEqual([{ name: 'UI:CLOSE', payload: {} }]);
  });

  it('control: a pointer down inside the card or on a pin does not dismiss it', () => {
    const seen: Seen = [];
    mount(
      <AnnotatedMedia mediaType="content" placing={false} pins={[{ id: 'p1', x: 30, y: 30, label: 'Rename' }]} draftPinId="p1" dismissEvent="CLOSE" draftContent={<button type="button">Change</button>}>
        <div>Page</div>
      </AnnotatedMedia>,
      seen,
    );
    sizeRegion();
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Change' }));
    fireEvent.pointerDown(screen.getByRole('button', { name: 'Rename' }));
    expect(seen).toEqual([]);
  });

  it('edge: with no card open a pointer down dismisses nothing', () => {
    const seen: Seen = [];
    mount(<AnnotatedMedia mediaType="content" placing={false} pins={[]} dismissEvent="CLOSE"><div>Page</div></AnnotatedMedia>, seen);
    fireEvent.pointerDown(screen.getByText('Page'));
    expect(seen).toEqual([]);
  });

  it('control: draft content without a draft pin is not shown', () => {
    mount(<AnnotatedMedia mediaType="content" placing={false} pins={[]} draftContent={<button type="button">Save</button>}><div>Page</div></AnnotatedMedia>, []);
    expect(document.querySelector('[data-annotated-draft]')).toBeNull();
  });
});
