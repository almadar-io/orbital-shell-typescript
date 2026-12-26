'use client';
/**
 * `draw-shape` — the neutral vector-fill/stroke drawable atom (dimension-agnostic).
 *
 * ONE descriptor (`DrawShapeProps`, grounded in core `ScenePos`) with TWO
 * backends: `paintShape` (2D, here) and a ground-plane mesh in orbital-canvas's 3D scene.
 * Paints a cell footprint, an axis-aligned rect, an ellipse, a poly, or an SVG
 * path at a scene position, fill and/or stroke. Genre uses (tile fallback, iso/hex
 * diamond fallback, cell highlight, feature disc, unit selection ring, unit
 * fallback circle, ground/ghost discs, solid backgrounds, side-view platform
 * rects, hand-authored vector art) are all this atom with different
 * `shape`/`anchor`/geometry — composed in `.lolo`, not here. The React component renders `null`; it exists so the pattern pipeline
 * registers a `draw-shape` pattern and standalone pages stay inspectable.
 */
import type React from 'react';
import type { ScenePos } from '@almadar/core';
import type { PaintStyle, PainterGradient, PainterGradientStop } from '../../../lib/painter2d';
import type { DrawableAnchor, DrawableBase, PaintFn } from '../../../lib/drawable/contract';
import { isValidScenePos } from '../../../lib/drawable/contract';
import { DrawableRegistryContext } from '../../../lib/drawable/registry';
import { useContext } from 'react';
import type { Point } from '../../../core';

export type ShapeKind = 'cell' | 'rect' | 'ellipse' | 'poly' | 'path' | 'capsule' | 'arc' | 'polygon';

/** Composite modes a shape may blend with — the canvas `globalCompositeOperation` set, spelled out so the pattern schema carries a real enum. */
export type DrawShapeBlendMode =
    | 'source-over'
    | 'lighter'
    | 'multiply'
    | 'screen'
    | 'overlay'
    | 'darken'
    | 'lighten'
    | 'color-dodge'
    | 'color-burn'
    | 'hard-light'
    | 'soft-light'
    | 'difference'
    | 'exclusion'
    | 'hue'
    | 'saturation'
    | 'color'
    | 'luminosity'
    | 'source-atop'
    | 'destination-over'
    | 'destination-out'
    | 'xor';

/** One gradient color stop; `offset` is 0..1 along the gradient axis. */
export type DrawShapeGradientStop = PainterGradientStop;

/**
 * A gradient fill in world units relative to the cell's projected top-left —
 * same coordinate convention as `points` and `d`. Overrides `fill` when present.
 */
export interface DrawShapeGradient {
    kind: 'linear' | 'radial' | 'conic';
    /** Linear start point in world units. */
    from?: Point;
    /** Linear end point in world units. */
    to?: Point;
    /** Radial/conic center in world units. */
    center?: Point;
    /** Radial radius in world units. */
    radius?: number;
    /** Conic start angle in radians. */
    angle?: number;
    /** Ordered color stops. */
    stops: DrawShapeGradientStop[];
}

/**
 * A repeating texture painted OVER the fill, clipped to the same geometry —
 * procedural grain (`noise`) or a tiling image. `scale` is painter-px per noise
 * cell (default 2) / an image scale multiplier; grain stays constant-px under
 * group scale, like strokes.
 */
export interface DrawShapeFillPattern {
    kind: 'noise' | 'image';
    /** Image pattern URL (`kind: 'image'`). */
    url?: string;
    scale?: number;
    /** Noise speckle max alpha (default 0.12). */
    alpha?: number;
    /** Noise speckle color (default black). */
    color?: string;
}

/** A soft glow / drop-shadow behind the shape; `blur` is in world units. */
export interface DrawShapeShadow {
    color: string;
    blur: number;
}

/**
 * One keyframe of a {@link DrawShapeAnimation}: `at` is the 0..1 position in
 * the cycle; every other field overrides the shape's base prop at that moment.
 */
export interface DrawShapeKeyframe {
    at: number;
    offsetX?: number;
    offsetY?: number;
    rotate?: number;
    opacity?: number;
    radiusX?: number;
    radiusY?: number;
    width?: number;
    height?: number;
    strokeWidth?: number;
    strokeDashOffset?: number;
    blur?: number;
    fill?: string;
    stroke?: string;
    shadow?: DrawShapeShadow;
}

/**
 * Declarative keyframe animation for a drawable. The host runs a paint clock
 * while any drawable declares one; numeric tracks lerp between keyframes,
 * string tracks hold the previous keyframe's value, `shadow` lerps `blur` and
 * holds `color`. A track starts from the shape's base prop until its first
 * keyframe defines it.
 */
export interface DrawShapeAnimation {
    /** One cycle length in ms. */
    durationMs: number;
    /** Epoch-ms instant on the paint clock the animation starts at (the clock of `draw-emitter`'s `startMs`); before it the first keyframe shows, and with no clock the end state. Absent: it runs from the scene clock. */
    startMs?: number;
    /** Loop the cycle (default true); false plays once and holds the final keyframes. */
    loop?: boolean;
    /** Keyframes ordered by `at` (0..1). */
    keyframes: DrawShapeKeyframe[];
}

/** Rounded-rect corner treatment: `round`, `bevel`, `notch` or `scoop`. */
export type DrawShapeCornerKind = 'round' | 'bevel' | 'notch' | 'scoop';

/** Per-corner radii for a `rect` (top-left, top-right, bottom-right, bottom-left) and how each corner is cut. */
export interface DrawShapeCorners {
    /** Radii in px: top-left, top-right, bottom-right, bottom-left. */
    radius: number[];
    /** Corner treatment. */
    kind?: DrawShapeCornerKind;
}

/** A shader fill (orbital painter): the program's WGSL declares `fn shade(px: Pixel) -> vec4<f32>`. */
export interface DrawShapeMaterial {
    /** WGSL source defining `shade`. */
    wgsl: string;
    /** Up to 8 numeric parameters the shader reads as `a` and `b`. */
    params: number[];
    /** True asks for a frame every tick (the shader reads `time`); otherwise it redraws on change and pointer movement. */
    live: boolean;
    /** Ids of render targets (a `draw-group` with `target`) the material samples; the first four are `target_a` to `target_d` at `@group(1)` (premultiplied alpha), an unused slot is transparent. */
    targets?: string[];
    /** How the target sampler addresses outside 0..1: `clamp` (default) holds the edge, `repeat` tiles the texture. */
    wrap?: 'clamp' | 'repeat';
}

/** What a shape shows behind itself (orbital painter): the frame painted so far under the shape's rect, blurred by a separable Gaussian of sigma `blur / 2`, saturated and tinted, masked by the shape's coverage; the fill and stroke then paint over it. A material reads it as `Pixel.behind` (straight alpha, zero without a backdrop). SDF shape kinds only; a backdrop shape ends its SDF batch. */
export interface DrawShapeBackdrop {
    /** Blur radius in px (>= 0); the Gaussian's sigma is half of it. */
    blur: number;
    /** CSS colour composited over the blurred frame. */
    tint?: string;
    /** Colour saturation of the blurred frame (default 1, 0 is gray). */
    saturate?: number;
}

export interface DrawShapeProps extends DrawableBase {
    type: 'draw-shape';
    shape: ShapeKind;
    /** Logical scene position; the projector maps it to pixels / world. */
    position: ScenePos;
    /** How the shape aligns to its projected position. Default varies by `shape`. */
    anchor?: DrawableAnchor;
    /** Rect width in world units (fractions of `projector.tileWidth`). */
    width?: number;
    /** Rect height in world units (fractions of `projector.tileWidth`). */
    height?: number;
    /** Ellipse horizontal radius in world units (fractions of `projector.tileWidth`). */
    radiusX?: number;
    /** Ellipse vertical radius in world units; omitted → `radiusX` (a circle). */
    radiusY?: number;
    /** Fine nudge in world units — applies to every shape kind except `cell` (rect/ellipse from their anchor point; poly/path from the projected top-left). */
    offsetX?: number;
    offsetY?: number;
    /** Poly vertices as world-unit offsets relative to the cell's projected top-left. */
    points?: Point[];
    /** SVG path data in world units relative to the cell's projected top-left — same coordinate convention as `points`. */
    d?: string;
    /** `path` only: multiplier on the path's coordinates before projection (default 1), so a 24-unit icon draws at any size. Orbital painter. */
    scale?: number;
    fill?: string;
    /** Gradient fill in world units; overrides `fill` when present. */
    gradient?: DrawShapeGradient;
    /** Repeating texture painted over the fill (grain / tiling image). */
    fillPattern?: DrawShapeFillPattern;
    stroke?: string;
    strokeWidth?: number;
    /** Gradient stroke in world units; overrides `stroke` when present. */
    strokeGradient?: DrawShapeGradient;
    /** Dash pattern in painter-px (constant under group scale, like `strokeWidth`). */
    strokeDash?: number[];
    /** Dash phase offset in painter-px; animatable (marching ants). */
    strokeDashOffset?: number;
    /** Composite/blend mode for this shape's draws (`lighter`, `multiply`, `screen`, …). */
    blendMode?: DrawShapeBlendMode;
    /** Gaussian blur in painter-px. Expensive — forces an intermediate raster; use sparingly. */
    blur?: number;
    /** Rotation in radians (painter units, same as `draw-group`), about `pivot`. */
    rotate?: number;
    /** Rotation pivot in world units relative to the cell's projected top-left; default `{x:0.5, y:0.5}` (cell center). */
    pivot?: Point;
    /** Soft glow / drop-shadow behind the shape; `blur` in world units. */
    shadow?: DrawShapeShadow;
    /** Keyframe animation over this shape's props; the host runs a paint clock while present. */
    animation?: DrawShapeAnimation;
    /** 0..1 opacity. */
    opacity?: number;
    /** Per-corner radii and corner kind (`rect` only; orbital painter). */
    corners?: DrawShapeCorners;
    /** Arc start angle in radians (`arc`: centred in the box, radius = min(width, height)/2). */
    startAngle?: number;
    /** Arc sweep in radians. */
    sweep?: number;
    /** Arc thickness in px. */
    thickness?: number;
    /** Polygon side count, at least 3 (`polygon`: inscribed in the box). */
    sides?: number;
    /** Polygon inner-vertex ratio, 0..1; 1 is a regular polygon, below 1 alternates inner vertices (a star). */
    starRatio?: number;
    /** Shader fill (orbital painter). */
    material?: DrawShapeMaterial;
    /** Frame-so-far blur behind the shape (orbital painter). */
    backdrop?: DrawShapeBackdrop;
}

/** The keyframe fields that lerp; everything else steps (holds the previous keyframe). */
const NUMERIC_TRACKS = [
    'offsetX',
    'offsetY',
    'rotate',
    'opacity',
    'radiusX',
    'radiusY',
    'width',
    'height',
    'strokeWidth',
    'strokeDashOffset',
    'blur',
] as const;

/** True when this animation has something to play. */
export function isAnimatedShape(node: DrawShapeProps): boolean {
    return Boolean(node.animation && node.animation.durationMs > 0 && node.animation.keyframes.length > 0);
}

/** How far into its timeline an animation is at page-clock `timeMs`; `startMs` is on the epoch clock. */
function animationElapsed(anim: DrawShapeAnimation, timeMs: number): number {
    return anim.startMs === undefined ? timeMs : Math.max(0, performance.timeOrigin + timeMs - anim.startMs);
}

/** True while a paint later than `timeMs` would still differ. */
export function isShapeMoving(node: DrawShapeProps, timeMs: number): boolean {
    const anim = node.animation;
    if (!anim || !isAnimatedShape(node)) return false;
    return anim.loop !== false || animationElapsed(anim, timeMs) < anim.durationMs;
}

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;

/**
 * Resolve the animated view of `node` at wall-clock `timeMs`. Pure: returns a
 * merged copy (or `node` itself when it has no playable animation). Each track
 * interpolates between the keyframes that define it; before its first defining
 * keyframe the base prop holds.
 */
export function applyShapeAnimation(node: DrawShapeProps, timeMs: number): DrawShapeProps {
    const anim = node.animation;
    if (!anim || !(anim.durationMs > 0) || anim.keyframes.length === 0) return node;
    const frames = [...anim.keyframes].sort((a, b) => a.at - b.at);
    const cycle = animationElapsed(anim, timeMs) / anim.durationMs;
    const t = anim.loop === false ? Math.min(cycle, 1) : cycle - Math.floor(cycle);

    const out: DrawShapeProps = { ...node };
    const trackValue = <K extends keyof DrawShapeKeyframe>(key: K): DrawShapeKeyframe[K] | undefined => {
        const defined = frames.filter((f) => f[key] !== undefined);
        if (defined.length === 0) return undefined;
        let prev: DrawShapeKeyframe | undefined;
        let next: DrawShapeKeyframe | undefined;
        for (const f of defined) {
            if (f.at <= t) prev = f;
            else if (!next) next = f;
        }
        if (!prev) return defined[0][key];
        if (!next) return prev[key];
        const span = next.at - prev.at;
        const k = span > 0 ? (t - prev.at) / span : 1;
        const a = prev[key];
        const b = next[key];
        if (typeof a === 'number' && typeof b === 'number') return lerp(a, b, k) as DrawShapeKeyframe[K];
        return a;
    };

    for (const key of NUMERIC_TRACKS) {
        const v = trackValue(key);
        if (v !== undefined) out[key] = v as number;
    }
    const fill = trackValue('fill');
    if (fill !== undefined) out.fill = fill;
    const stroke = trackValue('stroke');
    if (stroke !== undefined) out.stroke = stroke;
    const shadowFrames = frames.filter((f) => f.shadow !== undefined);
    if (shadowFrames.length > 0) {
        const sh = trackValue('shadow');
        if (sh !== undefined) {
            let prevSh: DrawShapeKeyframe | undefined;
            let nextSh: DrawShapeKeyframe | undefined;
            for (const f of shadowFrames) {
                if (f.at <= t) prevSh = f;
                else if (!nextSh) nextSh = f;
            }
            if (prevSh?.shadow && nextSh?.shadow) {
                const span = nextSh.at - prevSh.at;
                const k = span > 0 ? (t - prevSh.at) / span : 1;
                out.shadow = { color: prevSh.shadow.color, blur: lerp(prevSh.shadow.blur, nextSh.shadow.blur, k) };
            } else {
                out.shadow = sh;
            }
        }
    }
    return out;
}

/** Map a world-unit gradient to painter pixel space (`origin` + world × `scale`); undefined when its required geometry is missing. */
function gradientStyle(g: DrawShapeGradient, ox: number, oy: number, scale: number): PainterGradient | undefined {
    if (g.kind === 'linear') {
        if (!g.from || !g.to) return undefined;
        return {
            kind: 'linear',
            x1: ox + g.from.x * scale,
            y1: oy + g.from.y * scale,
            x2: ox + g.to.x * scale,
            y2: oy + g.to.y * scale,
            stops: g.stops,
        };
    }
    if (g.kind === 'conic') {
        if (!g.center) return undefined;
        return {
            kind: 'conic',
            cx: ox + g.center.x * scale,
            cy: oy + g.center.y * scale,
            angle: g.angle ?? 0,
            stops: g.stops,
        };
    }
    if (!g.center || g.radius === undefined) return undefined;
    return {
        kind: 'radial',
        cx: ox + g.center.x * scale,
        cy: oy + g.center.y * scale,
        r: g.radius * scale,
        stops: g.stops,
    };
}

/** Map a fill pattern to a painter style; `unit` is the transform scale to compensate (grain stays constant-px). */
function patternStyle(p: DrawShapeFillPattern, unit: number): PaintStyle | undefined {
    if (p.kind === 'image') {
        if (!p.url) return undefined;
        return { kind: 'image', url: p.url, scale: (p.scale ?? 1) / unit };
    }
    return { kind: 'noise', scale: (p.scale ?? 2) / unit, alpha: p.alpha, color: p.color };
}

/** Paint a {@link DrawShapeProps}. Skips a draw when its required geometry is missing — never throws. */
export const paintShape: PaintFn<DrawShapeProps> = (painter, rawNode, dctx) => {
    const node = dctx.time > 0 ? applyShapeAnimation(rawNode, dctx.time) : rawNode;
    if (!isValidScenePos(node.position)) return;
    painter.save();
    if (node.opacity !== undefined && node.opacity !== 1) painter.setAlpha(node.opacity);

    const origin = dctx.projector.project(node.position);
    const tileWidth = dctx.projector.tileWidth;
    // strokeWidth and shadow.blur are painter-px by contract: an enclosing
    // draw-group's transform scale must not fatten lines (strokes divide by it),
    // while ctx shadowBlur ignores the transform entirely (blur multiplies by it).
    const groupScale = dctx.groupScale ?? 1;
    const strokePx = (node.strokeWidth ?? 1) / groupScale;
    if (node.blendMode) painter.setBlend(node.blendMode);
    if (node.strokeDash && node.strokeDash.length > 0) {
        painter.setLineDash(
            node.strokeDash.map((v) => v / groupScale),
            (node.strokeDashOffset ?? 0) / groupScale,
        );
    }
    if (node.blur !== undefined && node.blur > 0) painter.setBlur(node.blur / groupScale);
    if (node.rotate) {
        const pivot = node.pivot ?? { x: 0.5, y: 0.5 };
        const px = origin.x + pivot.x * tileWidth;
        const py = origin.y + pivot.y * tileWidth;
        painter.translate(px, py);
        painter.rotate(node.rotate);
        painter.translate(-px, -py);
    }
    if (node.shadow) painter.setShadow({ color: node.shadow.color, blur: node.shadow.blur * tileWidth * groupScale });
    // SVG sentinel: 'none' means no paint — an invalid canvas style assignment
    // would silently keep the previous fill/stroke and paint with a stale color.
    const fill = node.fill === 'none' ? undefined : node.fill;
    const stroke = node.stroke === 'none' ? undefined : node.stroke;
    // Gradient coords live in painter user space: px for the untransformed cases,
    // raw world units for `path` (whose ctx is translated+scaled below).
    const pxFill: PaintStyle | undefined = node.gradient
        ? gradientStyle(node.gradient, origin.x, origin.y, tileWidth) ?? fill
        : fill;
    const pxStroke: PaintStyle | undefined = node.strokeGradient
        ? gradientStyle(node.strokeGradient, origin.x, origin.y, tileWidth) ?? stroke
        : stroke;
    const patFill = node.fillPattern ? patternStyle(node.fillPattern, groupScale) : undefined;

    switch (node.shape) {
        case 'cell': {
            const pts = dctx.projector.cellPath(node.position);
            if (pxFill) painter.fillPoly(pts, pxFill);
            if (patFill) painter.fillPoly(pts, patFill);
            if (pxStroke) painter.strokePoly(pts, pxStroke, strokePx, true);
            break;
        }
        case 'rect': {
            const p = dctx.projector.anchorPoint(node.position, node.anchor ?? 'top-left');
            const tw = dctx.projector.tileWidth;
            const x = p.x + (node.offsetX ?? 0) * tw;
            const y = p.y + (node.offsetY ?? 0) * tw;
            const w = (node.width ?? 0) * tw;
            const h = (node.height ?? 0) * tw;
            if (pxFill) painter.fillRect(x, y, w, h, pxFill);
            if (patFill) painter.fillRect(x, y, w, h, patFill);
            if (pxStroke) painter.strokeRect(x, y, w, h, pxStroke, strokePx);
            break;
        }
        case 'ellipse': {
            const p = dctx.projector.anchorPoint(node.position, node.anchor ?? 'ground');
            const tw = dctx.projector.tileWidth;
            const cx = p.x + (node.offsetX ?? 0) * tw;
            const cy = p.y + (node.offsetY ?? 0) * tw;
            const rx = (node.radiusX ?? 0) * tw;
            // radiusY defaults to radiusX (a circle) — in WORLD units, before the
            // px scale; `?? rx` post-scale double-multiplied by tw (full-height bars).
            const ry = (node.radiusY ?? node.radiusX ?? 0) * tw;
            if (pxFill) painter.fillEllipse(cx, cy, rx, ry, pxFill);
            if (patFill) painter.fillEllipse(cx, cy, rx, ry, patFill);
            if (pxStroke) painter.strokeEllipse(cx, cy, rx, ry, pxStroke, strokePx);
            break;
        }
        case 'poly': {
            const pts = (node.points ?? []).map((pt) => ({
                x: origin.x + ((node.offsetX ?? 0) + pt.x) * tileWidth,
                y: origin.y + ((node.offsetY ?? 0) + pt.y) * tileWidth,
            }));
            if (pxFill) painter.fillPoly(pts, pxFill);
            if (patFill) painter.fillPoly(pts, patFill);
            if (pxStroke) painter.strokePoly(pts, pxStroke, strokePx, true);
            break;
        }
        case 'path': {
            if (!node.d) break;
            painter.translate(origin.x + (node.offsetX ?? 0) * tileWidth, origin.y + (node.offsetY ?? 0) * tileWidth);
            painter.scale(tileWidth, tileWidth);
            // The scaled transform magnifies dash/blur/pattern px — compensate like strokeWidth.
            if (node.strokeDash && node.strokeDash.length > 0) {
                painter.setLineDash(
                    node.strokeDash.map((v) => v / (groupScale * tileWidth)),
                    (node.strokeDashOffset ?? 0) / (groupScale * tileWidth),
                );
            }
            if (node.blur !== undefined && node.blur > 0) painter.setBlur(node.blur / (groupScale * tileWidth));
            const localFill: PaintStyle | undefined = node.gradient
                ? gradientStyle(node.gradient, 0, 0, 1) ?? fill
                : fill;
            const localStroke: PaintStyle | undefined = node.strokeGradient
                ? gradientStyle(node.strokeGradient, 0, 0, 1) ?? stroke
                : stroke;
            const localPat = node.fillPattern ? patternStyle(node.fillPattern, groupScale * tileWidth) : undefined;
            if (localFill) painter.fillPath(node.d, localFill);
            if (localPat) painter.fillPath(node.d, localPat);
            // Undo the transform scale so strokeWidth stays in px like strokePoly.
            if (localStroke) painter.strokePath(node.d, localStroke, strokePx / tileWidth);
            break;
        }
    }

    painter.restore();
};

/** Registry/standalone stub — the host paints this atom; the DOM renders nothing.
 *  When composed as a React child of a draw-host (Canvas2D), registers its
 *  descriptor via context so the host paints it. */
export function DrawShape(props: DrawShapeProps): React.JSX.Element | null {
    const register = useContext(DrawableRegistryContext);
    if (register) {
        const { opacity, ...rest } = props;
        const node: DrawShapeProps = {
            ...rest,
            type: 'draw-shape',
            ...(opacity !== undefined && opacity > 0 ? { opacity } : {}),
        };
        register(node);
    }
    return null;
}

export default DrawShape;
