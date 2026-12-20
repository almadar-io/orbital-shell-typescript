import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { render, screen, fireEvent } from '@testing-library/react';
import { EventBusProvider, useEventBus } from '../../../../core';
import { GraphCanvas } from '../GraphCanvas';
import {
  drawnNodePoint,
  hitMapTarget,
  mapEdgeStyle,
  mapFocusIds,
  mapDeclutter,
  mapLabelOpacity,
  mapNodeAlpha,
  mapIconBacking,
  mapIconUrl,
  lucideSvg,
  mapToneColor,
  type MapPalette,
  type MapSceneEdge,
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


const palette: MapPalette = {
  background: '#101030',
  foreground: '#f4f2ff',
  primary: '#7c6cff',
  primaryForeground: '#ffffff',
  card: '#1a1a44',
  border: '#2a2a5c',
  muted: '#202050',
  mutedForeground: '#9a98c8',
  accent: '#ffe45c',
  success: '#34d399',
  series: ['#22d3ee', '#e879f9', '#a3e635', '#fb923c', '#f472b6'],
};

function edge(over: Partial<MapSceneEdge> = {}): MapSceneEdge {
  return { id: 'e', from: 'a', to: 'b', kind: 'related', weight: 1, points: [], highlighted: false, ...over };
}

describe('mapFocusIds members', () => {
  it('a focused path brings its own concepts into the focus', () => {
    const s = scene({ nodes: [node({ id: 'p', kind: 'group', selected: true }), node({ id: 'c1', group: 'p' }), node({ id: 'c2', group: 'p' }), node({ id: 'x', group: 'other' })], edges: [] });
    expect([...(mapFocusIds(s) ?? [])].sort()).toEqual(['c1', 'c2', 'p']);
  });

  it('control: a focused concept does not pull in its path or its siblings', () => {
    const s = scene({ nodes: [node({ id: 'p', kind: 'group' }), node({ id: 'c1', group: 'p', hovered: true }), node({ id: 'c2', group: 'p' })], edges: [] });
    expect([...(mapFocusIds(s) ?? [])]).toEqual(['c1']);
  });
});

describe('mapFocusIds', () => {
  it('is null when nothing is hovered, selected, focused or dragged', () => {
    expect(mapFocusIds(scene({ nodes: [node({ id: 'a' }), node({ id: 'b' })], edges: [edge()] }))).toBeNull();
  });

  it('holds the hovered node and the nodes it shares an edge with, and no others', () => {
    const s = scene({
      nodes: [node({ id: 'a', hovered: true }), node({ id: 'b' }), node({ id: 'c' })],
      edges: [edge({ from: 'a', to: 'b' }), edge({ id: 'f', from: 'b', to: 'c' })],
    });
    expect([...(mapFocusIds(s) ?? [])].sort()).toEqual(['a', 'b']);
  });

  it('control: a selected node focuses the same way a hovered one does', () => {
    const s = scene({ nodes: [node({ id: 'a', selected: true }), node({ id: 'b' })], edges: [edge()] });
    expect([...(mapFocusIds(s) ?? [])].sort()).toEqual(['a', 'b']);
  });
});

describe('mapLabelOpacity', () => {
  it('names every node when nothing is focused, whatever its size or the zoom, so the overview is not left unlabelled', () => {
    expect(mapLabelOpacity(node({ r: 22 }), null)).toBe(1);
    expect(mapLabelOpacity(node({ r: 36 }), null)).toBe(1);
  });

  it('with a focus, only the focused ids are labelled, whatever their size', () => {
    const focus = new Set(['a']);
    expect(mapLabelOpacity(node({ id: 'a', r: 10 }), focus)).toBe(1);
    expect(mapLabelOpacity(node({ id: 'z', r: 36 }), focus)).toBe(0);
  });
});

describe('mapToneColor', () => {
  it('maps a series tone to its theme series colour and a loner to the brand colour', () => {
    expect(mapToneColor(palette, 'series-1')).toBe(palette.series[0]);
    expect(mapToneColor(palette, 'series-3')).toBe(palette.series[2]);
    expect(mapToneColor(palette, 'primary')).toBe(palette.primary);
  });

  it('control: an unknown tone and an out-of-range series fall to the muted colour, never a guess', () => {
    expect(mapToneColor(palette, 'series-9')).toBe(palette.mutedForeground);
    expect(mapToneColor(palette, 'nonsense')).toBe(palette.mutedForeground);
  });
});

describe('mapIconUrl', () => {
  it('turns the svg markup into a data url the canvas can load', () => {
    const url = mapIconUrl('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>');
    expect(url.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true);
    expect(decodeURIComponent(url.slice('data:image/svg+xml;charset=utf-8,'.length))).toContain('<path d="M0 0"/>');
  });
});

describe('mapIconBacking', () => {
  it('backs a dark artwork with the lighter of foreground and background so it reads on either theme', () => {
    expect(mapIconBacking(palette, 'dark')).toBe(palette.foreground);
    const light: MapPalette = { ...palette, background: '#ffffff', foreground: '#111111' };
    expect(mapIconBacking(light, 'dark')).toBe('#ffffff');
  });

  it('control: a themed or unmarked icon needs no backing', () => {
    expect(mapIconBacking(palette, 'themed')).toBeNull();
    expect(mapIconBacking(palette, null)).toBeNull();
    expect(mapIconBacking(palette, 'none')).toBeNull();
  });
});

describe('menu placement inside the frame', () => {
  const menu = { id: 'a', x: 0, y: 0, items: [1, 2, 3, 4, 5].map((i) => ({ action: `A${i}`, labelKey: 'k', icon: 'x' })), active: '' };
  const vp = { x: 0, y: 0, zoom: 1 };

  it('keeps a menu opened near the bottom edge inside the frame by moving it up', () => {
    const open = { ...menu, x: 100, y: 250 };
    const last = menuRowRect(open, 4, vp, { w: 400, h: 280 });
    expect(last.y + last.h).toBeLessThanOrEqual(280);
    expect(menuRowRect(open, 0, vp, { w: 400, h: 280 }).y).toBeGreaterThanOrEqual(0);
  });

  it('keeps a menu opened near the right edge inside the frame by moving it left', () => {
    const open = { ...menu, x: 380, y: 10 };
    const r = menuRowRect(open, 0, vp, { w: 400, h: 280 });
    expect(r.x + r.w).toBeLessThanOrEqual(400);
  });

  it('control: a menu with room stays at its anchor', () => {
    const open = { ...menu, x: 50, y: 20 };
    const r = menuRowRect(open, 0, vp, { w: 400, h: 280 });
    expect(r.x).toBe(50);
    expect(r.y).toBe(20);
  });

  it('a press is hit-tested against the same clamped rows that are drawn', () => {
    const open = { ...menu, x: 100, y: 250 };
    const sc = scene({ menu: open, viewport: vp });
    const last = menuRowRect(open, 4, vp, { w: 400, h: 280 });
    const hit = hitMapTarget(sc, last.x + 5, last.y + 5, { w: 400, h: 280 });
    expect(hit).toEqual({ type: 'menu', id: 'A5' });
  });
});

describe('mapEdgeStyle', () => {
  it('draws an ordinary edge thin, quiet and solid', () => {
    const st = mapEdgeStyle(edge({ kind: 'related' }), palette, null);
    expect(st.alpha).toBeLessThanOrEqual(0.2);
    expect(st.width).toBeLessThanOrEqual(1);
    expect(st.dash).toEqual([]);
    expect(st.arrow).toBe(false);
  });

  it('control: a proposed edge stays dashed so a proposal reads as one', () => {
    expect(mapEdgeStyle(edge({ kind: 'proposed' }), palette, null).dash.length).toBeGreaterThan(0);
  });

  it('lifts an edge of the focus in the primary colour and mutes the others', () => {
    const focus = new Set(['a', 'b']);
    const on = mapEdgeStyle(edge({ highlighted: true }), palette, focus);
    const off = mapEdgeStyle(edge({ highlighted: false }), palette, focus);
    expect(on.stroke).toBe(palette.primary);
    expect(on.alpha).toBeGreaterThanOrEqual(0.8);
    expect(off.alpha).toBeLessThanOrEqual(0.06);
  });

  it('shows the direction of a prerequisite only once it is in focus', () => {
    const pre = edge({ kind: 'prerequisite', highlighted: true });
    expect(mapEdgeStyle(pre, palette, new Set(['a', 'b'])).arrow).toBe(true);
    expect(mapEdgeStyle(edge({ kind: 'prerequisite' }), palette, null).arrow).toBe(false);
  });
});

describe('mapNodeAlpha', () => {
  it('keeps every node fully drawn with no focus, and dims those outside one', () => {
    expect(mapNodeAlpha(node({ id: 'a' }), null)).toBe(1);
    expect(mapNodeAlpha(node({ id: 'a' }), new Set(['a']))).toBe(1);
    expect(mapNodeAlpha(node({ id: 'z' }), new Set(['a']))).toBeLessThan(0.3);
  });

  it('control: a node the model dims stays dim with no focus', () => {
    expect(mapNodeAlpha(node({ dim: true }), null)).toBeLessThan(0.3);
  });
});

describe('mapDeclutter', () => {
  const box = (id: string, x: number, priority: number) => ({ id, x, y: 0, w: 40, h: 12, priority });

  it('keeps the higher priority label when two overlap', () => {
    const kept = mapDeclutter([box('low', 10, 1), box('high', 30, 5)]);
    expect(kept.has('high')).toBe(true);
    expect(kept.has('low')).toBe(false);
  });

  it('control: labels that do not overlap are all kept', () => {
    const kept = mapDeclutter([box('a', 0, 1), box('b', 100, 1)]);
    expect([...kept].sort()).toEqual(['a', 'b']);
  });

  it('control: boxes that only touch edge to edge are both kept', () => {
    const kept = mapDeclutter([box('a', 0, 1), box('b', 40, 1)]);
    expect([...kept].sort()).toEqual(['a', 'b']);
  });
});

describe('lucideSvg', () => {
  it('renders a named Lucide icon as svg markup in the given colour, ready for the canvas', async () => {
    const svg = await lucideSvg('git-merge', '#ff0000', renderToStaticMarkup);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('stroke="#ff0000"');
    expect(svg).toContain('width="24"');
  });

  it('control: a different colour gives different markup, so a tint is never shared between themes', async () => {
    expect(await lucideSvg('trash-2', '#00ff00', renderToStaticMarkup)).not.toBe(await lucideSvg('trash-2', '#ff0000', renderToStaticMarkup));
  });
});

function Probe({ seen, vp }: { seen: { type: string; payload: Record<string, unknown> | undefined }[]; vp: { x: number; y: number; zoom: number } }): React.ReactElement {
  const bus = useEventBus();
  React.useEffect(() => {
    const offs = ['UI:PTR', 'UI:ZOOM'].map((t) => bus.on(t, (e) => { seen.push({ type: t, payload: e.payload }); }));
    return () => offs.forEach((off) => off());
  }, [bus, seen]);
  return <GraphCanvas nodes={[]} mapScene={scene({ viewport: vp })} mapPointerEvent="PTR" mapZoomEvent="ZOOM" aria-label="m" />;
}

describe('the pointer and the wheel carry the viewport they were converted with', () => {
  it('a press and a wheel report the viewport the canvas drew', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const seen: { type: string; payload: Record<string, unknown> | undefined }[] = [];
    const vp = { x: 10, y: 20, zoom: 2 };
    render(<EventBusProvider debug={false}><Probe seen={seen} vp={vp} /></EventBusProvider>);
    const host = screen.getByRole('application', { name: 'm' });
    const canvas = host.querySelector('canvas');
    expect(canvas).not.toBeNull();
    fireEvent.pointerDown(canvas as Element, { clientX: 40, clientY: 40, pointerId: 1 });
    fireEvent.wheel(canvas as Element, { clientX: 40, clientY: 40, deltaY: -100 });
    const ptr = seen.find((e) => e.type === 'UI:PTR');
    const zoom = seen.find((e) => e.type === 'UI:ZOOM');
    expect(ptr?.payload?.view).toEqual(vp);
    expect(zoom?.payload?.view).toEqual(vp);
  });

  it('control: a different drawn viewport is what the events report', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const seen: { type: string; payload: Record<string, unknown> | undefined }[] = [];
    const vp = { x: -5, y: 0, zoom: 0.5 };
    render(<EventBusProvider debug={false}><Probe seen={seen} vp={vp} /></EventBusProvider>);
    const canvas = screen.getByRole('application', { name: 'm' }).querySelector('canvas');
    fireEvent.pointerDown(canvas as Element, { clientX: 10, clientY: 10, pointerId: 1 });
    expect(seen.find((e) => e.type === 'UI:PTR')?.payload?.view).toEqual(vp);
  });
});
