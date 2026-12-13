/**
 * Drawable contract — the shared vocabulary every neutral drawable primitive
 * (the `draw-sprite`/`draw-shape`/`draw-text` atoms, `draw-sprite-layer`/
 * `draw-shape-layer` molecules) is authored against. A drawable is a pure
 * descriptor the canvas HOST walks and paints via the portable {@link Painter2D}
 * seam — no `CanvasRenderingContext2D`, no DOM. Genre (a "unit"/"tile"/
 * "highlight") is a `.lolo` COMPOSITION of these, never its own primitive.
 *
 * A position is a core `ScenePos` (logical scene space). The host's {@link Projector}
 * maps it to pixels; primitives never do projection math themselves. Because the
 * `ScenePos` type identity is what pattern-sync stamps as the `drawable`
 * capability, every drawable descriptor's `position` MUST be a core `ScenePos`.
 */
import type { Asset, ScenePos } from '@almadar/core';
import type { Painter2D, PainterPoint } from '../painter2d';

/**
 * How a drawable aligns to its projected position.
 * - `top-left` — the cell's top-left corner (tiles).
 * - `ground`   — the cell's ground point, bottom-center of the drawable (units/features).
 * - `center`   — the cell's visual center (effects).
 */
export type DrawableAnchor = 'top-left' | 'ground' | 'center';

/**
 * Maps logical scene coordinates to pixel space for one projection (iso/hex/flat/free).
 * Owns ALL projection geometry so the primitives stay projection-agnostic. The host
 * applies the camera transform on the painter around the walk; the projector is
 * pre-camera (logical→cell-pixel).
 */
export interface Projector {
    /** Cell top-left in pixels. */
    project(pos: ScenePos): PainterPoint;
    /** The pixel reference point for an anchor (see {@link DrawableAnchor}). */
    anchorPoint(pos: ScenePos, anchor: DrawableAnchor): PainterPoint;
    /** The cell footprint polygon — a rect (square grids) or a diamond (iso/hex). */
    cellPath(pos: ScenePos): PainterPoint[];
    /** Cell width in source-px tile-space — the board's native tile width for grid layouts (`flat`/`iso`/`hex`), 1 for `free`/`side` (world-pixel-direct). The host camera applies the on-screen zoom once. */
    readonly tileWidth: number;
    /** Cell floor height in source-px tile-space (`tileWidth / 2` for grid layouts, 1 for `free`/`side`). */
    readonly floorHeight: number;
    /** Diamond-top offset in source-px tile-space (where the iso diamond starts in the sprite). */
    readonly diamondTopY: number;
    /** Render scale factor. */
    /** True for square-pitch grids (`flat`/`free`); false for diamond (iso/hex). */
    readonly squareGrid: boolean;
    /** True for world-pixel-direct layouts (`free`/`side`); false for tile grids (`flat`/`iso`/`hex`). */
    readonly worldPixelDirect: boolean;
}

/**
 * True when `pos` is a usable scene position (finite numeric x/y). A drawable
 * whose position expression resolved to nothing renders nothing — one malformed
 * item must never blank a board, mirroring the unresolvable-asset contract.
 */
export function isValidScenePos(pos: ScenePos | undefined): pos is ScenePos {
    return Number.isFinite(pos?.x) && Number.isFinite(pos?.y);
}

/** How a sprite drawable's placement + asset read before any fetch: an
 *  invalid position draws nothing; an asset with no url can never load, so
 *  both backends draw the fallback (never an invisible hole). */
export type SpriteAssetState = 'invalid-position' | 'asset-unset' | 'ready';

export function spriteAssetState(node: { position?: ScenePos; asset?: Partial<Asset> }): SpriteAssetState {
    if (!isValidScenePos(node.position)) return 'invalid-position';
    return typeof node.asset?.url === 'string' && node.asset.url.length > 0 ? 'ready' : 'asset-unset';
}

/** Fill / stroke of the unresolvable-asset fallback, shared by the 2D and 3D backends. */
export const SPRITE_FALLBACK_FILL = '#9b8f7f';
export const SPRITE_FALLBACK_STROKE = '#5e564b';

/** Per-frame context handed to every paint fn. */
export interface DrawContext {
    projector: Projector;
    /** Animation clock in ms (0 when static). Reserved for a LOLO-driven pulse/breathe input. */
    time: number;
    /** Force a host re-draw once an async resource (image / atlas JSON) has loaded. */
    invalidate: () => void;
    /**
     * Accumulated `draw-group` scale on the painter transform (1 / undefined outside
     * groups). `strokeWidth` and `shadow.blur` are contractually painter-px, so shape
     * painters compensate against this — geometry scales with the group, line weights
     * and glows do not. The host camera zoom is deliberately NOT included.
     */
    groupScale?: number;
    /** Resolved theme body font family for canvas text; hosts that can resolve CSS vars supply it. */
    fontFamily?: string;
}

/** The minimal geometry a sprite-like descriptor declares for placement. */
export interface SpritePlacement {
    position: ScenePos;
    anchor?: DrawableAnchor;
    /** Draw width in world units (fractions of `projector.tileWidth`). */
    width?: number;
    /** Draw height in world units (fractions of `projector.tileWidth`). */
    height?: number;
}

export interface SpriteRect {
    x: number;
    y: number;
    w: number;
    h: number;
}

/**
 * The painted rectangle of a sprite-like descriptor — the ONE anchor/size math,
 * shared by the sprite painter (destination rect) and the hit-test (pointer
 * containment) so a click always resolves against exactly what was painted.
 * Default size is one cell on tile grids; `free`/`side` callers pass explicit
 * sizes (their painter falls back to native texture px only when omitted, which
 * no descriptor-driven board does).
 */
export function spriteRect(projector: Projector, node: SpritePlacement, natural?: { w: number; h: number }): SpriteRect {
    const tw = projector.tileWidth;
    const fallbackW = projector.worldPixelDirect ? (natural?.w ?? 0) : tw;
    const fallbackH = projector.worldPixelDirect ? (natural?.h ?? 0) : tw;
    const w = node.width !== undefined ? node.width * tw : fallbackW;
    const h = node.height !== undefined ? node.height * tw : fallbackH;
    const anchor: DrawableAnchor = node.anchor ?? 'top-left';
    const p = projector.anchorPoint(node.position, anchor);
    return {
        x: anchor === 'top-left' ? p.x : p.x - w / 2,
        y: anchor === 'ground' ? p.y - h : anchor === 'center' ? p.y - h / 2 : p.y,
        w,
        h,
    };
}

/** Accessibility node a drawable carries; the orbital painter holds it for the accessibility export. */
export interface DrawableSemantic {
    /** Accessibility role (`button`, `switch`, `slider`, ...). */
    role: string;
    /** Accessible name, as text. A node takes its name from `name` or from `labelledBy`, never both. */
    name?: string;
    /** The id of a `draw-text` whose painted text is this node's accessible name (as ARIA `aria-labelledby`), so a name translated where it is painted reads the same to assistive technology. */
    labelledBy?: string;
    /** Current value, as text. A node takes its value from `value` or from `valueFrom`, never both. */
    value?: string;
    /** The id of a `draw-text` whose painted text is this node's value (a combobox's shown choice), so a value translated where it is painted reads the same to assistive technology. */
    valueFrom?: string;
    /** Checked state for toggles. */
    checked?: boolean;
    /** The control is disabled. */
    disabled?: boolean;
    /** Reading and tab order in the semantic tree; ties keep paint order. */
    order?: number;
    /** This node holds the program's focus; the host mirrors it to the platform (accessibility focus, input-method session for a `textbox`). */
    focused?: boolean;
    /** `textbox` only: caret index in characters (Unicode scalar values) into `value`. */
    caret?: number;
    /** `textbox` only: start of the selected range, in characters. */
    selectionStart?: number;
    /** `textbox` only: end of the selected range, in characters. */
    selectionEnd?: number;
    /** `textbox` only: multi-line input. */
    multiline?: boolean;
}

/** Spring a drawable follows when a repaint changes its animatable fields (orbital painter). */
export interface DrawableSpring {
    /** Spring stiffness. */
    stiffness: number;
    /** Spring damping. */
    damping: number;
}

/** The orbital painter's layering props live on `draw-shape` (`backdrop`, `material.targets`), `draw-group` (`target`) and `draw-sprite` (`texture: "target:<id>"`); the TypeScript painter paints none of them. */

/** Common shape of every drawable descriptor. `type` keys the host's paint dispatch. */
export interface DrawableBase {
    type: string;
    /**
     * Optional hit-test handle. When a board authors a per-entity id here (e.g.
     * `id: (object/get @u id)` on a unit sprite), the canvas host indexes the
     * descriptor's `ScenePos → id` and resolves a pointer/raycast at that cell to
     * this id — the source of `unitClickEvent {unitId}`. A source-tagged handle,
     * NOT a heuristic: no id → the host emits only the coordinate (tile click).
     */
    id?: string;
    /** With an `id`, the drawable is a pointer region (its painted bounds, rotation applied); the orbital canvas emits the pointer events for it. */
    hit?: boolean;
    /** With `hit`, the text a press on the region reports: every pointer event for it carries this as `text` (a Rasm surface resolves it from a catalog key while painting). */
    hitText?: string;
    /** With `hit`, the region takes the wheel: the canvas sends `wheelEvent` for it and keeps the wheel from the page. Over anything else the page scrolls. */
    wheel?: boolean;
    /** Accessibility node for this drawable. */
    semantic?: DrawableSemantic;
    /** With an `id`: when a repaint changes this drawable's animatable fields, the canvas moves them to the new values by this spring. */
    spring?: DrawableSpring;
    /** On a canvas that declares `scroll`, the drawable (and everything a group holds) stays where it is drawn while the page scrolls: a header, a rail, a backdrop. */
    fixed?: boolean;
    /** With `hit`, a press on the region keeps the pointer's travel: on a canvas that declares `scroll` the page does not take a touch that starts here (a slider, a draggable). */
    drag?: boolean;
}

/** A paint function: draws one descriptor of type `T` to the painter. */
export type PaintFn<T extends DrawableBase> = (
    painter: Painter2D,
    node: T,
    dctx: DrawContext,
) => void;
