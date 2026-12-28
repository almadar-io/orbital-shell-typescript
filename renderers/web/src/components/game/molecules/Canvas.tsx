'use client';
/**
 * Canvas — the unified game canvas draw-host (P6 closing).
 *
 * A single `type: canvas` host that renders authored `drawables` (the neutral
 * `draw-*` children) through the 2D painter or the 3D painter selected by `mode`.
 * Both painters consume the EXACT same `drawables`; they differ only in how a
 * `ScenePos` projects and how a sprite/shape/text is rasterized vs meshed. This
 * retires the direct use of `canvas-2d` / `game-canvas-3d` from board authoring:
 * a board writes `{ type: canvas, mode, camera, children: [...] }`.
 *
 * Camera: the neutral core `Camera` ({ mode, zoom, ... }) is mapped to each
 * host's legacy vocab here (2D `camera` string / 3D `cameraMode`; `zoom` → 2D
 * `scale` / 3D camera dolly), so the board carries one camera object regardless
 * of painter.
 *
 * Interaction: a click/hover event is one event-name string forwarded to whichever
 * painter `mode` selects. Its payload phantom is the merge of both painters' emit
 * shapes so the single value stays assignable to either host's prop (the two hosts
 * still emit their own coordinate shape at runtime).
 *
 * The 3D painter is orbital-canvas (wasm), handed the pattern's own props as its
 * scene config.
 *
 * @packageDocumentation
 */

import * as React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createLogger } from '@almadar/logger';
import type { A11yProps, Asset, AssetUrl, Camera, EventEmit, EventKey, PatternConfig, ClassString } from '@almadar/core';
import { Box, cn, domPassthrough, useTranslate } from '../../../core';
import type { DrawableNode } from '../../../lib/drawable/paintDispatch';
import { DrawableRegistryContext, type DrawableRegistrar } from '../../../lib/drawable/registry';
import { Canvas2D, type CameraMode as Canvas2DCameraMode, type Projection } from './Canvas2D';
import type { CanvasLighting, CanvasPost } from '../../../lib/drawable/scene3dTypes';
import { OrbitalSceneCanvas } from '../../../lib/drawable/orbital/OrbitalSceneCanvas';
import { keptScene, type KeptDrawables } from '../../../lib/drawable/orbital/kept-scenes';
import { OrbitalCanvas3D } from '../../../lib/drawable/orbital/OrbitalCanvas3D';
import { cameraConfig } from '../../../lib/drawable/orbital/sceneConfig';

/** Painter selection. Same `drawables` for both; differ only in projection + rasterizer. */
export type CanvasMode = '2d' | '3d';

/** Painter selection for 2D: `orbital` draws with orbital-canvas (wasm in the browser). */
export type CanvasPainter = 'orbital';

export interface CanvasProps extends Omit<React.AriaAttributes, keyof A11yProps>, A11yProps {
    /** Draw this canvas with orbital-canvas (wasm on the web) instead of the TypeScript painter; 2D mode only. Absent: the default 2D painter. */
    painter?: CanvasPainter;
    /** Painter: 2D sprite/shape/text raster, or 3D mesh. Default '2d'. */
    mode?: CanvasMode;
    /** Neutral drawable descriptors — the `draw-*` children. Routed to the host's painter. With `painter: orbital` in 2D, a kernel on the canvas's module hands them as `{ "$kept": n }` (EXEC-DIST-16). */
    drawables?: DrawableNode[] | KeptDrawables;
    /** Text alternative for the scene, rendered as visually hidden text and linked by aria-describedby. */
    description?: string;
    /** Neutral camera pose. Mapped to the underlying host's framing + zoom. */
    camera?: Camera;
    /** 2D grid layout (2D mode only): isometric / hex / flat / free / side. */
    projection?: Projection;

    // --- Shared view config ---
    className?: ClassString;
    isLoading?: boolean;
    /** 3D: take the height of the box that holds the canvas, with no minimum (a small scene in a header or a rail). Default false: the surface is at least 400px tall. Orbital 2D: `true` takes the container's whole box; `'width'` takes the container's width and `worldHeight` CSS px, so the page scrolls past a long scene (a 3D scene treats `'width'` as false). */
    fillContainer?: boolean | 'width';
    /** Orbital 2D with `fillContainer: true`: the least height in CSS px; a shorter container scrolls instead of squeezing the scene. */
    minHeight?: number;
    /** Orbital 2D: the most device pixels per CSS pixel the surface draws at (the device's own ratio when absent or larger); a lower cap shades fewer pixels on dense phone screens. */
    maxPixelRatio?: number;
    /** Which way a phone turns while this canvas is on screen; `any` follows how it is held. The phone apps apply it; a browser tab cannot turn the phone and ignores it. */
    orientation?: 'any' | 'portrait' | 'landscape';
    /** The phone's own bars while this canvas is on screen: `shown` keeps the page clear of them, `hidden` gives the page the whole display (a swipe from the edge shows them for a moment). The phone apps apply it; a browser ignores it. */
    systemBars?: 'shown' | 'hidden';
    /** Unit draw-size multiplier (both painters). */
    unitScale?: number;
    /** Minimap overlay (2D). */
    showMinimap?: boolean;
    /** Auto-fit the board's grid extent to the viewport (2D grid layouts; default
     *  false — boards render at their authored `camera.zoom` scale). */
    fit?: boolean;
    /** Native tile/cell width in source px of the board's asset (2D grid layouts;
     *  defaults to the detected atlas tile width, else 256). */
    tileWidth?: number;
    /** Backdrop image (2D iso/hex/flat/free/side). */
    backgroundImage?: AssetUrl | Asset;
    /** Solid backdrop colour — 2D `side` fill and 3D scene clear colour. */
    backgroundColor?: string;
    /** Side/free world bounds (2D `side`) and 3D world extent. */
    worldWidth?: number;
    worldHeight?: number;
    /** 3D world-unit → pixel scale (perspective/side depth). 3D only. */
    pixelsPerUnit?: number;
    /** 3D-only presentation. */
    showGrid?: boolean;
    shadows?: boolean;
    showCoordinates?: boolean;
    showTileInfo?: boolean;
    fogOfWar?: boolean[][];
    /** 3D scene light rig as data — ambient/directional/hemisphere/point lights + optional
     *  'room' environment for PBR reflections. Omitted → the standard fixed rig. */
    lighting?: CanvasLighting;
    /** 3D post-processing stack — bloom (emissive glow / neon) and vignette. Omitted →
     *  no post pass. */
    post?: CanvasPost;

    // --- Shared interaction (LOLO-owned). The painter emitted at runtime depends on
    //     `mode`, so the payload is genuinely mode-polymorphic: an INTERSECTION of the
    //     two painters' emit shapes. It stays assignable to either host's prop (for the
    //     dispatch below) — an all-optional single shape is NOT (verified: 6× TS2322 at
    //     the dispatch sites). pattern-sync flattens this to individually-OPTIONAL fields,
    //     because two members each contributing named fields cannot be shown to co-occur
    //     at runtime — so no trait is forced to declare both modes' fields at once. ---
    tileClickEvent?: EventEmit<{ x: number; y: number } & { tileId: string; z: number }>;
    unitClickEvent?: EventEmit<{ unitId: string } & { x: number; z: number }>;
    /** @notification */
    tileHoverEvent?: EventEmit<{ x: number; y: number } & { tileId: string; z: number }>;
    /** @notification */
    tileLeaveEvent?: EventEmit<Record<string, never>>;
    /** Feature-click event (3D only). */
    featureClickEvent?: EventEmit<{ featureId: string; x: number; z: number; type?: string; elevation?: number }>;
    /** A primary press began on a hit drawable (orbital painter). */
    pointerDownEvent?: EventEmit<{ target: string; x: number; y: number; groundX?: number; groundY?: number }>;
    /** The press ended; sent to the drawable that took the down, wherever the pointer is (orbital painter). */
    pointerUpEvent?: EventEmit<{ target: string; x: number; y: number; groundX?: number; groundY?: number }>;
    /** The pointer entered a hit drawable, topmost only (orbital painter). */
    pointerEnterEvent?: EventEmit<{ target: string; x: number; y: number; groundX?: number; groundY?: number }>;
    /** The pointer left a hit drawable or the canvas (orbital painter). */
    pointerLeaveEvent?: EventEmit<{ target: string; x: number; y: number; groundX?: number; groundY?: number }>;
    /** The pointer moved over a hit drawable, or anywhere while that drawable holds capture (orbital painter). */
    pointerMoveEvent?: EventEmit<{ target: string; x: number; y: number; groundX?: number; groundY?: number }>;
    /** A touch held past the long-press time on a hit drawable (orbital painter). */
    pointerHoldEvent?: EventEmit<{ target: string; x: number; y: number; groundX?: number; groundY?: number }>;
    /** A secondary (right) press on a hit drawable (orbital painter). */
    pointerContextEvent?: EventEmit<{ target: string; x: number; y: number; groundX?: number; groundY?: number }>;
    /** A double click or double tap on a hit drawable (orbital painter). */
    pointerDoubleEvent?: EventEmit<{ target: string; x: number; y: number; groundX?: number; groundY?: number }>;
    /** Which moves `pointerMoveEvent` sends: `all` (hover and drag) or `captured` (only while a press holds capture). Orbital painter. */
    pointerMoves?: 'all' | 'captured';
    /** Whose a second finger is: `together` (default) joins the first finger's gesture wherever it lands, `each` presses the hit drawable it lands on. Two fingers on one drawable are one gesture either way. Orbital painter. */
    fingers?: 'together' | 'each';
    /** The program says the scene is laid out; the orbital painter marks its container `data-orb-ready` once it has drawn it. */
    ready?: boolean;
    /** The wheel turned over a hit drawable that declares `wheel: true` (orbital painter): its id, the point, and the scroll in CSS pixels. That wheel is kept from the page; over anything else the page scrolls and nothing is sent. */
    wheelEvent?: EventEmit<{ target: string; x: number; y: number; dx: number; dy: number }>;
    /** The page scrolls inside the canvas (orbital painter): `height` is the content height, `event` names the event that reports `{ offset, max }` at most once per `reportMs` while the page moves and when it rests. A drawable with `fixed` stays put; one with `wheel` or `drag` keeps its own gestures. */
    scroll?: { height: number; event?: string; reportMs?: number; to?: { y: number; n: number } };
    /** The program's reading direction, rendered from the page locale (`(i18n/direction)`); the painter reports it through `directionEvent` (orbital painter). */
    direction?: 'ltr' | 'rtl';
    /** The declared `direction`, sent once and again whenever it changes, so the program's layout can follow the locale (orbital painter). */
    directionEvent?: EventEmit<{ direction: 'ltr' | 'rtl' }>;
    /** The viewer's reduced-motion preference, reported by the painter once and on change (orbital painter). */
    motionEvent?: EventEmit<{ reduced: boolean }>;
    /** The program's theme layer (palette and fonts), laid over the host theme by the painter (orbital painter). */
    themeLayer?: { palette?: Record<string, string>; fonts?: Record<string, { family: string; file: string; generic: string }> };
    /** Sizes of every `draw-text` with `measure: true`, sent after a paint in which any of them changed (orbital painter). */
    measureEvent?: EventEmit<{ items: { id: string; width: number; height: number; lines: number }[] }>;
    /** Frame origins by id: a drawable that names one is drawn in its space, at its `scale` (1 when absent) (orbital painter). */
    origins?: Record<string, { x: number; y: number; scale?: number; origin?: string }>;
    /** Every frame origin resolved to its page offset, sent once and whenever one changes (orbital painter). */
    originsEvent?: EventEmit<{ offsets: Record<string, { x: number; y: number }> }>;
    /** The images the scene asks for: how many, and how many are ready, failed or still loading; sent once and whenever a count changes (orbital painter). */
    assetsEvent?: EventEmit<{ total: number; ready: number; failed: number; pending: number }>;
    /** The scene the program set is laid out with every size it gives already reported: sent once per set scene, at its first layout in which no theme font is still loading and no measured text changed size; n counts the reports (orbital painter). */
    settledEvent?: EventEmit<{ n: number }>;
    /** The canvas's size in CSS pixels, sent once it is known and again whenever it changes. */
    resizeEvent?: EventEmit<{ width: number; height: number }>;
    /** Text for the focused text field: `composing: false` is committed text to insert; `composing: true` is the input method's current preedit. */
    textInputEvent?: EventEmit<{ target: string; text: string; composing: boolean }>;
    /** An editing key for the focused text field (`key` is the DOM `KeyboardEvent.key` value). */
    keyEvent?: EventEmit<{ target: string; key: string; shift: boolean; alt: boolean; ctrl: boolean; meta: boolean }>;
    /** An assistive technology acted on a node of the semantic tree. */
    accessEvent?: EventEmit<{ target: string; action: 'focus' | 'activate' | 'increment' | 'decrement' }>;
    /** Maps a keydown `e.code` — optionally prefixed `Mod+` (⌘/Ctrl), `Shift+`, `Alt+` in that order — to the board's SEMANTIC event (device-agnostic input), emitted as `UI:{event}`; keystrokes inside inputs/textareas never route. */
    keyMap?: Record<string, EventKey>;
    /** Maps a keyup `e.code` — optionally prefixed `Mod+` (⌘/Ctrl), `Shift+`, `Alt+` in that order — to the board's SEMANTIC event, emitted as `UI:{event}`; keystrokes inside inputs/textareas never route. */
    keyUpMap?: Record<string, EventKey>;
    /** Maps a pointing gesture on the canvas (`WheelUp`, `WheelDown`, `SwipeUp`, `SwipeDown`, `SwipeLeft`, `SwipeRight`) to the board's SEMANTIC event, emitted as `UI:{event}`: one event per wheel gesture (a mouse notch, or a trackpad fling with its inertia) and one per touch swipe, named by the way the wheel turned or the finger moved. A camera whose own controls take the wheel or the drag keeps them. */
    gestureMap?: Record<string, EventKey>;

    // --- Scene-edit mode (a game studio selecting/dragging drawables). Purely
    //     additive; suppresses `tileClickEvent`/`unitClickEvent` while active.
    //     Coordinates are SCENE coordinates for both painters — the 3D host maps
    //     scene y ↔ world z. ---
    /** Enter scene-edit mode: click selects/deselects a drawable, drag moves it. */
    editable?: boolean;
    /** The currently-selected drawable id (controlled); `null`/undefined = none. */
    selectedId?: string | null;
    /** Fired on a click that changes selection — before `selectEvent`. */
    onSelect?: (id: string | null) => void;
    /** Fired once per drag gesture, on drop — before `moveEvent`. */
    onMove?: (id: string, x: number, y: number) => void;
    /** Declarative selection event, `UI:{selectEvent} { id }`. */
    selectEvent?: EventEmit<{ id: string | null }>;
    /** Declarative move event, `UI:{moveEvent} { id, x, y }` — fired once on drop. */
    moveEvent?: EventEmit<{ id: string; x: number; y: number }>;

    /** Declarative JSX drawable children (`<DrawShape .../>` composed in paint order).
     *  Forwarded to the 2D host, which collects them via drawable registry context. */
    children?: React.ReactNode;
}

const canvasLog = createLogger('almadar:ui:game-canvas');

/** 2D `camera` string from the neutral Camera mode: only `follow` tracks; the fixed
 *  framings (isometric/top-down) become the 2D `fixed` camera; `chase`/`perspective`
 *  (3D-native) fall back to `pan-zoom` in 2D. */
export function to2DCamera(mode: Camera['mode'], controls?: boolean): Canvas2DCameraMode {
    if (mode === 'follow') return 'follow';
    if (controls === false) return 'fixed';
    if (mode === 'isometric' || mode === 'top-down') return 'fixed';
    return 'pan-zoom';
}

export function Canvas({
    mode = '2d',
    painter,
    drawables: drawablesProp,
    camera,
    projection,
    className,
    isLoading,
    fillContainer,
    minHeight,
    maxPixelRatio,
    unitScale,
    showMinimap,
    fit,
    tileWidth,
    backgroundImage,
    backgroundColor,
    worldWidth,
    worldHeight,
    pixelsPerUnit,
    showGrid,
    shadows,
    showCoordinates,
    showTileInfo,
    fogOfWar,
    lighting,
    post,
    tileClickEvent,
    unitClickEvent,
    tileHoverEvent,
    tileLeaveEvent,
    featureClickEvent,
    pointerDownEvent,
    pointerUpEvent,
    pointerEnterEvent,
    pointerLeaveEvent,
    pointerMoveEvent,
    pointerHoldEvent,
    pointerContextEvent,
    pointerDoubleEvent,
    pointerMoves,
    fingers,
    ready,
    wheelEvent,
    scroll,
    direction,
    directionEvent,
    motionEvent,
    themeLayer,
    measureEvent,
    origins,
    originsEvent,
    assetsEvent,
    settledEvent,
    resizeEvent,
    textInputEvent,
    keyEvent,
    accessEvent,
    keyMap,
    keyUpMap,
    gestureMap,
    editable,
    selectedId,
    onSelect,
    onMove,
    selectEvent,
    moveEvent,
    children,
    description,
    ...rest
}: CanvasProps): React.JSX.Element {
    const kept = useMemo(() => keptScene(drawablesProp), [drawablesProp]);
    const drawables = Array.isArray(drawablesProp) ? drawablesProp : undefined;
    canvasLog.debug('Canvas render', { mode, drawablesCount: drawables?.length, projection, camera: camera ? JSON.stringify(camera) : undefined });
    const zoom = camera?.zoom;

    // 3D-mode JSX drawable children render in a hidden DOM div, register during the
    // pass, and the commit effect adopts them into state so the 3D canvas re-renders
    // with the merged `drawables`. Canvas2D keeps its own provider.
    const childDrawablesRef = useRef<DrawableNode[]>([]);
    if (mode === '3d') childDrawablesRef.current = [];
    const registerChildDrawable: DrawableRegistrar = useCallback((node) => {
        childDrawablesRef.current.push(node);
    }, []);
    const [childDrawables, setChildDrawables] = useState<DrawableNode[]>([]);
    useEffect(() => {
        if (mode !== '3d') return;
        const next = childDrawablesRef.current;
        canvasLog.debug('children:adopt', { registered: next.length, adopted: childDrawables.length });
        // A render pass where the (unchanged) children bailed out of re-rendering
        // registers nothing — that is NOT "children went empty"; keep the adopted
        // set. Only an actual unmount of the children clears it (count 0 below).
        if (next.length === 0 && React.Children.count(children) > 0) return;
        setChildDrawables((prev) =>
            prev.length === next.length && JSON.stringify(prev) === JSON.stringify(next) ? prev : [...next],
        );
    });

    const { t } = useTranslate();
    const descId = React.useId();
    const config3d = useMemo<PatternConfig<'canvas'>>(
        () => ({
            type: 'canvas',
            mode: '3d',
            camera: cameraConfig(camera),
            projection,
            unitScale,
            showMinimap,
            fit,
            tileWidth,
            backgroundImage,
            backgroundColor,
            worldWidth,
            worldHeight,
            pixelsPerUnit,
            showGrid,
            shadows,
            showCoordinates,
            showTileInfo,
            fogOfWar,
            lighting,
            post,
            tileClickEvent,
            unitClickEvent,
            tileHoverEvent,
            tileLeaveEvent,
            featureClickEvent,
            keyMap,
            keyUpMap,
            editable,
            selectedId: selectedId ?? undefined,
            selectEvent,
            moveEvent,
        }),
        [camera, projection, unitScale, showMinimap, fit, tileWidth, backgroundImage, backgroundColor, worldWidth, worldHeight, pixelsPerUnit, showGrid, shadows, showCoordinates, showTileInfo, fogOfWar, lighting, post, tileClickEvent, unitClickEvent, tileHoverEvent, tileLeaveEvent, featureClickEvent, keyMap, keyUpMap, editable, selectedId, selectEvent, moveEvent],
    );
    const configOrbital2d = useMemo<PatternConfig<'canvas'>>(
        () => ({
            type: 'canvas',
            mode: '2d',
            painter: 'orbital',
            drawables,
            camera: cameraConfig(camera),
            projection,
            unitScale,
            fit,
            tileWidth,
            backgroundImage,
            backgroundColor,
            worldWidth,
            worldHeight,
            tileClickEvent,
            unitClickEvent,
            tileHoverEvent,
            tileLeaveEvent,
            pointerDownEvent,
            pointerUpEvent,
            pointerEnterEvent,
            pointerLeaveEvent,
            pointerMoveEvent,
            pointerHoldEvent,
            pointerContextEvent,
            pointerDoubleEvent,
            pointerMoves,
            fingers,
            wheelEvent,
            scroll,
            direction,
            directionEvent,
            motionEvent,
            themeLayer,
            measureEvent,
            origins,
            originsEvent,
            assetsEvent,
            settledEvent,
            resizeEvent,
            textInputEvent,
            keyEvent,
            accessEvent,
            keyMap,
            keyUpMap,
            gestureMap,
            editable,
            selectedId: selectedId ?? undefined,
            selectEvent,
            moveEvent,
        }),
        [drawables, camera, projection, unitScale, fit, tileWidth, backgroundImage, backgroundColor, worldWidth, worldHeight, tileClickEvent, unitClickEvent, tileHoverEvent, tileLeaveEvent, pointerDownEvent, pointerUpEvent, pointerEnterEvent, pointerLeaveEvent, pointerMoveEvent, pointerHoldEvent, pointerContextEvent, pointerDoubleEvent, pointerMoves, fingers, wheelEvent, scroll, direction, directionEvent, motionEvent, themeLayer, measureEvent, origins, originsEvent, assetsEvent, settledEvent, resizeEvent, textInputEvent, keyEvent, accessEvent, keyMap, keyUpMap, gestureMap, editable, selectedId, selectEvent, moveEvent],
    );
    const allDrawables = useMemo(() => [...(drawables ?? []), ...childDrawables], [drawables, childDrawables]);

    if (mode === '3d') {
        return (
            <div role="img" aria-label={t('aria.canvasScene')} {...(description ? { 'aria-describedby': descId } : {})} {...domPassthrough(rest)} className="contents">
                {description && <Box id={descId} className="sr-only">{description}</Box>}
                {isLoading ? (
                    <div className={cn('game-canvas-3d game-canvas-3d--loading', className)}>
                        <div className="game-canvas-3d__loading">{t('canvas3d.loadingScene')}</div>
                    </div>
                ) : (
                    <OrbitalCanvas3D
                        pattern="canvas"
                        config={config3d}
                        drawables={allDrawables}
                        className={className}
                        {...(fillContainer !== undefined ? { fillContainer: fillContainer === true } : {})}
                        tileClickEvent={tileClickEvent}
                        unitClickEvent={unitClickEvent}
                        keyMap={keyMap}
                        keyUpMap={keyUpMap}
                        {...(gestureMap !== undefined ? { gestureMap } : {})}
                        {...(onSelect !== undefined ? { onSelect } : {})}
                        {...(onMove !== undefined ? { onMove } : {})}
                        {...(selectEvent !== undefined ? { selectEvent } : {})}
                        {...(moveEvent !== undefined ? { moveEvent } : {})}
                    />
                )}
                {/* Hidden mount for JSX drawable children — they render null but
                    register their descriptors via DrawableRegistryContext. */}
                {React.Children.count(children) > 0 && (
                    <DrawableRegistryContext.Provider value={registerChildDrawable}>
                        <div aria-hidden="true" style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}>{children}</div>
                    </DrawableRegistryContext.Provider>
                )}
            </div>
        );
    }

    if (painter === 'orbital') {
        return (
            <div {...(description ? { role: 'group', 'aria-describedby': descId } : {})} {...domPassthrough(rest)} className="contents">
                {description && <Box id={descId} className="sr-only">{description}</Box>}
                <OrbitalSceneCanvas
                    pattern="canvas"
                    config={configOrbital2d}
                    {...(kept !== undefined ? { kept } : {})}
                    width={worldWidth ?? 800}
                    height={worldHeight ?? 600}
                    className={className}
                    {...(fillContainer !== undefined ? { fillContainer } : {})}
                    {...(minHeight !== undefined ? { minHeight } : {})}
                    {...(maxPixelRatio !== undefined ? { maxPixelRatio } : {})}
                    {...(ready !== undefined ? { ready } : {})}
                    keyMap={keyMap}
                    keyUpMap={keyUpMap}
                />
            </div>
        );
    }

    return (
        <Canvas2D
            {...domPassthrough(rest)}
            {...(description !== undefined ? { description } : {})}
            className={className}
            drawables={drawables}
            isLoading={isLoading}
            projection={projection}
            camera={to2DCamera(camera?.mode, camera?.controls)}
            {...(zoom !== undefined ? { scale: zoom } : {})}
            {...(fit !== undefined ? { fit } : {})}
            {...(tileWidth !== undefined ? { tileWidth } : {})}
            {...(camera?.target !== undefined ? { followTarget: camera.target } : {})}
            {...(camera?.pos !== undefined ? { cameraPos: camera.pos } : {})}
            showMinimap={showMinimap}
            backgroundImage={backgroundImage}
            {...(backgroundColor !== undefined ? { bgColor: backgroundColor } : {})}
            tileClickEvent={tileClickEvent}
            unitClickEvent={unitClickEvent}
            tileHoverEvent={tileHoverEvent}
            tileLeaveEvent={tileLeaveEvent}
            keyMap={keyMap}
            keyUpMap={keyUpMap}
            {...(gestureMap !== undefined ? { gestureMap } : {})}
            editable={editable}
            selectedId={selectedId}
            onSelect={onSelect}
            onMove={onMove}
            selectEvent={selectEvent}
            moveEvent={moveEvent}
            {...(children !== undefined ? { children } : {})}
        />
    );
}

Canvas.displayName = 'Canvas';
