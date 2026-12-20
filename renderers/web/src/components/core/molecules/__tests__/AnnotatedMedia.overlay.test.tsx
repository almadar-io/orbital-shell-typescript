/**
 * A menu opened in the annotated page is drawn in the portal root, above the placing layer: while placing it stays open
 * and a press on an item is a comment on that item, never the item's own action.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import type { EventPayload } from '@almadar/core';
import { EventBusProvider, TraitScopeProvider, useEventBus } from '../../../../core';
import { AnnotatedMedia } from '../AnnotatedMedia';
import { Menu } from '../Menu';
import { Popover } from '../Popover';

type Seen = { name: string; payload: EventPayload }[];

function Recorder({ into }: { into: Seen }): null {
  const { on } = useEventBus();
  React.useEffect(() => {
    const offs = [['UI:PLACE', 'PLACE'], ['UI:RENAME', 'RENAME'], ['UI:People.PeopleTable.RENAME', 'RENAME']].map(([key, name]) => on(key, (e) => { into.push({ name, payload: e.payload ?? {} }); }));
    return () => offs.forEach((off) => off());
  }, [on, into]);
  return null;
}

function Review({ placing, children, card }: { placing: boolean; children: React.ReactNode; card?: React.ReactNode }) {
  return (
    <div>
      <button type="button">Pin a comment</button>
      <AnnotatedMedia mediaType="content" placing={placing} placeEvent="PLACE" inspectTraits={['PeopleTable']} {...(card === undefined ? {} : { draftContent: card, pins: [{ id: 'draft', x: 10, y: 10 }] })}>
        <div data-guest-frame="">
          <TraitScopeProvider orbital="People" trait="PeopleTable">
            <div data-orb-trait="PeopleTable" data-orb-orbital="People" data-orb-state="idle" data-orb-transition="INIT" data-orb-slot="main" data-orb-path="root.children[2]" data-pattern="menu">
              {children}
            </div>
            <p>Elsewhere in the app</p>
          </TraitScopeProvider>
        </div>
      </AnnotatedMedia>
    </div>
  );
}

const menu = <Menu trigger={<button type="button">More</button>} items={[{ id: 'r', label: 'Rename', event: 'RENAME' }]} />;

function mount(seen: Seen, props: { children?: React.ReactNode; card?: React.ReactNode } = {}) {
  const tree = (placing: boolean) => (
    <EventBusProvider debug={false}><Recorder into={seen} /><Review placing={placing} card={props.card}>{props.children ?? menu}</Review></EventBusProvider>
  );
  const view = render(tree(false));
  const region = screen.getAllByRole('region')[0];
  region.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 200, right: 400, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
  Object.defineProperty(region, 'scrollWidth', { value: 400, configurable: true });
  Object.defineProperty(region, 'scrollHeight', { value: 200, configurable: true });
  return { turnPlacing: (on: boolean) => view.rerender(tree(on)) };
}

const press = (el: Element, at: { clientX: number; clientY: number } = { clientX: 100, clientY: 100 }): void => {
  fireEvent.pointerDown(el, at);
  fireEvent.mouseDown(el, at);
  fireEvent.click(el, at);
};

afterEach(cleanup);

describe('commenting on an open menu', () => {
  it('turning placing on from the bar keeps the app\'s menu open', () => {
    const { turnPlacing } = mount([]);
    press(screen.getByRole('button', { name: 'More' }));
    press(screen.getByRole('button', { name: 'Pin a comment' }));
    turnPlacing(true);
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy();
  });

  it('a press on an item places a comment that names the menu\'s trait, where it rendered and the item\'s text, and the item does nothing', () => {
    const seen: Seen = [];
    const { turnPlacing } = mount(seen);
    press(screen.getByRole('button', { name: 'More' }));
    turnPlacing(true);
    press(screen.getByText('Rename'));
    expect(seen).toEqual([{ name: 'PLACE', payload: { x: 25, y: 50, time: 0, trait: 'PeopleTable', pattern: 'menu', text: 'Rename', orbital: 'People', state: 'idle', event: 'INIT', slot: 'main', path: 'root.children[2]' } }]);
    expect(screen.getByRole('menuitem', { name: 'Rename' })).toBeTruthy();
  });

  it('control: with placing off the item does its own action and nothing is placed', () => {
    const seen: Seen = [];
    mount(seen);
    press(screen.getByRole('button', { name: 'More' }));
    press(screen.getByText('Rename'));
    expect(seen.map((s) => s.name)).toEqual(['RENAME']);
  });

  it('control: a press elsewhere in the app still closes the menu', () => {
    mount([]);
    press(screen.getByRole('button', { name: 'More' }));
    press(screen.getByText('Elsewhere in the app'));
    expect(screen.queryByRole('menuitem')).toBeNull();
  });

  it('a popover opened in the app stays open and can be commented on too', () => {
    const seen: Seen = [];
    const { turnPlacing } = mount(seen, { children: <Popover content={<span>Due Friday</span>}><button type="button">Info</button></Popover> });
    press(screen.getByRole('button', { name: 'Info' }));
    press(screen.getByRole('button', { name: 'Pin a comment' }));
    turnPlacing(true);
    press(screen.getByText('Due Friday'));
    expect(seen.map((s) => [s.name, s.payload.trait, s.payload.text])).toEqual([['PLACE', 'PeopleTable', 'Due Friday']]);
  });

  it('control: a menu inside the comment card still works while placing', () => {
    const seen: Seen = [];
    const { turnPlacing } = mount(seen, { children: <span>Page</span>, card: menu });
    turnPlacing(true);
    press(screen.getByRole('button', { name: 'More' }));
    press(screen.getByText('Rename'));
    expect(seen.map((s) => s.name)).toEqual(['RENAME']);
  });

  it('turning placing on keeps what is typed in the app', () => {
    const { turnPlacing } = mount([], { children: <input aria-label="Name" defaultValue="" /> });
    const field = screen.getByLabelText('Name') as HTMLInputElement;
    act(() => { field.value = 'half typed'; });
    turnPlacing(true);
    expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('half typed');
  });
});

describe('closing on a press outside', () => {
  it('a submenu item can be pressed: its panel belongs to the menu that opened it', () => {
    const seen: Seen = [];
    render(
      <EventBusProvider debug={false}><Recorder into={seen} />
        <Menu trigger={<button type="button">More</button>} items={[{ id: 's', label: 'Edit', subMenu: [{ id: 'r', label: 'Rename', event: 'RENAME' }] }]} />
      </EventBusProvider>,
    );
    press(screen.getByRole('button', { name: 'More' }));
    fireEvent.mouseEnter(screen.getByRole('menuitem', { name: 'Edit' }));
    press(screen.getByText('Rename'));
    expect(seen.map((s) => s.name)).toEqual(['RENAME']);
  });

  it('control: with no guest around it, a press anywhere else closes the menu', () => {
    render(<EventBusProvider debug={false}><button type="button">Other</button>{menu}</EventBusProvider>);
    press(screen.getByRole('button', { name: 'More' }));
    press(screen.getByRole('button', { name: 'Other' }));
    expect(screen.queryByRole('menuitem')).toBeNull();
  });
});
