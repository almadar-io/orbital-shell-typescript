'use client';
/**
 * OrbitalSceneCanvas — a canvas-style pattern (a learning instrument, a diagram, a 2D game `canvas`) mapped and
 * drawn by orbital-canvas (wasm), the same mapper and renderer the native shells use. The host only sizes the
 * surface, forwards pointer input in CSS pixels and emits the events orbital-canvas queues.
 *
 * @packageDocumentation
 */
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createLogger } from '@almadar/logger';
import type { EventKey, EventPayload, PatternConfig, PatternType, ClassString } from '@almadar/core';
import { decodeFailedAssets, decodeQueuedEvents, decodeSemanticTree, type SemanticEntry } from '@almadar/core/kernel-wire';
import type { KernelSceneCanvas } from '@almadar/shell-runtime/kernel/wire';
import type { KeptScene } from './kept-scenes';
import { HeldTextWriter } from '@almadar/shell-runtime/kernel/held-values';
import { useEventBus, cn, useTranslate } from '../../../core';
import { usePrefersReducedMotion } from '../../../core/hooks/usePrefersReducedMotion';
import { useCanvasTheme } from '../../../hooks/useCanvasTheme';
import { useKernelEngine } from '../../../providers/KernelEngineContext';
import { usePageMount } from '../../../providers/PageMountContext';
import { createFrameLoop, createViewGuard, wakingSceneCanvas, type FrameLoop, type ViewGuard } from './viewGuard';
import { keyMapCode, resolveKeyMapEvent } from '../../keyMapEvent';
import { perfCanvasFrame, perfEnabled, perfGauge, perfTime, type CanvasFrameSeen } from '../../../runtime/ui/perf';

export interface OrbitalSceneCanvasProps<P extends PatternType> {
    pattern: P;
    config: PatternConfig<P>;
    /** The drawables a kernel of this canvas's module kept for this scene (EXEC-DIST-16): `config` is the node without them. */
    kept?: KeptScene;
    className?: ClassString;
    /** The scene's authored size: the surface fills its container's width at this aspect ratio, at most 70vh tall, centered. */
    width: number;
    height: number;
    /** `true` takes the container's full size instead of the authored aspect ratio (the container must have a definite height); `'width'` takes the container's width and the authored height in CSS px, so the page scrolls past a long scene. */
    fillContainer?: boolean | 'width';
    /** With `fillContainer: true`: the least height in CSS px; a shorter container scrolls instead of squeezing the scene. */
    minHeight?: number;
    /** The program says its scene is laid out: once a frame is drawn with this set, the container is marked `data-orb-ready`. */
    ready?: boolean;
    /**
     * The pattern's callback props the molecule received as functions (`onShapeClick`), by prop name: the scene
     * queues each under its prop name and the host hands that callback the delivered payload.
     */
    callbacks?: Readonly<Record<string, (delivered: EventPayload) => void>>;
    keyMap?: Record<string, EventKey>;
    keyUpMap?: Record<string, EventKey>;
    /** The most device pixels per CSS pixel the surface draws at; the device's own ratio when absent or larger. */
    maxPixelRatio?: number;
}

type AccessActionName = 'focus' | 'activate' | 'increment' | 'decrement';

interface KeyModifiers {
    shift: boolean;
    alt: boolean;
    ctrl: boolean;
    meta: boolean;
}

/** The keys a focused text field hands to the program; everything else reaches it as committed text. */
const EDITING_KEYS: ReadonlySet<string> = new Set(['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter', 'Tab', 'Escape']);

/** The canvas element as accessibility tools reach it: `orbitalContrastAudit()` resolves to every text's WCAG contrast
 * against what is painted behind it, as JSON; `orbitalDrawn(figure, camera)` tells where the current frame shows two
 * drawables, for a movement check. */
type AuditedCanvas = HTMLCanvasElement & { orbitalContrastAudit?: () => Promise<string>; orbitalDrawn?: (figure: string, camera: string) => string };

const CHECKED_ROLES: ReadonlySet<string> = new Set(['checkbox', 'switch', 'radio', 'menuitemcheckbox', 'menuitemradio']);

/** Roles that are document content: the mirror renders them as elements holding their text, and they are not tab stops. */
const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;
const headingTag = (level: number | undefined): (typeof HEADING_TAGS)[number] => (level !== undefined && Number.isInteger(level) && level >= 1 && level <= 6 ? HEADING_TAGS[level - 1] : 'h2');

/** Present to assistive technology and focusable, yet unseen and never the target of the pointer (the canvas is). */
const hiddenStyle = (node: SemanticEntry): React.CSSProperties => ({
    position: 'absolute',
    left: node.rect.x,
    top: node.rect.y,
    width: Math.max(1, node.rect.w),
    height: Math.max(1, node.rect.h),
    margin: 0,
    padding: 0,
    border: 0,
    opacity: 0,
    overflow: 'hidden',
    pointerEvents: 'none',
    background: 'transparent',
    color: 'transparent',
});

interface MirrorShift {
    dx: number;
    dy: number;
    moved: ReadonlySet<string>;
}

const hundredths = (value: number): number => Math.round(value * 100);

/** The one offset that turns `from` into `to` when nothing else differs (a page scroll; none moved when equal), else null. */
function scrollShift(from: SemanticEntry[], to: SemanticEntry[]): MirrorShift | null {
    if (from.length === 0 || from.length !== to.length) return null;
    let dx = 0;
    let dy = 0;
    const moved = new Set<string>();
    for (let i = 0; i < from.length; i += 1) {
        const a = from[i];
        const b = to[i];
        const { rect: ra, ...restA } = a;
        const { rect: rb, ...restB } = b;
        if (JSON.stringify(restA) !== JSON.stringify(restB)) return null;
        if (hundredths(ra.w) !== hundredths(rb.w) || hundredths(ra.h) !== hundredths(rb.h)) return null;
        const mx = hundredths(rb.x - ra.x);
        const my = hundredths(rb.y - ra.y);
        if (mx === 0 && my === 0) continue;
        if (a.role === 'textbox' && a.focused) return null;
        if (moved.size === 0) {
            dx = mx;
            dy = my;
        } else if (mx !== dx || my !== dy) return null;
        moved.add(a.id);
    }
    return { dx: dx / 100, dy: dy / 100, moved };
}

/** UTF-16 offset of the `chars`th Unicode scalar value of `text`. */
const utf16Offset = (text: string, chars: number): number => {
    let offset = 0;
    let seen = 0;
    for (const ch of text) {
        if (seen >= chars) break;
        offset += ch.length;
        seen += 1;
    }
    return offset;
};

const modifiersOf = (e: { shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }): KeyModifiers => ({
    shift: e.shiftKey,
    alt: e.altKey,
    ctrl: e.ctrlKey,
    meta: e.metaKey,
});

interface MirrorHandlers {
    onAccess: (id: string, action: AccessActionName) => void;
    onText: (id: string, text: string, composing: boolean) => void;
    onKey: (id: string, key: string, mods: KeyModifiers) => void;
    /** The latest tree, read when an event arrives. */
    latest: (id: string) => SemanticEntry | undefined;
}

/** Sets the field's value and selection from the node: the program's buffer is the truth. */
const syncField = (field: HTMLInputElement | HTMLTextAreaElement, node: SemanticEntry): void => {
    const value = node.value ?? '';
    if (field.value !== value) field.value = value;
    const start = utf16Offset(value, node.selectionStart ?? node.caret ?? value.length);
    const end = utf16Offset(value, node.selectionEnd ?? node.caret ?? value.length);
    if (field.selectionStart !== start || field.selectionEnd !== end) field.setSelectionRange(start, end);
};

function TextMirror({ node, handlers }: { node: SemanticEntry; handlers: MirrorHandlers }): React.ReactElement {
    const fieldRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
    const composing = useRef(false);
    const { id } = node;
    const { onText, onKey, latest } = handlers;

    useLayoutEffect(() => {
        const field = fieldRef.current;
        if (field && !composing.current) syncField(field, node);
    }, [node]);

    const resync = useCallback((): void => {
        requestAnimationFrame(() => {
            const field = fieldRef.current;
            const current = latest(id);
            if (field && current && !composing.current) syncField(field, current);
        });
    }, [id, latest]);

    useEffect(() => {
        const field = fieldRef.current;
        if (!field) return;
        const beforeInput = (e: Event): void => {
            if (!(e instanceof InputEvent)) return;
            if (e.isComposing || e.inputType === 'insertCompositionText') return;
            if (e.inputType === 'deleteContentBackward') onKey(id, 'Backspace', { shift: false, alt: false, ctrl: false, meta: false });
            else if (e.inputType === 'deleteContentForward') onKey(id, 'Delete', { shift: false, alt: false, ctrl: false, meta: false });
            else if (e.inputType.startsWith('insert')) {
                const text = e.data ?? e.dataTransfer?.getData('text/plain') ?? '';
                if (text !== '') onText(id, text, false);
            } else return;
            e.preventDefault();
            resync();
        };
        field.addEventListener('beforeinput', beforeInput);
        return () => field.removeEventListener('beforeinput', beforeInput);
    }, [id, onText, onKey, resync]);

    const shared = {
        ref: fieldRef as React.Ref<never>,
        'aria-label': node.name,
        'aria-disabled': node.disabled || undefined,
        disabled: node.disabled,
        style: hiddenStyle(node),
        autoComplete: 'off',
        autoCorrect: 'off',
        spellCheck: false,
        onCompositionStart: () => {
            composing.current = true;
        },
        onCompositionUpdate: (e: React.CompositionEvent) => handlers.onText(id, e.data, true),
        onCompositionEnd: (e: React.CompositionEvent) => {
            composing.current = false;
            handlers.onText(id, e.data, false);
            handlers.onText(id, '', true);
            resync();
        },
        onKeyDown: (e: React.KeyboardEvent) => {
            if (e.nativeEvent.isComposing || composing.current || !EDITING_KEYS.has(e.key)) return;
            e.preventDefault();
            handlers.onKey(id, e.key, modifiersOf(e));
            resync();
        },
    };
    return node.multiline ? <textarea {...shared} /> : <input type="text" {...shared} />;
}

function SemanticMirror({ nodes, handlers, shiftRef }: { nodes: SemanticEntry[]; handlers: MirrorHandlers; shiftRef: React.MutableRefObject<((shift: MirrorShift | null) => void) | null> }): React.ReactElement {
    const elements = useRef(new Map<string, HTMLElement>());

    useLayoutEffect(() => {
        const apply = (shift: MirrorShift | null): void => {
            for (const [id, el] of elements.current) {
                el.style.transform = shift !== null && shift.moved.has(id) ? `translate(${shift.dx}px, ${shift.dy}px)` : '';
            }
        };
        apply(null);
        shiftRef.current = apply;
        return () => {
            shiftRef.current = null;
        };
    }, [nodes, shiftRef]);

    useEffect(() => {
        const focused = nodes.find((n) => n.focused);
        if (!focused) return;
        const slot = elements.current.get(focused.id);
        const el = slot?.querySelector<HTMLElement>('input, textarea') ?? slot;
        if (el && document.activeElement !== el) el.focus({ preventScroll: true });
    }, [nodes]);

    const bind = (id: string) => (el: HTMLElement | null): void => {
        if (el) elements.current.set(id, el);
        else elements.current.delete(id);
    };

    const listBase = useId();
    const listId = (owner: string): string => `${listBase}-${owner}-list`;
    const owned = new Map<string, SemanticEntry[]>();
    for (const node of nodes) {
        if (node.role === 'option' && node.owner !== undefined) owned.set(node.owner, [...(owned.get(node.owner) ?? []), node]);
    }

    const renderNode = (node: SemanticEntry): React.ReactElement => {
                if (node.role === 'textbox' && node.focused) {
                    return (
                        <div key={node.id} ref={bind(node.id)} style={{ display: 'contents' }}>
                            <TextMirror node={node} handlers={handlers} />
                        </div>
                    );
                }
                if (node.role === 'heading') {
                    const Heading = headingTag(node.level);
                    return (
                        <Heading key={node.id} ref={bind(node.id)} style={hiddenStyle(node)}>
                            {node.name}
                        </Heading>
                    );
                }
                if (node.role === 'text') {
                    return (
                        <p key={node.id} ref={bind(node.id)} style={hiddenStyle(node)}>
                            {node.name}
                        </p>
                    );
                }
                if (node.role === 'img') {
                    return <div key={node.id} ref={bind(node.id)} role="img" aria-label={node.name} style={hiddenStyle(node)} />;
                }
                if (node.role === 'link' && node.href !== undefined && node.href !== '') {
                    return (
                        <a
                            key={node.id}
                            ref={bind(node.id)}
                            href={node.href}
                            aria-disabled={node.disabled || undefined}
                            style={hiddenStyle(node)}
                            onFocus={() => {
                                if (!handlers.latest(node.id)?.focused) handlers.onAccess(node.id, 'focus');
                            }}
                            onClick={(e) => {
                                e.preventDefault();
                                handlers.onAccess(node.id, 'activate');
                            }}
                        >
                            {node.name}
                        </a>
                    );
                }
                const numeric = node.value !== undefined && node.value.trim() !== '' && Number.isFinite(Number(node.value)) ? Number(node.value) : undefined;
                const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
                    if (e.target !== e.currentTarget) return;
                    if (node.role === 'combobox' && node.focused && e.key !== 'Tab' && (EDITING_KEYS.has(e.key) || (e.key.length === 1 && !e.ctrlKey && !e.metaKey))) {
                        e.preventDefault();
                        handlers.onKey(node.id, e.key, modifiersOf(e));
                    } else if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handlers.onAccess(node.id, 'activate');
                    } else if (node.role === 'slider') {
                        if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                            e.preventDefault();
                            handlers.onAccess(node.id, 'increment');
                        } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                            e.preventDefault();
                            handlers.onAccess(node.id, 'decrement');
                        }
                    }
                };
                return (
                    <div
                        key={node.id}
                        ref={bind(node.id)}
                        role={node.role}
                        tabIndex={0}
                        aria-label={node.name}
                        aria-valuenow={numeric}
                        aria-valuetext={node.role === 'textbox' || node.role === 'combobox' ? undefined : node.value}
                        aria-checked={CHECKED_ROLES.has(node.role) ? node.checked : undefined}
                        aria-selected={node.role === 'option' ? node.checked : undefined}
                        aria-disabled={node.disabled || undefined}
                        aria-multiline={node.role === 'textbox' ? node.multiline : undefined}
                        aria-level={node.role === 'heading' ? node.level : undefined}
                        aria-expanded={node.role === 'combobox' ? node.expanded : undefined}
                        aria-controls={node.role === 'combobox' && node.expanded === true && owned.has(node.id) ? listId(node.id) : undefined}
                        style={hiddenStyle(node)}
                        onFocus={() => {
                            if (!handlers.latest(node.id)?.focused) handlers.onAccess(node.id, 'focus');
                        }}
                        onClick={() => handlers.onAccess(node.id, 'activate')}
                        onKeyDown={onKeyDown}
                    >
                        {node.role === 'textbox' || node.role === 'combobox' ? node.value : undefined}
                    </div>
                );
    };

    const listed = new Set<string>();
    return (
        <div className="orbital-scene-canvas__semantics" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
            {nodes.map((node) => {
                if (node.role !== 'option' || node.owner === undefined) return renderNode(node);
                if (listed.has(node.owner)) return null;
                listed.add(node.owner);
                const owner = node.owner;
                return (
                    <div key={`${owner}:list`} id={listId(owner)} role="listbox" aria-label={nodes.find((n) => n.id === owner)?.name}>
                        {(owned.get(owner) ?? []).map(renderNode)}
                    </div>
                );
            })}
        </div>
    );
}

/** A wheel reported in lines turns this many CSS pixels per line (contract 14.2). */
const WHEEL_LINE_PX = 16;

/** One wheel notch (100px of deltaY) zooms by 10%, toward the pointer. */
const wheelFactor = (deltaY: number): number => Math.pow(1.1, -deltaY / 100);

const log = createLogger('almadar:ui:orbital-scene-canvas');

/** A touch held this long without moving is a long-press: browsers send none, so the host times it (the native hosts
 *  send the same `long-press` input from their platform gesture). */
export const HOLD_MS = 500;
/** How far a held touch may drift and still count as held, in CSS pixels. */
export const HOLD_SLOP_PX = 8;

/** One canvas per mount of the page: a new mount's program has heard none of what the canvas reported before. */
export function OrbitalSceneCanvas<P extends PatternType>(props: OrbitalSceneCanvasProps<P>): React.ReactElement {
    return <MountedSceneCanvas key={usePageMount()} {...props} />;
}

function MountedSceneCanvas<P extends PatternType>({ pattern, config, kept, className, width, height, fillContainer, minHeight, callbacks, keyMap, keyUpMap, maxPixelRatio, ready: sceneReady }: OrbitalSceneCanvasProps<P>): React.ReactElement {
    const readyRef = useRef(sceneReady === true);
    readyRef.current = sceneReady === true;
    const [drawnReady, setDrawnReady] = useState(false);
    const engine = useKernelEngine();
    const factory = engine?.sceneCanvas;
    const eventBus = useEventBus();
    const { t } = useTranslate();
    const reducedMotion = usePrefersReducedMotion();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const viewRef = useRef<KernelSceneCanvas | null>(null);
    const writerRef = useRef(new HeldTextWriter());
    const guardRef = useRef<ViewGuard>(createViewGuard());
    const loopRef = useRef<FrameLoop | null>(null);
    const { theme } = useCanvasTheme(containerRef);
    const [ready, setReady] = useState(false);
    const [semantics, setSemantics] = useState<SemanticEntry[]>([]);
    const treeJson = useRef('[]');
    const treeRevision = useRef<number | null>(null);
    const failedAssetsJson = useRef('[]');
    const semanticsRef = useRef<SemanticEntry[]>([]);
    const renderedRef = useRef<SemanticEntry[]>([]);
    const shiftRef = useRef<((shift: MirrorShift | null) => void) | null>(null);
    const [error, setError] = useState<string | null>(factory ? null : 'no scene renderer: the host supplies no sceneCanvas factory to KernelEngineProvider');

    useEffect(() => {
        const element = canvasRef.current;
        if (!factory || !element) return;
        let disposed = false;
        factory(element).then(
            (view) => {
                if (disposed) {
                    createViewGuard().call(() => view.free(), setError);
                    return;
                }
                guardRef.current = createViewGuard();
                writerRef.current = new HeldTextWriter();
                viewRef.current = wakingSceneCanvas(view, { asleep: () => loopRef.current?.asleep() ?? false, wake: () => loopRef.current?.wake() });
                (element as AuditedCanvas).orbitalContrastAudit = () => view.contrastAuditAll();
                (element as AuditedCanvas).orbitalDrawn = (figure, camera) => view.drawn(figure, camera);
                setReady(true);
            },
            (cause: Error) => setError(cause.message),
        );
        return () => {
            disposed = true;
            const held = viewRef.current;
            if (held) guardRef.current.call(() => held.free(), setError);
            viewRef.current = null;
            treeJson.current = '[]';
            treeRevision.current = null;
            failedAssetsJson.current = '[]';
            semanticsRef.current = [];
            renderedRef.current = [];
            setSemantics([]);
            setReady(false);
        };
    }, [factory]);

    const flush = (): void => {
        const view = viewRef.current;
        if (!view) return;
        const queuedEvents = guardRef.current.call(() => decodeQueuedEvents(JSON.parse(view.takeEvents())), setError);
        if (queuedEvents === undefined || queuedEvents.length === 0) return;
        perfTime('canvas.flush', () => {
            for (const queued of queuedEvents) {
                const callback = callbacks?.[queued.event];
                if (callback) callback(queued.payload);
                else eventBus.emit(`UI:${queued.event}`, queued.payload);
            }
        }, { events: queuedEvents.length });
    };

    const refreshTree = (): void => {
        const view = viewRef.current;
        if (!view) return;
        const revision = guardRef.current.call(() => view.semanticRevision(), setError);
        if (revision === undefined || revision === treeRevision.current) return;
        treeRevision.current = revision;
        const json = perfTime('canvas.tree', () => guardRef.current.call(() => view.semanticTree(), setError));
        if (json === undefined || json === treeJson.current) return;
        treeJson.current = json;
        const next = guardRef.current.call(() => decodeSemanticTree(JSON.parse(json)), setError);
        if (next === undefined) return;
        semanticsRef.current = next;
        const shift = shiftRef.current === null ? null : scrollShift(renderedRef.current, next);
        if (shift !== null && shiftRef.current !== null) {
            shiftRef.current(shift);
            return;
        }
        renderedRef.current = next;
        setSemantics(next);
    };
    const refreshTreeRef = useRef(refreshTree);
    refreshTreeRef.current = refreshTree;

    // A repaint queues events of its own (measured text): deliver them every frame, not on the next pointer move.
    const flushRef = useRef(flush);
    flushRef.current = flush;
    // The last pointer event while measuring (`?perf=1`), until the first paint of a scene written after it.
    const inputRef = useRef<{ kind: 'tap' | 'move'; at: number; sceneSince: boolean } | null>(null);

    useEffect(() => {
        if (!ready) return;
        let lastTick = -1;
        let frameSeen: CanvasFrameSeen = { materials: 0, gpuDone: 0, targets: 0, pixels: 0 };
        let probed: typeof viewRef.current = null;
        const tick = (now: number, written: boolean): number | undefined => {
            let wait: number | undefined;
            const view = viewRef.current;
            const guard = guardRef.current;
            if (lastTick >= 0) perfGauge('frame.gap', now - lastTick);
            lastTick = now;
            if (view) {
                if (view !== probed) {
                    view.setFrameProbe(perfEnabled());
                    probed = view;
                }
                const moving = perfTime('canvas.frame', () => guard.call(() => view.frame(now, performance.timeOrigin + now), setError)) ?? false;
                if (written || moving) {
                    perfTime('canvas.render', () => guard.call(() => view.render(), setError));
                    if (perfEnabled()) frameSeen = perfCanvasFrame(view.frameTimings(), frameSeen);
                    const input = inputRef.current;
                    if (input !== null && input.sceneSince) {
                        perfGauge(`input.${input.kind}ToPaint`, performance.now() - input.at);
                        inputRef.current = null;
                    }
                    const failed = guard.call(() => view.failedAssets(), setError);
                    if (failed !== undefined && failed !== failedAssetsJson.current) {
                        failedAssetsJson.current = failed;
                        const assets = guard.call(() => decodeFailedAssets(JSON.parse(failed)), setError);
                        if (assets !== undefined) for (const asset of assets) log.warn('canvas asset failed to load', asset);
                    }
                    refreshTreeRef.current();
                    if (readyRef.current) setDrawnReady(true);
                }
                flushRef.current();
                wait = guard.call(() => view.again(), setError);
            }
            if (guard.dead) return undefined;
            if (wait !== 0) lastTick = -1;
            return wait;
        };
        const loop = createFrameLoop(tick);
        loopRef.current = loop;
        return () => {
            loopRef.current = null;
            loop.stop();
        };
    }, [ready]);

    useEffect(() => {
        if (error !== null) log.error('scene not drawn', { error });
    }, [error]);

    const callbackNames = callbacks ? Object.keys(callbacks).sort().join('|') : '';
    const node = useMemo(() => {
        const routed = callbackNames === '' ? {} : Object.fromEntries(callbackNames.split('|').map((name) => [name, name]));
        return { ...config, ...routed, ...(theme ? { canvasTheme: theme } : {}), type: pattern };
    }, [config, pattern, callbackNames, theme]);

    // Before the scene is set: a scene mapped with no surface size is mapped again by the first resize.
    useEffect(() => {
        const element = containerRef.current;
        if (!ready || !element) return;
        const fit = (): void => {
            const box = element.getBoundingClientRect();
            const device = window.devicePixelRatio || 1;
            const ratio = maxPixelRatio !== undefined && maxPixelRatio > 0 ? Math.min(device, maxPixelRatio) : device;
            const surface = canvasRef.current;
            if (surface) {
                surface.width = Math.max(1, Math.round(box.width * ratio));
                surface.height = Math.max(1, Math.round(box.height * ratio));
            }
            const view = viewRef.current;
            if (view) guardRef.current.call(() => view.resize(box.width, box.height, ratio), setError);
        };
        fit();
        const observer = new ResizeObserver(fit);
        observer.observe(element);
        return () => observer.disconnect();
    }, [ready, maxPixelRatio]);

    useEffect(() => {
        const view = viewRef.current;
        if (!ready || !view) return;
        const guard = guardRef.current;
        const written = perfTime('canvas.write', () => writerRef.current.write(node));
        if (perfTime('canvas.setScene', () => guard.call(() => {
            if (kept !== undefined) return view.setSceneKept(kept.kernel, written.text, kept.kept);
            view.setScene(written.text);
            return true;
        }, setError), { bytes: written.text.length }) === true) {
            if (inputRef.current !== null) inputRef.current.sceneSince = true;
            setError(null);
            const released = written.commit();
            if (released.length > 0) guard.call(() => view.releaseHeld(JSON.stringify(released)), setError);
        }
    }, [ready, node, kept]);

    useEffect(() => {
        const view = viewRef.current;
        if (view) guardRef.current.call(() => view.setMotion(!reducedMotion), setError);
    }, [ready, reducedMotion]);

    useEffect(() => {
        if (!keyMap && !keyUpMap) return;
        const held = new Set<string>();
        const down = (e: KeyboardEvent): void => {
            if (e.defaultPrevented) return;
            const code = keyMapCode(e);
            if (held.has(code)) return;
            held.add(code);
            const ev = resolveKeyMapEvent(keyMap, e);
            if (ev) {
                eventBus.emit(`UI:${ev}`, {});
                e.preventDefault();
            }
        };
        const up = (e: KeyboardEvent): void => {
            held.delete(keyMapCode(e));
            const ev = resolveKeyMapEvent(keyUpMap, e);
            if (ev) eventBus.emit(`UI:${ev}`, {});
        };
        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        return () => {
            window.removeEventListener('keydown', down);
            window.removeEventListener('keyup', up);
        };
    }, [keyMap, keyUpMap, eventBus]);

    useEffect(() => {
        const surface = canvasRef.current;
        if (!ready || !surface) return;
        const wheel = (e: WheelEvent): void => {
            const box = surface.getBoundingClientRect();
            const view = viewRef.current;
            if (!view) return;
            const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? WHEEL_LINE_PX : 1;
            const dx = e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? e.deltaX * box.width : e.deltaX * unit;
            const dy = e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? e.deltaY * box.height : e.deltaY * unit;
            if (guardRef.current.call(() => view.wheel(e.clientX - box.left, e.clientY - box.top, dx, dy, e.ctrlKey || e.metaKey), setError)) {
                e.preventDefault();
                flushRef.current();
                return;
            }
            if (!guardRef.current.call(() => view.zoom(wheelFactor(e.deltaY), e.clientX - box.left, e.clientY - box.top), setError)) return;
            e.preventDefault();
        };
        surface.addEventListener('wheel', wheel, { passive: false });
        return () => surface.removeEventListener('wheel', wheel);
    }, [ready]);

    const holdRef = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number; pointerId: number } | null>(null);
    const clearHold = (): void => {
        if (holdRef.current) clearTimeout(holdRef.current.timer);
        holdRef.current = null;
    };
    useEffect(
        () => () => {
            if (holdRef.current) clearTimeout(holdRef.current.timer);
        },
        [],
    );
    const startHold = (e: React.PointerEvent<HTMLCanvasElement>): void => {
        clearHold();
        if (e.pointerType !== 'touch') return;
        const box = e.currentTarget.getBoundingClientRect();
        const at = { x: e.clientX - box.left, y: e.clientY - box.top, pointerId: e.pointerId };
        const timer = setTimeout(() => {
            holdRef.current = null;
            const view = viewRef.current;
            if (!view) return;
            guardRef.current.call(() => view.inputPointer('long-press', at.x, at.y, 0, at.pointerId), setError);
            flush();
        }, HOLD_MS);
        holdRef.current = { timer, x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    };
    const driftHold = (e: React.PointerEvent<HTMLCanvasElement>): void => {
        const held = holdRef.current;
        if (held && held.pointerId === e.pointerId && Math.hypot(e.clientX - held.x, e.clientY - held.y) > HOLD_SLOP_PX) clearHold();
    };

    const send = (kind: string, e: React.PointerEvent<HTMLCanvasElement> | React.MouseEvent<HTMLCanvasElement>, button: number): void => {
        const view = viewRef.current;
        if (!view) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (perfEnabled() && (kind === 'touch-up' || kind === 'touch-move')) inputRef.current = { kind: kind === 'touch-up' ? 'tap' : 'move', at: performance.now(), sceneSince: false };
        if (kind === 'double-tap') guardRef.current.call(() => view.doubleTap(e.clientX - box.left, e.clientY - box.top), setError);
        else perfTime('canvas.input', () => guardRef.current.call(() => {
            view.setModifiers(e.shiftKey, e.altKey, e.ctrlKey, e.metaKey);
            if ('pointerId' in e) view.inputPointerKind(kind, e.clientX - box.left, e.clientY - box.top, button, e.pointerId, e.pointerType === 'touch');
            else view.inputPointer(kind, e.clientX - box.left, e.clientY - box.top, button, 0);
        }, setError));
        flush();
    };

    const mirror = useMemo<MirrorHandlers>(() => {
        const after = (): void => {
            flushRef.current();
            refreshTreeRef.current();
        };
        const guarded = (call: (view: KernelSceneCanvas) => void): void => {
            const view = viewRef.current;
            if (!view) return;
            guardRef.current.call(() => call(view), setError);
            after();
        };
        return {
            onAccess: (id, action) => guarded((view) => view.accessAction(id, action)),
            onText: (id, text, composing) => guarded((view) => view.textInput(id, text, composing)),
            onKey: (id, key, mods) => guarded((view) => view.keyInput(id, key, mods.shift, mods.alt, mods.ctrl, mods.meta)),
            latest: (id) => semanticsRef.current.find((n) => n.id === id),
        };
    }, []);

    // The canvas stays mounted through an error: the view is bound to this element, and a remounted canvas would never be drawn.
    return (
        <div
            ref={containerRef}
            {...(drawnReady ? { 'data-orb-ready': 'true' } : {})}
            className={cn('orbital-scene-canvas relative mx-auto w-full overflow-clip', fillContainer ? '' : 'rounded-container', className)}
            style={fillContainer === 'width' ? { height: `${height}px` } : fillContainer ? { flex: '1 1 0', height: '100%', minHeight: `${minHeight ?? 0}px` } : { maxWidth: `min(100%, calc(70vh * ${width} / ${height}))`, aspectRatio: `${width} / ${height}` }}
        >
            <canvas
                ref={canvasRef}
                {...(semantics.length > 0 ? { 'aria-hidden': true } : { role: 'img', 'aria-label': t('aria.canvasScene') })}
                style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none' }}
                onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    send('touch-down', e, e.button);
                    startHold(e);
                }}
                onMouseDown={(e) => {
                    // The program decides focus: a press must not move browser focus off the field it holds focused.
                    if (semantics.some((n) => n.role === 'textbox' && n.focused)) e.preventDefault();
                }}
                onPointerMove={(e) => {
                    driftHold(e);
                    if (e.buttons !== 0 || e.pointerType === 'touch') send('touch-move', e, e.button);
                    else send('hover', e, 0);
                }}
                onPointerLeave={(e) => send('leave', e, 0)}
                onPointerUp={(e) => {
                    clearHold();
                    send('touch-up', e, e.button);
                }}
                onPointerCancel={(e) => {
                    clearHold();
                    send('touch-cancel', e, e.button);
                }}
                onDoubleClick={(e) => send('double-tap', e, 0)}
                // the secondary button reaches the canvas as its context gesture; the browser menu would cover it
                onContextMenu={(e) => e.preventDefault()}
            />
            {semantics.length > 0 && <SemanticMirror nodes={semantics} handlers={mirror} shiftRef={shiftRef} />}
            {error && (
                <div className="orbital-scene-canvas__error absolute inset-0 z-[1] flex items-center justify-center p-4 text-center text-sm text-[var(--color-error)]">
                    {t('canvas3d.errorWithMessage', { message: error })}
                </div>
            )}
        </div>
    );
}
