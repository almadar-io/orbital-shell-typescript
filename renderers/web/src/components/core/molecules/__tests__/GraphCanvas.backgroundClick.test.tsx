/**
 * A tap on the canvas away from every node emits `backgroundClickEvent`, so a screen can close what a node
 * selection opened.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { GraphCanvas } from '../GraphCanvas';
import { EventBusProvider, useEventBus } from '../../../../core';

// jsdom has no PointerEvent; a MouseEvent subclass carries the coordinates a browser's would.
class TestPointerEvent extends MouseEvent {}
beforeEach(() => { vi.stubGlobal('PointerEvent', TestPointerEvent); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const nodes = [{ id: 'a', label: 'Rust' }, { id: 'b', label: 'Lean' }];

function Listen({ type, fn }: { type: string; fn: (e: { payload?: Record<string, unknown> }) => void }): null {
  const bus = useEventBus();
  React.useEffect(() => bus.on(type, fn), [bus, type, fn]);
  return null;
}

function mount(props: Partial<React.ComponentProps<typeof GraphCanvas>>, heard: (e: { payload?: Record<string, unknown> }) => void) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { configurable: true, value: () => undefined });
  Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { configurable: true, value: () => undefined });
  Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', { configurable: true, value: () => false });
  const view = render(
    <EventBusProvider debug={false}>
      <Listen type="UI:MAP_BACKGROUND" fn={heard} />
      <GraphCanvas nodes={nodes} edges={[]} {...props} />
    </EventBusProvider>,
  );
  const canvas = view.container.querySelector('canvas');
  if (!canvas) throw new Error('no canvas');
  return canvas;
}

function tapFarAway(canvas: HTMLCanvasElement) {
  fireEvent.pointerDown(canvas, { clientX: -5000, clientY: -5000, pointerId: 1 });
  fireEvent.pointerUp(canvas, { clientX: -5000, clientY: -5000, pointerId: 1 });
}

describe('GraphCanvas background click', () => {
  it('a tap away from every node emits the background click event', () => {
    const heard = vi.fn();
    tapFarAway(mount({ backgroundClickEvent: 'MAP_BACKGROUND', selectedNodeId: 'b' }, heard));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('control: with no background click event authored nothing is emitted', () => {
    const heard = vi.fn();
    tapFarAway(mount({ selectedNodeId: 'b' }, heard));
    expect(heard).not.toHaveBeenCalled();
  });
});
