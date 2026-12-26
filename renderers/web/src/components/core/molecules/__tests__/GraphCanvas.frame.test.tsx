/**
 * The map is one canvas: zoom/fit controls float inside it (no header bar unless a
 * title or actions ask for one), the view fits every node into the width it really
 * has, and labels keep their reading size when the fit zooms out.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { GraphCanvas, fitView, labelReserve, labelScale } from '../GraphCanvas';
import { EventBusProvider } from '../../../../core';

afterEach(() => vi.restoreAllMocks());

const nodes = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];

function mount(props: Partial<React.ComponentProps<typeof GraphCanvas>>) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  return render(
    <EventBusProvider debug={false}>
      <GraphCanvas nodes={nodes} edges={[]} {...props} />
    </EventBusProvider>,
  );
}

describe('GraphCanvas proposal pulse', () => {
  function run(mark: React.ComponentProps<typeof GraphCanvas>['nodes']) {
    const frames = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { frames.set(++id, cb); return id; });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((h) => { frames.delete(h); });
    const paint = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const commits = vi.fn();
    render(
      <EventBusProvider debug={false}>
        <React.Profiler id="graph" onRender={commits}>
          <GraphCanvas nodes={mark} edges={[]} />
        </React.Profiler>
      </EventBusProvider>,
    );
    const tick = () => act(() => {
      const due = [...frames.values()];
      frames.clear();
      due.forEach((cb) => cb(0));
    });
    for (let i = 0; i < 3; i++) tick();
    const before = { commits: commits.mock.calls.length, paints: paint.mock.calls.length };
    for (let i = 0; i < 5; i++) tick();
    return { commits: commits.mock.calls.length - before.commits, paints: paint.mock.calls.length - before.paints };
  }

  it('repaints each frame without re-rendering the component', () => {
    const after = run([{ id: 'a', label: 'A', mark: { kind: 'proposed', suggestionId: 's' } }]);
    expect(after.commits).toBe(0);
    expect(after.paints).toBeGreaterThanOrEqual(5);
  });

  it('control: without a proposed node no frame repaints', () => {
    expect(run(nodes)).toEqual({ commits: 0, paints: 0 });
  });
});

describe('GraphCanvas frame', () => {
  it('puts the zoom controls inside the canvas area, with no header bar', () => {
    const { container } = mount({});
    const canvas = container.querySelector('canvas')!;
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    expect(zoomIn.closest('[data-graph-stage]')).toBe(canvas.closest('[data-graph-stage]'));
    expect(container.querySelector('[data-graph-header]')).toBeNull();
  });

  it('control: a title still gets its header, controls stay on the canvas', () => {
    const { container } = mount({ title: 'Concepts' });
    expect(container.querySelector('[data-graph-header]')?.textContent).toContain('Concepts');
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    expect(zoomIn.closest('[data-graph-header]')).toBeNull();
  });
});

describe('fitView', () => {
  const spread = [
    { x: 0, y: 0, size: 8, labelW: 60 },
    { x: 1200, y: 0, size: 8, labelW: 60 },
    { x: 600, y: 500, size: 8, labelW: 60 },
  ];

  it('fits every node and label into a phone-width view', () => {
    const { zoom, offset } = fitView(spread, 320, 420, true);
    const left = offset.x + (0 - 30) * zoom;
    const right = offset.x + (1200 + 30) * zoom;
    expect(left).toBeGreaterThanOrEqual(0);
    expect(right).toBeLessThanOrEqual(320);
  });

  it('centres the content in the view', () => {
    const { zoom, offset } = fitView(spread, 320, 420, true);
    const left = offset.x + (0 - 30) * zoom;
    const right = offset.x + (1200 + 30) * zoom;
    expect(Math.abs(left - (320 - right))).toBeLessThan(1);
  });

  it('control: a wider view zooms in further', () => {
    expect(fitView(spread, 1200, 420, true).zoom).toBeGreaterThan(fitView(spread, 320, 420, true).zoom);
  });

  it('zooms a small, bunched graph in to fill the view, up to twice', () => {
    const bunched = [{ x: 0, y: 0, size: 8 }, { x: 200, y: 100, size: 8 }];
    const { zoom } = fitView(bunched, 800, 420, false);
    expect(zoom).toBeGreaterThan(1);
    expect(zoom).toBeLessThanOrEqual(2);
    expect(fitView([{ x: 10, y: 10, size: 8 }], 800, 420, false).zoom).toBe(2);
  });

  it('control: no nodes leaves the view at 1 with no offset', () => {
    expect(fitView([], 800, 420, true)).toEqual({ zoom: 1, offset: { x: 0, y: 0 } });
  });
});

describe('labelScale', () => {
  it('grows a zoomed-out label back toward reading size', () => {
    expect(labelScale(0.8)).toBe(1.25);
  });

  it('caps the growth so a dense graph does not pile its labels', () => {
    expect(labelScale(0.3)).toBe(1.5);
  });

  it('keeps labels at their reading size when the view is zoomed in, so spreading opens room between them', () => {
    expect(labelScale(1)).toBe(1);
    expect(labelScale(2)).toBe(0.5);
  });

  it('reserves room for each label at the size it is drawn once a dense graph is fitted', () => {
    const k = labelReserve(23);
    expect(k).toBeGreaterThan(1);
    expect(k).toBeGreaterThanOrEqual(labelScale(1 / k));
  });

  it('control: a small graph reserves labels at their plain size', () => {
    expect(labelReserve(8)).toBe(1);
  });
});
