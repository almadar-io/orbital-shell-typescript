/**
 * SortableList drag — a drop puts only the drop fact on the bus; the program orders the rows.
 * jsdom has no hit testing, so `elementFromPoint` is stubbed with the element under the pointer.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { SortableList } from '../SortableList';
import { EventBusProvider, useEventBus } from '../../../../core';
import { type BusEvent } from '@almadar/core';

const rows = [
  { id: 'a', title: 'A' },
  { id: 'b', title: 'B' },
  { id: 'c', title: 'C' },
];

function Listener({ events }: { events: BusEvent[] }): null {
  const { on } = useEventBus();
  React.useEffect(() => on('UI:REORDER_CARD', (e) => events.push(e)), [on, events]);
  return null;
}

function mount() {
  const events: BusEvent[] = [];
  const view = render(
    <EventBusProvider>
      <Listener events={events} />
      <SortableList
        items={rows}
        reorderEvent="REORDER_CARD"
        renderItem={(row) => <span data-testid="row">{String(row.title)}</span>}
      />
    </EventBusProvider>,
  );
  return { events, view };
}

function drag(handle: Element, target: Element): void {
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
  fireEvent.pointerDown(handle);
  fireEvent.pointerMove(handle);
  fireEvent.pointerUp(handle);
}

describe('SortableList drag', () => {
  afterEach(() => {
    Reflect.deleteProperty(document, 'elementFromPoint');
    cleanup();
  });

  it('drop_emits_only_facts_and_keeps_the_given_order', () => {
    const { events, view } = mount();
    drag(view.getAllByRole('button')[2], view.getByText('A'));

    expect(events.map((e) => e.type)).toEqual(['UI:REORDER_CARD']);
    const payload = events[0].payload;
    expect(payload).toEqual({ id: 'c', sourceGroup: expect.any(String), targetGroup: payload?.sourceGroup, overId: 'a' });
    expect(view.getAllByTestId('row').map((el) => el.textContent)).toEqual(['A', 'B', 'C']);
    expect(rows.map((row) => row.id)).toEqual(['a', 'b', 'c']);
  }, 2000);

  it('control_a_release_outside_every_item_emits_nothing', () => {
    const { events, view } = mount();
    drag(view.getAllByRole('button')[2], document.body);

    expect(events).toEqual([]);
  }, 2000);
});
