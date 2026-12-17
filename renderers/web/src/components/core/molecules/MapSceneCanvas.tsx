'use client';
/**
 * MapSceneCanvas — the web view of a std-map-interaction scene.
 *
 * std-map-interaction owns every gesture, layout, selection, menu and motion decision; this
 * component only paints the scene it announces and reports pointer, key, zoom, pan and size
 * inputs in world units. It is what graph-canvas draws when its `mapScene` prop is set.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { EventPayload } from '@almadar/core';
import { useEventBus, useTranslate } from '../../../core';

export interface MapDetail { key: string; text: string }
export interface MapBadge { kind: string; value: number; tone?: string }
export interface MapScenePoint { x: number; y: number }
export interface MapSceneNode {
    id: string;
    kind: 'group' | 'node';
    group: string;
    label: string;
    tone: string;
    badges: MapBadge[];
    x: number;
    y: number;
    r: number;
    selected: boolean;
    hovered: boolean;
    focused: boolean;
    dragging: boolean;
    dropTarget: boolean;
    linkTarget: boolean;
    dim: boolean;
    entering: boolean;
    leaving: boolean;
    from?: MapScenePoint | null;
    at?: number | null;
    into?: string | null;
    icon?: string | null;
    iconTone?: string | null;
}
export interface MapSceneEdge {
    id: string;
    from: string;
    to: string;
    kind: 'prerequisite' | 'related' | 'shared' | 'proposed' | 'builds';
    weight: number;
    points?: MapScenePoint[] | null;
    highlighted: boolean;
}
export interface MapSceneRegion {
    group: string;
    x: number;
    y: number;
    w: number;
    h: number;
    label: string;
    tone: string;
    closing?: boolean | null;
}
export interface MapSceneMenuEntry { action: string; labelKey: string; icon?: string }
export interface MapSceneMenu {
    id: string;
    x: number;
    y: number;
    items: MapSceneMenuEntry[];
    active: string;
}
export interface MapScenePeek { id: string; detail: MapDetail[] }
export interface MapSceneLasso { x0: number; y0: number; x1: number; y1: number }
export interface MapViewport { x: number; y: number; zoom: number }
export interface MapMotion { kind: string; ids: string[]; at: number; into?: string | null; by?: string | null }
export interface MapThread { from: string; x: number; y: number; over: string }
export interface MapScene {
    nodes: MapSceneNode[];
    edges: MapSceneEdge[];
    regions: MapSceneRegion[];
    thread?: MapThread | null;
    lasso?: MapSceneLasso | null;
    menu?: MapSceneMenu | null;
    peek?: MapScenePeek | null;
    viewport: MapViewport;
    motions: MapMotion[];
    playing?: MapMotion[] | null;
}

export type MapTargetType = 'node' | 'group' | 'handle' | 'edge' | 'ground' | 'menu' | 'peek';
export type MapTarget = { type: MapTargetType; id: string };

export interface MapSceneCanvasProps {
    scene: MapScene;
    height?: number;
    interactive?: boolean;
    description?: string;
    title?: string;
    className?: string;
    mapPointerEvent?: string;
    mapKeyEvent?: string;
    mapZoomEvent?: string;
    mapPanEvent?: string;
    mapResizeEvent?: string;
    'aria-label'?: string;
    'aria-describedby'?: string;
    [key: string]: unknown;
}

/** The point in the scene's world coordinates that sits at a screen point. */
export function mapWorldPoint(viewport: MapViewport, x: number, y: number): MapScenePoint {
    return { x: viewport.x + x / viewport.zoom, y: viewport.y + y / viewport.zoom };
}

/** The screen point of a world point under the last announced viewport. */
export function mapScreenPoint(viewport: MapViewport, x: number, y: number): MapScenePoint {
    return { x: (x - viewport.x) * viewport.zoom, y: (y - viewport.y) * viewport.zoom };
}

export const MAP_HIT_SLOP = 4;
export const MAP_MENU_WIDTH = 196;
export const MAP_MENU_ROW = 34;
export const MAP_PEEK_WIDTH = 236;
export const MAP_PEEK_ROW = 22;
export const MAP_PEEK_BASE = 58;
export const REGION_HEADER = 28;

function nodeById(scene: MapScene, id: string): MapSceneNode | undefined {
    return scene.nodes.find((n) => n.id === id);
}

/** The screen rectangle of the open peek card, anchored to its node. */
export function peekRect(scene: MapScene, node: MapSceneNode): { x: number; y: number; w: number; h: number } {
    const p = mapScreenPoint(scene.viewport, node.x, node.y);
    const w = MAP_PEEK_WIDTH;
    const h = MAP_PEEK_BASE + (scene.peek?.detail.length ?? 0) * MAP_PEEK_ROW;
    return { x: p.x + node.r * scene.viewport.zoom + 16, y: p.y - 56, w, h };
}

/** The screen rectangle of one radial-menu row. */
export function menuRowRect(menu: MapSceneMenu, index: number, viewport: MapViewport): { x: number; y: number; w: number; h: number } {
    const p = mapScreenPoint(viewport, menu.x, menu.y);
    return { x: p.x, y: p.y + index * MAP_MENU_ROW, w: MAP_MENU_WIDTH, h: MAP_MENU_ROW };
}

/**
 * Hit-test the scene at a world point. Nodes and groups win over the regions behind them;
 * an open menu or peek card wins over everything, and a press on a region's header is a
 * group press so the header collapses it.
 */
export function hitMapTarget(scene: MapScene, x: number, y: number): MapTarget {
    const zoom = scene.viewport.zoom > 0 ? scene.viewport.zoom : 1;
    const sp = mapScreenPoint(scene.viewport, x, y);
    const menu = scene.menu;
    if (menu && menu.id !== '') {
        for (let i = 0; i < menu.items.length; i += 1) {
            const r = menuRowRect(menu, i, scene.viewport);
            if (sp.x >= r.x && sp.x <= r.x + r.w && sp.y >= r.y && sp.y <= r.y + r.h) {
                return { type: 'menu', id: menu.items[i].action };
            }
        }
    }
    const peek = scene.peek;
    if (peek && peek.id !== '') {
        const peekNode = nodeById(scene, peek.id);
        if (peekNode) {
            const r = peekRect(scene, peekNode);
            if (sp.x >= r.x && sp.x <= r.x + r.w && sp.y >= r.y && sp.y <= r.y + r.h) {
                return { type: 'peek', id: peek.id };
            }
        }
    }
    for (let i = scene.nodes.length - 1; i >= 0; i -= 1) {
        const n = scene.nodes[i];
        const dx = x - n.x;
        const dy = y - n.y;
        if (dx * dx + dy * dy <= (n.r + MAP_HIT_SLOP) * (n.r + MAP_HIT_SLOP)) {
            return { type: n.kind === 'group' ? 'group' : 'node', id: n.id };
        }
    }
    for (const region of scene.regions) {
        if (x >= region.x && x <= region.x + region.w && y >= region.y && y <= region.y + REGION_HEADER) {
            return { type: 'group', id: region.group };
        }
    }
    return { type: 'ground', id: '' };
}

interface Palette {
    background: string;
    foreground: string;
    primary: string;
    primaryForeground: string;
    card: string;
    border: string;
    muted: string;
    mutedForeground: string;
    accent: string;
    success: string;
    series: string[];
}

function readPalette(el: Element): Palette {
    const cs = getComputedStyle(el);
    const v = (name: string, fallback: string): string => {
        const got = cs.getPropertyValue(`--color-${name}`).trim();
        return got === '' ? fallback : got;
    };
    return {
        background: v('background', '#fbf8f1'),
        foreground: v('foreground', '#24206b'),
        primary: v('primary', '#2e27a6'),
        primaryForeground: v('primary-foreground', '#ffffff'),
        card: v('card', '#ffffff'),
        border: v('border', '#e4e0f2'),
        muted: v('muted', '#f1effa'),
        mutedForeground: v('muted-foreground', '#5b5790'),
        accent: v('accent', '#ffe45c'),
        success: v('success', '#047857'),
        series: [v('series-1', '#0891b2'), v('series-2', '#c026d3'), v('series-3', '#65a30d'), v('series-4', '#ea580c'), v('series-5', '#db2777')],
    };
}

function withAlpha(hex: string, alpha: number): string {
    const v = hex.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) {
        const r = parseInt(v.slice(1, 3), 16);
        const g = parseInt(v.slice(3, 5), 16);
        const b = parseInt(v.slice(5, 7), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
    const rgb = /^rgba?\(([^)]+)\)$/.exec(v);
    if (rgb) {
        const parts = rgb[1].split(',').map((s) => s.trim());
        return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
    }
    return v;
}

/** A node's drawn position, gliding from the position it held before the last layout answer. */
export function drawnNodePoint(node: MapSceneNode, now: number): MapScenePoint {
    if (node.from && node.at !== null && node.at !== undefined) {
        const t = Math.min(1, Math.max(0, (now - node.at) / 520));
        const ease = 1 - (1 - t) * (1 - t);
        return { x: node.from.x + (node.x - node.from.x) * ease, y: node.from.y + (node.y - node.from.y) * ease };
    }
    return { x: node.x, y: node.y };
}

function hasLiveMotion(scene: MapScene, now: number): boolean {
    if ((scene.playing?.length ?? 0) > 0) {
        const latest = Math.max(...(scene.playing ?? []).map((m) => m.at));
        if (now < latest + 1300) return true;
    }
    for (const n of scene.nodes) {
        if (n.from && n.at != null && now < n.at + 600) return true;
        if (n.leaving && n.at != null && now < n.at + 500) return true;
        if (n.entering && n.at != null && now < n.at + 400) return true;
    }
    return false;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    const rr = Math.max(0, Math.min(r, Math.min(w, h) / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
}

const EDGE_DASH: Record<string, number[]> = {
    related: [6, 4],
    shared: [1.5, 4],
    proposed: [10, 6],
};

function drawEdge(ctx: CanvasRenderingContext2D, e: MapSceneEdge, p: Palette): void {
    const pts = e.points ?? [];
    if (pts.length < 2) return;
    const hasBend = pts.length >= 3;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    if (hasBend) ctx.quadraticCurveTo(pts[1].x, pts[1].y, pts[2].x, pts[2].y);
    else ctx.lineTo(pts[1].x, pts[1].y);
    let stroke = p.primary;
    if (e.kind === 'related') stroke = p.mutedForeground;
    else if (e.kind === 'shared') stroke = p.series[0];
    else if (e.kind === 'builds') stroke = p.border;
    else if (e.kind === 'proposed') stroke = p.series[4];
    ctx.strokeStyle = e.highlighted ? p.foreground : stroke;
    ctx.lineWidth = e.highlighted ? 2 : e.kind === 'prerequisite' ? 1.5 : 1.1;
    ctx.setLineDash(EDGE_DASH[e.kind] ?? []);
    ctx.stroke();
    ctx.setLineDash([]);

    if (e.kind === 'prerequisite') {
        const end = pts[pts.length - 1];
        const prev = pts[pts.length - 2];
        const ang = Math.atan2(end.y - prev.y, end.x - prev.x);
        const size = 9;
        ctx.beginPath();
        ctx.moveTo(end.x, end.y);
        ctx.lineTo(end.x - Math.cos(ang - 0.45) * size, end.y - Math.sin(ang - 0.45) * size);
        ctx.lineTo(end.x - Math.cos(ang + 0.45) * size, end.y - Math.sin(ang + 0.45) * size);
        ctx.closePath();
        ctx.fillStyle = e.highlighted ? p.foreground : p.primary;
        ctx.fill();
    }
}

function drawNode(ctx: CanvasRenderingContext2D, n: MapSceneNode, p: Palette, now: number): void {
    const pt = drawnNodePoint(n, now);
    let alpha = 1;
    if (n.leaving && n.at != null) alpha = Math.max(0, 1 - (now - n.at) / 420);
    else if (n.entering && n.at != null) alpha = Math.min(1, Math.max(0, (now - n.at) / 300));
    if (n.dim) alpha *= 0.25;
    if (alpha <= 0.01) return;

    ctx.globalAlpha = alpha;
    const isGroup = n.kind === 'group';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, n.r, 0, Math.PI * 2);
    ctx.fillStyle = p.card;
    ctx.fill();
    ctx.lineWidth = isGroup ? 2.5 : 2;
    ctx.strokeStyle = n.selected || n.hovered || n.dragging ? p.primary : p.foreground;
    ctx.stroke();

    if (n.selected) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, n.r + 8, 0, Math.PI * 2);
        ctx.strokeStyle = withAlpha(p.primary, 0.45);
        ctx.lineWidth = 3;
        ctx.stroke();
    }
    if (n.focused) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, n.r + 4, 0, Math.PI * 2);
        ctx.strokeStyle = p.primary;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
    }
    if (n.dropTarget || n.linkTarget) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, n.r + 10, 0, Math.PI * 2);
        ctx.strokeStyle = p.accent;
        ctx.lineWidth = 4;
        ctx.stroke();
    }

    const badges = n.badges ?? [];
    for (const b of badges) {
        if (b.kind === 'mastery') {
            const rr = n.r + 4;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, rr, 0, Math.PI * 2);
            ctx.strokeStyle = p.border;
            ctx.lineWidth = 3.5;
            ctx.stroke();
            const frac = Math.max(0, Math.min(1, b.value));
            if (frac > 0) {
                ctx.beginPath();
                ctx.arc(pt.x, pt.y, rr, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
                ctx.strokeStyle = p.success;
                ctx.lineWidth = 3.5;
                ctx.stroke();
            }
        } else if (b.kind === 'ready') {
            ctx.beginPath();
            ctx.arc(pt.x + n.r * 0.72, pt.y - n.r * 0.72, 5.5, 0, Math.PI * 2);
            ctx.fillStyle = p.accent;
            ctx.fill();
            ctx.strokeStyle = p.foreground;
            ctx.lineWidth = 1.5;
            ctx.stroke();
        } else if (b.kind === 'suggest') {
            const sx = pt.x - n.r * 0.72;
            const sy = pt.y - n.r * 0.72;
            ctx.beginPath();
            ctx.moveTo(sx, sy - 5);
            ctx.lineTo(sx + 5, sy);
            ctx.lineTo(sx, sy + 5);
            ctx.lineTo(sx - 5, sy);
            ctx.closePath();
            ctx.fillStyle = p.series[4];
            ctx.fill();
            ctx.strokeStyle = p.foreground;
            ctx.lineWidth = 1.2;
            ctx.stroke();
        }
    }
    ctx.globalAlpha = 1;
}

function drawLabel(ctx: CanvasRenderingContext2D, n: MapSceneNode, p: Palette, now: number, viewport: MapViewport): void {
    if (n.leaving) return;
    const pt = drawnNodePoint(n, now);
    const zoom = viewport.zoom;
    const sp = mapScreenPoint(viewport, pt.x, pt.y);
    const raw = n.label ?? '';
    if (raw === '') return;
    const maxW = Math.min(210, Math.max(80, n.r * zoom * 3.6));
    ctx.font = `${n.kind === 'group' ? '700 13px' : '600 12px'} ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const label = fitLabel(ctx, raw, maxW);
    const y = sp.y + n.r * zoom + 8;
    ctx.lineWidth = 4;
    ctx.strokeStyle = p.background;
    ctx.strokeText(label, sp.x, y);
    ctx.fillStyle = p.foreground;
    ctx.fillText(label, sp.x, y);
}

function fitLabel(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
    if (ctx.measureText(text).width <= maxW) return text;
    let out = text;
    while (out.length > 1 && ctx.measureText(`${out}…`).width > maxW) out = out.slice(0, -1);
    return `${out}…`;
}

function drawScene(ctx: CanvasRenderingContext2D, scene: MapScene, w: number, h: number, p: Palette, now: number, t: (key: string) => string): void {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = p.background;
    ctx.fillRect(0, 0, w, h);

    const vp = scene.viewport;
    ctx.save();
    ctx.scale(vp.zoom, vp.zoom);
    ctx.translate(-vp.x, -vp.y);

    for (const g of scene.regions) {
        const closing = g.closing === true;
        ctx.globalAlpha = closing ? Math.max(0, 0.5) : 1;
        roundRect(ctx, g.x, g.y, g.w, g.h, 24);
        ctx.fillStyle = p.card;
        ctx.fill();
        ctx.strokeStyle = p.primary;
        ctx.lineWidth = 2;
        ctx.stroke();
        roundRect(ctx, g.x, g.y, g.w, REGION_HEADER, 14);
        ctx.fillStyle = withAlpha(p.primary, 0.1);
        ctx.fill();
        ctx.fillStyle = p.foreground;
        ctx.font = '700 14px ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(g.label, g.x + 12, g.y + REGION_HEADER / 2);
        ctx.textAlign = 'right';
        ctx.fillText('▾', g.x + g.w - 12, g.y + REGION_HEADER / 2);
        ctx.globalAlpha = 1;
    }

    for (const e of scene.edges) drawEdge(ctx, e, p);

    if (scene.thread && scene.thread.from !== '') {
        const from = nodeById(scene, scene.thread.from);
        if (from) {
            ctx.beginPath();
            ctx.moveTo(from.x, from.y);
            ctx.lineTo(scene.thread.x, scene.thread.y);
            ctx.strokeStyle = p.series[0];
            ctx.lineWidth = 3;
            ctx.stroke();
        }
    }

    for (const n of scene.nodes) drawNode(ctx, n, p, now);

    if (scene.lasso) {
        const lx = Math.min(scene.lasso.x0, scene.lasso.x1);
        const ly = Math.min(scene.lasso.y0, scene.lasso.y1);
        const lw = Math.abs(scene.lasso.x1 - scene.lasso.x0);
        const lh = Math.abs(scene.lasso.y1 - scene.lasso.y0);
        roundRect(ctx, lx, ly, lw, lh, 8);
        ctx.fillStyle = withAlpha(p.series[0], 0.15);
        ctx.fill();
        ctx.strokeStyle = p.series[0];
        ctx.lineWidth = 1.5;
        ctx.stroke();
    }
    ctx.restore();

    for (const n of scene.nodes) drawLabel(ctx, n, p, now, vp);

    const menu = scene.menu;
    if (menu && menu.id !== '') {
        for (let i = 0; i < menu.items.length; i += 1) {
            const r = menuRowRect(menu, i, vp);
            const item = menu.items[i];
            roundRect(ctx, r.x, r.y, r.w, r.h - 4, 10);
            ctx.fillStyle = item.action === menu.active ? p.accent : p.card;
            ctx.fill();
            ctx.strokeStyle = item.action === menu.active ? p.foreground : p.primary;
            ctx.lineWidth = item.action === menu.active ? 2.5 : 1.5;
            ctx.stroke();
            ctx.fillStyle = p.foreground;
            ctx.font = '700 13px ui-sans-serif, system-ui, sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            const text = t(item.labelKey) || item.labelKey;
            ctx.fillText(fitLabel(ctx, text, r.w - 22), r.x + 12, r.y + (r.h - 4) / 2);
        }
    }

    const peek = scene.peek;
    if (peek && peek.id !== '') {
        const pn = nodeById(scene, peek.id);
        if (pn) {
            const r = peekRect(scene, pn);
            roundRect(ctx, r.x, r.y, r.w, r.h, 18);
            ctx.fillStyle = p.card;
            ctx.fill();
            ctx.strokeStyle = p.foreground;
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.fillStyle = p.foreground;
            ctx.font = '700 15px ui-sans-serif, system-ui, sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(fitLabel(ctx, pn.label, r.w - 24), r.x + 12, r.y + 12);
            ctx.font = '500 12px ui-sans-serif, system-ui, sans-serif';
            ctx.fillStyle = p.mutedForeground;
            for (let i = 0; i < peek.detail.length; i += 1) {
                ctx.fillText(fitLabel(ctx, peek.detail[i].text, r.w - 24), r.x + 12, r.y + MAP_PEEK_BASE - 16 + i * MAP_PEEK_ROW);
            }
            roundRect(ctx, r.x + 12, r.y + r.h - 38, 104, 27, 13);
            ctx.fillStyle = p.primary;
            ctx.fill();
            ctx.fillStyle = p.primaryForeground;
            ctx.font = '700 12px ui-sans-serif, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(t('flow.openLesson'), r.x + 64, r.y + r.h - 24);
        }
    }
}

export const MapSceneCanvas: React.FC<MapSceneCanvasProps> = ({
    scene,
    height = 400,
    interactive = true,
    description,
    title,
    className,
    mapPointerEvent,
    mapKeyEvent,
    mapZoomEvent,
    mapPanEvent,
    mapResizeEvent,
    'aria-label': ariaLabel,
    'aria-describedby': ariaDescribedby,
}) => {
    const eventBus = useEventBus();
    const { t } = useTranslate();
    const hostRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const sceneRef = useRef(scene);
    sceneRef.current = scene;
    const [size, setSize] = useState({ w: 0, h: 0 });
    const interactiveRef = useRef(interactive);
    interactiveRef.current = interactive;
    const emitRef = useRef<(name: string | undefined, payload: EventPayload) => void>(() => undefined);
    emitRef.current = (name, payload) => {
        if (name) eventBus.emit(`UI:${name}`, payload);
    };
    const pointersRef = useRef(new Map<number, { x: number; y: number }>());
    const pinchRef = useRef<{ dist: number; cx: number; cy: number } | null>(null);
    const pressRef = useRef<{ x: number; y: number; id: number; target: MapTarget } | null>(null);
    const holdRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const holdFiredRef = useRef(false);
    const lastTapRef = useRef<{ at: number; x: number; y: number; target: MapTarget } | null>(null);

    const localPoint = useCallback((clientX: number, clientY: number): MapScenePoint | null => {
        const c = canvasRef.current;
        if (!c) return null;
        const rect = c.getBoundingClientRect();
        return { x: clientX - rect.left, y: clientY - rect.top };
    }, []);

    const worldAt = useCallback((clientX: number, clientY: number): MapScenePoint | null => {
        const lp = localPoint(clientX, clientY);
        if (!lp) return null;
        return mapWorldPoint(sceneRef.current.viewport, lp.x, lp.y);
    }, [localPoint]);

    const pointerPayload = useCallback((phase: string, target: MapTarget, x: number, y: number, e: React.PointerEvent): EventPayload => ({
        phase, target, x, y,
        shift: e.shiftKey || e.metaKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey,
        touch: e.pointerType === 'touch',
    }), []);

    const clearHold = useCallback(() => {
        if (holdRef.current !== null) clearTimeout(holdRef.current);
        holdRef.current = null;
    }, []);

    const descId = React.useId();

    useEffect(() => {
        const host = hostRef.current;
        if (!host) return undefined;
        const measure = (): void => {
            const rect = host.getBoundingClientRect();
            const w = Math.max(0, Math.round(rect.width));
            const h = Math.max(0, Math.round(rect.height));
            setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
        };
        measure();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(measure);
        ro.observe(host);
        return () => ro.disconnect();
    }, []);

    useEffect(() => {
        if (size.w === 0 || size.h === 0) return;
        emitRef.current(mapResizeEvent, { w: size.w, h: size.h });
    }, [size.w, size.h, mapResizeEvent]);

    const draw = useCallback((now: number) => {
        const canvas = canvasRef.current;
        const ctx = canvas?.getContext('2d');
        if (!canvas || !ctx) return;
        const dpr = window.devicePixelRatio || 1;
        const w = Math.max(1, Math.round(size.w));
        const h = Math.max(1, Math.round(size.h));
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
            canvas.width = Math.round(w * dpr);
            canvas.height = Math.round(h * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const palette = hostRef.current ? readPalette(hostRef.current) : readPalette(canvas);
        drawScene(ctx, sceneRef.current, w, h, palette, now, t);
    }, [size.w, size.h, t]);

    useEffect(() => {
        draw(Date.now());
        if (!hasLiveMotion(sceneRef.current, Date.now())) return undefined;
        let frame = 0;
        const start = Date.now();
        const loop = (): void => {
            draw(Date.now());
            if (Date.now() - start < 1400) frame = requestAnimationFrame(loop);
        };
        frame = requestAnimationFrame(loop);
        return () => cancelAnimationFrame(frame);
    }, [scene, size.w, size.h, draw]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return undefined;
        const onWheel = (e: WheelEvent): void => {
            if (!interactiveRef.current) return;
            e.preventDefault();
            const lp = localPoint(e.clientX, e.clientY);
            if (!lp) return;
            const vp = sceneRef.current.viewport;
            const wp = mapWorldPoint(vp, lp.x, lp.y);
            const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
            emitRef.current(mapZoomEvent, { factor, x: wp.x, y: wp.y });
        };
        canvas.addEventListener('wheel', onWheel, { passive: false });
        return () => canvas.removeEventListener('wheel', onWheel);
    }, [localPoint, mapZoomEvent]);

    const endGesture = useCallback(() => {
        pointersRef.current.clear();
        pinchRef.current = null;
        pressRef.current = null;
        clearHold();
    }, [clearHold]);

    const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
        if (!interactiveRef.current) return;
        if (e.button === 2) return;
        const lp = localPoint(e.clientX, e.clientY);
        if (!lp) return;
        const scroll = sceneRef.current.viewport;
        const wp = mapWorldPoint(scroll, lp.x, lp.y);
        const target = hitMapTarget(sceneRef.current, wp.x, wp.y);
        pointersRef.current.set(e.pointerId, { x: lp.x, y: lp.y });
        if (pointersRef.current.size === 2) {
            clearHold();
            pressRef.current = null;
            const pts = [...pointersRef.current.values()];
            const dx = pts[1].x - pts[0].x;
            const dy = pts[1].y - pts[0].y;
            pinchRef.current = { dist: Math.max(1, Math.hypot(dx, dy)), cx: (pts[0].x + pts[1].x) / 2, cy: (pts[0].y + pts[1].y) / 2 };
            emitRef.current(mapPointerEvent, { ...pointerPayload('cancel', { type: 'ground', id: '' }, wp.x, wp.y, e) });
            return;
        }
        if (pointersRef.current.size > 2) return;
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer capture is best effort */ }
        pressRef.current = { x: lp.x, y: lp.y, id: e.pointerId, target };
        holdFiredRef.current = false;
        emitRef.current(mapPointerEvent, pointerPayload('down', target, wp.x, wp.y, e));
        if (e.pointerType === 'touch' || e.pointerType === 'mouse' || e.pointerType === 'pen') {
            clearHold();
            holdRef.current = setTimeout(() => {
                holdRef.current = null;
                const cur = pressRef.current;
                if (!cur || cur.id !== e.pointerId) return;
                holdFiredRef.current = true;
                const w = mapWorldPoint(sceneRef.current.viewport, cur.x, cur.y);
                const tgt = hitMapTarget(sceneRef.current, w.x, w.y);
                emitRef.current(mapPointerEvent, { ...pointerPayload('hold', tgt, w.x, w.y, e) });
            }, 520);
        }
    };

    const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
        const lp = localPoint(e.clientX, e.clientY);
        if (!lp) return;
        const ptrs = pointersRef.current;
        if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x: lp.x, y: lp.y });
        if (ptrs.size >= 2 && pinchRef.current) {
            const pts = [...ptrs.values()];
            const dx = pts[1].x - pts[0].x;
            const dy = pts[1].y - pts[0].y;
            const dist = Math.max(1, Math.hypot(dx, dy));
            const cx = (pts[0].x + pts[1].x) / 2;
            const cy = (pts[0].y + pts[1].y) / 2;
            const prev = pinchRef.current;
            const zoom = sceneRef.current.viewport.zoom > 0 ? sceneRef.current.viewport.zoom : 1;
            const wp = mapWorldPoint(sceneRef.current.viewport, cx, cy);
            if (Math.abs(dist - prev.dist) > 0.01) emitRef.current(mapZoomEvent, { factor: dist / prev.dist, x: wp.x, y: wp.y });
            if (Math.abs(cx - prev.cx) > 0.01 || Math.abs(cy - prev.cy) > 0.01) {
                emitRef.current(mapPanEvent, { dx: -(cx - prev.cx) / zoom, dy: -(cy - prev.cy) / zoom });
            }
            pinchRef.current = { dist, cx, cy };
            return;
        }
        if (!interactiveRef.current) return;
        const wp = mapWorldPoint(sceneRef.current.viewport, lp.x, lp.y);
        const target = hitMapTarget(sceneRef.current, wp.x, wp.y);
        if (pressRef.current && Math.hypot(lp.x - pressRef.current.x, lp.y - pressRef.current.y) > 6) clearHold();
        emitRef.current(mapPointerEvent, pointerPayload('move', target, wp.x, wp.y, e));
    };

    const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>): void => {
        const lp = localPoint(e.clientX, e.clientY);
        if (!lp) return;
        const hadPinch = pinchRef.current !== null;
        pointersRef.current.delete(e.pointerId);
        clearHold();
        if (hadPinch) {
            if (pointersRef.current.size < 2) pinchRef.current = null;
            return;
        }
        if (!interactiveRef.current) { endGesture(); return; }
        const wp = mapWorldPoint(sceneRef.current.viewport, lp.x, lp.y);
        const target = hitMapTarget(sceneRef.current, wp.x, wp.y);
        emitRef.current(mapPointerEvent, pointerPayload('up', target, wp.x, wp.y, e));

        const press = pressRef.current;
        const now = Date.now();
        const isTap = press !== null && Math.hypot(lp.x - press.x, lp.y - press.y) <= 6 && !holdFiredRef.current;
        if (isTap) {
            const last = lastTapRef.current;
            if (last && now - last.at <= 320 && Math.hypot(lp.x - last.x, lp.y - last.y) <= 8 && last.target.id === target.id) {
                emitRef.current(mapPointerEvent, pointerPayload('double', target, wp.x, wp.y, e));
                lastTapRef.current = null;
            } else {
                lastTapRef.current = { at: now, x: lp.x, y: lp.y, target };
            }
        } else {
            lastTapRef.current = null;
        }
        pressRef.current = null;
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    };

    const onPointerCancel = (e: React.PointerEvent<HTMLCanvasElement>): void => {
        const lp = localPoint(e.clientX, e.clientY);
        pointersRef.current.delete(e.pointerId);
        clearHold();
        pinchRef.current = null;
        pressRef.current = null;
        if (!lp) return;
        const wp = mapWorldPoint(sceneRef.current.viewport, lp.x, lp.y);
        emitRef.current(mapPointerEvent, pointerPayload('cancel', { type: 'ground', id: '' }, wp.x, wp.y, e));
    };

    const onContextMenu = (e: React.MouseEvent<HTMLCanvasElement>): void => {
        if (!interactiveRef.current) return;
        e.preventDefault();
        const wp = worldAt(e.clientX, e.clientY);
        if (!wp) return;
        const target = hitMapTarget(sceneRef.current, wp.x, wp.y);
        emitRef.current(mapPointerEvent, {
            phase: 'context', target, x: wp.x, y: wp.y,
            shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey, touch: false,
        });
    };

    const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
        if (!interactiveRef.current) return;
        const nav = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab', ' ', 'Enter', 'Escape', 'Delete', 'Backspace', '+', '-', '0'];
        if (nav.includes(e.key)) e.preventDefault();
        emitRef.current(mapKeyEvent, { key: e.key, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey });
    };

    return (
        <div
            ref={hostRef}
            className={`relative w-full overflow-hidden rounded-container border border-border bg-background ${className ?? ''}`}
            style={{ height }}
            tabIndex={0}
            role="application"
            aria-label={ariaLabel ?? title}
            aria-describedby={description ? descId : ariaDescribedby}
            onKeyDown={onKeyDown}
        >
            <canvas
                ref={canvasRef}
                data-map-scene=""
                style={{ width: '100%', height: '100%', display: 'block', touchAction: 'none' }}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerCancel}
                onContextMenu={onContextMenu}
            />
            {description ? <span id={descId} className="sr-only">{description}</span> : null}
        </div>
    );
};

MapSceneCanvas.displayName = 'MapSceneCanvas';
