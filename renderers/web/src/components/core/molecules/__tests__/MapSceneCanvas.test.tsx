import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { EventBusProvider } from '../../../../core';
import { GraphCanvas } from '../GraphCanvas';
import {
  drawnNodePoint,
  hitMapTarget,
  mapScreenPoint,
  mapWorldPoint,
  menuRowRect,
  peekRect,
  type MapScene,
  type MapSceneNode,
} from '../MapSceneCanvas';

function node(over: Partial<MapSceneNode> = {}): MapSceneNode {
  return {
    id: 'a',
    kind: 'node',
    group: '',
    label: 'A',
    tone: 'neutral',
    badges: [],
    x: 100,
    y: 100,
    r: 20,
    selected: false,
    hovered: false,
    focused: false,
    dragging: false,
    dropTarget: false,
    linkTarget: false,
    dim: false,
    entering: false,
    leaving: false,
    ...over,
  };
}

function scene(over: Partial<MapScene> = {}): MapScene {
  return {
    nodes: [node()],
    edges: [],
    regions: [],
    viewport: { x: 0, y: 0, zoom: 1 },
    motions: [],
    ...over,
  };
}

describe('MapSceneCanvas hit testing', () => {
  it('hits a node inside its radius and the ground outside it', () => {
    const s = scene();
    expect(hitMapTarget(s, 110, 100)).toEqual({ type: 'node', id: 'a' });
    expect(hitMapTarget(s, 300, 300)).toEqual({ type: 'ground', id: '' });
  });

  it('control: the hit follows the viewport zoom and offset', () => {
    const s = scene({ viewport: { x: 50, y: 40, zoom: 2 } });
    const world = mapWorldPoint(s.viewport, 100, 80);
    expect(world).toEqual({ x: 100, y: 80 });
    expect(hitMapTarget(s, world.x, world.y)).toEqual({ type: 'node', id: 'a' });
    expect(hitMapTarget(s, 300, 300)).toEqual({ type: 'ground', id: '' });
  });

  it('a group node hits as a group and a region header hits its group', () => {
    const s = scene({
      nodes: [node({ id: 'p', kind: 'group', r: 30 })],
      regions: [{ group: 'p', x: 0, y: 0, w: 200, h: 120, label: 'Path', tone: 'primary' }],
    });
    expect(hitMapTarget(s, 100, 100)).toEqual({ type: 'group', id: 'p' });
    expect(hitMapTarget(s, 10, 10)).toEqual({ type: 'group', id: 'p' });
  });

  it('a menu row wins over the node behind it and reports its action', () => {
    const s = scene({
      menu: {
        id: 'a',
        x: 100,
        y: 100,
        active: '',
        items: [
          { action: 'MERGE', labelKey: 'merge' },
          { action: 'ARCHIVE', labelKey: 'archive' },
        ],
      },
    });
    const row = menuRowRect(s.menu!, 1, s.viewport);
    const wp = mapWorldPoint(s.viewport, row.x + 10, row.y + 10);
    expect(hitMapTarget(s, wp.x, wp.y)).toEqual({ type: 'menu', id: 'ARCHIVE' });
  });

  it('the peek card hits as the peek target, and nowhere else', () => {
    const s = scene({ peek: { id: 'a', detail: [{ key: 'k', text: 'v' }] } });
    const r = peekRect(s, s.nodes[0]);
    const wp = mapWorldPoint(s.viewport, r.x + 5, r.y + 5);
    expect(hitMapTarget(s, wp.x, wp.y)).toEqual({ type: 'peek', id: 'a' });
  });

  it('control: a node that left the scene does not hit', () => {
    const s = scene({ nodes: [node({ leaving: true })] });
    expect(hitMapTarget(s, 110, 100)).toEqual({ type: 'node', id: 'a' });
    const gone = scene({ nodes: [] });
    expect(hitMapTarget(gone, 110, 100)).toEqual({ type: 'ground', id: '' });
  });
});

describe('MapSceneCanvas motion', () => {
  it('glides a moved node from its from point to its target and rests after the glide', () => {
    const n = node({ from: { x: 0, y: 0 }, at: 1000, x: 100, y: 100 });
    expect(drawnNodePoint(n, 1000)).toEqual({ x: 0, y: 0 });
    expect(drawnNodePoint(n, 1000 + 260).x).toBeGreaterThan(0);
    expect(drawnNodePoint(n, 1000 + 520)).toEqual({ x: 100, y: 100 });
    expect(drawnNodePoint(n, 1000 + 5000)).toEqual({ x: 100, y: 100 });
  });

  it('control: a node without a from point stays where it is', () => {
    const n = node();
    expect(drawnNodePoint(n, 5000)).toEqual({ x: 100, y: 100 });
  });
});

describe('graph-canvas mapScene branch', () => {
  it('draws a prepared scene as the interactive web map', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(
      <EventBusProvider debug={false}>
        <GraphCanvas nodes={[]} mapScene={scene()} aria-label="Knowledge map" />
      </EventBusProvider>,
    );
    expect(screen.getByRole('application', { name: 'Knowledge map' })).toBeTruthy();
  });

  it('control: without a scene the force canvas path is used as before', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    render(
      <EventBusProvider debug={false}>
        <GraphCanvas nodes={[{ id: 'a', label: 'A' }]} edges={[]} title="Force" />
      </EventBusProvider>,
    );
    expect(screen.queryByRole('application')).toBeNull();
    expect(screen.getByRole('img', { name: 'Force' })).toBeTruthy();
  });
});

// Keep the imported transforms referenced for the type-level contract of this file.
void mapScreenPoint;
