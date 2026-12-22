/**
 * DataList drag — a drop puts only the drop fact on the bus; the program orders the rows.
 * `DndContext` is mocked to capture its handlers, as in `useCanvasDnd.test.tsx`.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import type { Active, DragEndEvent, DragOverEvent, Over } from '@dnd-kit/core';
import { DataList } from '../DataList';
import { EventBusProvider } from '../../../../core';
import { type BusEvent } from '@almadar/core';
import { useEventBus } from '../../../../core';

let onDragOver: ((event: DragOverEvent) => void) | undefined;
let onDragEnd: ((event: DragEndEvent) => void) | undefined;

vi.mock('@dnd-kit/core', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/core')>('@dnd-kit/core');
  return {
    ...actual,
    DndContext: (props: {
      children: React.ReactNode;
      onDragOver?: (event: DragOverEvent) => void;
      onDragEnd?: (event: DragEndEvent) => void;
    }) => {
      onDragOver = props.onDragOver;
      onDragEnd = props.onDragEnd;
      return props.children;
    },
  };
});

const rows = [
  { id: 'a', title: 'A' },
  { id: 'b', title: 'B' },
  { id: 'c', title: 'C' },
];

function Listener({ events }: { events: BusEvent[] }): null {
  const { on } = useEventBus();
  React.useEffect(() => {
    const offs = ['UI:REORDER_CARD', 'UI:MOVE_CARD'].map((t) =>
      on(t, (e) => events.push(e)),
    );
    return () => offs.forEach((off) => off());
  }, [on, events]);
  return null;
}

function active(id: string): Active {
  return { id, data: { current: { dndGroup: 'todo' } }, rect: { current: { initial: null, translated: null } } };
}

function over(id: string, data: { dndGroup: string; zone?: true }): Over {
  return {
    id,
    rect: { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 },
    disabled: false,
    data: { current: data },
  };
}

function mount(): BusEvent[] {
  const events: BusEvent[] = [];
  render(
    <EventBusProvider>
      <Listener events={events} />
      <DataList itemClickEvent="ROW_OPENED"
        entity={rows}
        fields={[{ name: 'title' }]}
        sortable
        dragGroup="todo"
        accepts="*"
        dropEvent="MOVE_CARD"
        reorderEvent="REORDER_CARD"
      />
    </EventBusProvider>,
  );
  return events;
}

function drop(target: Over | null): void {
  const activatorEvent = new MouseEvent('pointerdown');
  const base = { active: active('c'), over: target, collisions: null, delta: { x: 0, y: -80 }, activatorEvent };
  act(() => onDragOver?.(base));
  act(() => onDragEnd?.(base));
}

describe('DataList drag', () => {
  afterEach(() => {
    onDragOver = undefined;
    onDragEnd = undefined;
    cleanup();
  });

  it('drop_emits_only_facts', () => {
    const events = mount();
    drop(over('a', { dndGroup: 'todo' }));
    drop(over('dnd-zone-x', { dndGroup: 'todo', zone: true }));

    expect(events.map((e) => [e.type, e.payload])).toEqual([
      ['UI:REORDER_CARD', { id: 'c', sourceGroup: 'todo', targetGroup: 'todo', overId: 'a' }],
      ['UI:REORDER_CARD', { id: 'c', sourceGroup: 'todo', targetGroup: 'todo' }],
    ]);
  });

  it('control_a_drop_outside_any_zone_emits_nothing', () => {
    const events = mount();
    drop(null);

    expect(events).toEqual([]);
  });
});
