/**
 * useDragReorder — reports the dropped item and the one it landed on; it never reorders.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@testing-library/react';
import { useDragReorder } from '../useDragReorder';

const items: readonly string[] = Object.freeze(['a', 'b', 'c']);

function Harness({ onDrop }: { onDrop: (item: string, over: string) => void }) {
  const { getDragHandleProps, getItemProps } = useDragReorder(items, onDrop);
  return (
    <ul>
      {items.map((item, index) => (
        <li key={item} {...getItemProps(index)}>
          <span {...getDragHandleProps(index)}>{item}</span>
        </li>
      ))}
    </ul>
  );
}

function drag(handle: Element, target: Element): void {
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
  fireEvent.pointerDown(handle);
  fireEvent.pointerMove(handle);
  fireEvent.pointerUp(handle);
}

describe('useDragReorder', () => {
  afterEach(() => {
    Reflect.deleteProperty(document, 'elementFromPoint');
    cleanup();
  });

  it('a_drop_reports_the_item_and_the_one_it_landed_on', () => {
    const onDrop = vi.fn();
    const view = render(<Harness onDrop={onDrop} />);
    drag(view.getByText('c'), view.getByText('a'));

    expect(onDrop.mock.calls).toEqual([['c', 'a']]);
    expect(view.getAllByRole('button').map((el) => el.textContent)).toEqual(['a', 'b', 'c']);
  }, 2000);

  it('control_a_release_outside_every_item_reports_nothing', () => {
    const onDrop = vi.fn();
    const view = render(<Harness onDrop={onDrop} />);
    drag(view.getByText('c'), document.body);

    expect(onDrop).not.toHaveBeenCalled();
  }, 2000);
});
