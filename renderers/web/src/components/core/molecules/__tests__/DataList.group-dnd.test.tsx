/**
 * Inside a grouped DataList the user's drag order (gesture state) still applies: each group paints
 * its items in the order `dnd.orderedItems` holds, without the shell regrouping or sorting by data.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, act } from '@testing-library/react';
import type { Active, DragEndEvent, DragOverEvent, Over } from '@dnd-kit/core';
import type { EntityRow } from '@almadar/core';
import { DataList } from '../DataList';
import { EventBusProvider } from '../../../../core';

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
  { id: 'd', title: 'D' },
];
const groups = [
  { label: 'First', items: [rows[0], rows[1], rows[2]] },
  { label: 'Second', items: [rows[3]] },
];
const renderRow = (item: EntityRow) => <span data-testid="row">{String(item.title)}</span>;

function active(id: string): Active {
  return { id, data: { current: { dndGroup: 'todo' } }, rect: { current: { initial: null, translated: null } } };
}
function over(id: string): Over {
  return {
    id,
    rect: { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 },
    disabled: false,
    data: { current: { dndGroup: 'todo' } },
  };
}

function mount(sections = groups): HTMLElement {
  return render(
    <EventBusProvider debug={false}>
      <DataList
        itemClickEvent="ROW_OPENED"
        entity={rows}
        groups={sections}
        pageSize={0}
        sortable
        dragGroup="todo"
        accepts="*"
        dropEvent="MOVE_CARD"
        reorderEvent="REORDER_CARD"
        renderItem={renderRow}
      />
    </EventBusProvider>,
  ).container;
}

const titles = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-testid="row"]')).map((n) => n.textContent);

describe('DataList groups with drag reorder', () => {
  afterEach(() => {
    onDragOver = undefined;
    onDragEnd = undefined;
    cleanup();
  });

  it('repaints a group in the dragged order', () => {
    const c = mount();
    const base = { active: active('c'), over: over('a'), collisions: null, delta: { x: 0, y: -80 }, activatorEvent: new MouseEvent('pointerdown') };
    act(() => onDragOver?.(base));
    act(() => onDragEnd?.(base));
    expect(titles(c)).toEqual(['C', 'A', 'B', 'D']);
  });

  it('control: no drag keeps the given group order', () => {
    expect(titles(mount())).toEqual(['A', 'B', 'C', 'D']);
  });

  it('keeps the program order of a group that differs from data order while no drag is live', () => {
    const c = mount([{ label: 'First', items: [rows[2], rows[0], rows[1]] }, { label: 'Second', items: [rows[3]] }]);
    expect(titles(c)).toEqual(['C', 'A', 'B', 'D']);
  });
});
