/**
 * A touch held still is a long-press: browsers send no such event, so the web host times it and sends the canvas
 * host the same `long-press` input the native hosts send.
 */
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render } from '@testing-library/react';
import type { KernelSceneCanvas } from '@almadar/shell-runtime/kernel/wire';
import type { KeptKernel } from '@almadar/shell-runtime/kernel/held-values';
import type { KernelEngineValue } from '../../../../providers/KernelEngineContext';

let current: KernelEngineValue | null = null;
vi.mock('../../../../providers/KernelEngineContext', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../../providers/KernelEngineContext')>();
    return { ...actual, useKernelEngine: () => current };
});

import { OrbitalSceneCanvas, HOLD_MS, HOLD_SLOP_PX } from '../OrbitalSceneCanvas';
import { OrbitalCanvas3D } from '../OrbitalCanvas3D';
import { EventBusProvider, useEventBus } from '../../../../core';

interface FakeView extends KernelSceneCanvas {
    setScene: ReturnType<typeof vi.fn<(nodeJson: string) => void>>;
    setSceneKept: ReturnType<typeof vi.fn<(kernel: KeptKernel, frameJson: string, kept: number) => boolean>>;
    releaseHeld: ReturnType<typeof vi.fn<(idsJson: string) => void>>;
    materialsMade: ReturnType<typeof vi.fn<() => number>>;
    setFrameProbe: ReturnType<typeof vi.fn<(on: boolean) => void>>;
    frameTimings: ReturnType<typeof vi.fn<() => Float64Array>>;
    resize: ReturnType<typeof vi.fn<(w: number, h: number, r: number) => void>>;
    setMotion: ReturnType<typeof vi.fn<(enabled: boolean) => void>>;
    frame: ReturnType<typeof vi.fn<(nowMs: number, epochMs: number) => boolean>>;
    again: ReturnType<typeof vi.fn<() => number | undefined>>;
    cardFree: ReturnType<typeof vi.fn<() => Promise<unknown> | undefined>>;
    render: ReturnType<typeof vi.fn<() => void>>;
    input: ReturnType<typeof vi.fn<(kind: string, x: number, y: number, button: number) => void>>;
    inputPointer: ReturnType<typeof vi.fn<(kind: string, x: number, y: number, button: number, pointerId: number) => void>>;
    inputPointerKind: ReturnType<typeof vi.fn<(kind: string, x: number, y: number, button: number, pointerId: number, touch: boolean) => void>>;
    semanticRevision: ReturnType<typeof vi.fn<() => number>>;
    failedAssets: ReturnType<typeof vi.fn<() => string>>;
    setModifiers: ReturnType<typeof vi.fn<(shift: boolean, alt: boolean, ctrl: boolean, meta: boolean) => void>>;
    wheel: ReturnType<typeof vi.fn<(x: number, y: number, dx: number, dy: number) => boolean>>;
    zoom: ReturnType<typeof vi.fn<(factor: number, x: number, y: number) => boolean>>;
    doubleTap: ReturnType<typeof vi.fn<(x: number, y: number) => void>>;
    takeEvents: ReturnType<typeof vi.fn<() => string>>;
    semanticTree: ReturnType<typeof vi.fn<() => string>>;
    textInput: ReturnType<typeof vi.fn<(target: string, text: string, composing: boolean) => void>>;
    keyInput: ReturnType<typeof vi.fn<(target: string, key: string, shift: boolean, alt: boolean, ctrl: boolean, meta: boolean) => void>>;
    accessAction: ReturnType<typeof vi.fn<(target: string, action: string) => void>>;
    webgpu: ReturnType<typeof vi.fn<() => boolean>>;
    contrastAudit: ReturnType<typeof vi.fn<() => Promise<string>>>;
    contrastAuditAll: ReturnType<typeof vi.fn<() => Promise<string>>>;
    drawn: ReturnType<typeof vi.fn<(figure: string, camera: string) => string>>;
    free: ReturnType<typeof vi.fn<() => void>>;
}

function fakeView(): FakeView {
    let revision = 0;
    return {
        setScene: vi.fn<(nodeJson: string) => void>(),
        setSceneKept: vi.fn<(kernel: KeptKernel, frameJson: string, kept: number) => boolean>(() => true),
        releaseHeld: vi.fn<(idsJson: string) => void>(),
        materialsMade: vi.fn<() => number>(() => 0),
        setFrameProbe: vi.fn<(on: boolean) => void>(),
        frameTimings: vi.fn<() => Float64Array>(() => new Float64Array()),
        resize: vi.fn<(w: number, h: number, r: number) => void>(),
        setMotion: vi.fn<(enabled: boolean) => void>(),
        frame: vi.fn<(nowMs: number, epochMs: number) => boolean>(() => false),
        again: vi.fn<() => number | undefined>(() => undefined),
        cardFree: vi.fn<() => Promise<unknown> | undefined>(() => undefined),
        render: vi.fn<() => void>(),
        input: vi.fn<(kind: string, x: number, y: number, button: number) => void>(),
        inputPointer: vi.fn<(kind: string, x: number, y: number, button: number, pointerId: number) => void>(),
        inputPointerKind: vi.fn<(kind: string, x: number, y: number, button: number, pointerId: number, touch: boolean) => void>(),
        semanticRevision: vi.fn<() => number>(() => ++revision),
        failedAssets: vi.fn<() => string>(() => '[]'),
        setModifiers: vi.fn<(shift: boolean, alt: boolean, ctrl: boolean, meta: boolean) => void>(),
        wheel: vi.fn<(x: number, y: number, dx: number, dy: number) => boolean>(() => false),
        zoom: vi.fn<(factor: number, x: number, y: number) => boolean>(() => false),
        doubleTap: vi.fn<(x: number, y: number) => void>(),
        takeEvents: vi.fn<() => string>(() => '[]'),
        semanticTree: vi.fn<() => string>(() => '[]'),
        textInput: vi.fn<(target: string, text: string, composing: boolean) => void>(),
        keyInput: vi.fn<(target: string, key: string, shift: boolean, alt: boolean, ctrl: boolean, meta: boolean) => void>(),
        accessAction: vi.fn<(target: string, action: string) => void>(),
        webgpu: vi.fn<() => boolean>(() => true),
        contrastAudit: vi.fn<() => Promise<string>>(() => Promise.resolve("[]")),
        contrastAuditAll: vi.fn<() => Promise<string>>(() => Promise.resolve("[]")),
        drawn: vi.fn<(figure: string, camera: string) => string>(() => "{}"),
        free: vi.fn<() => void>(),
    };
}

let frames: FrameRequestCallback[] = [];
let fitters: ResizeObserverCallback[] = [];
const observerOf: ResizeObserver = { observe: () => undefined, unobserve: () => undefined, disconnect: () => undefined };

function install(): void {
    frames = [];
    fitters = [];
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', (): void => undefined);
    vi.stubGlobal(
        'ResizeObserver',
        class {
            constructor(cb: ResizeObserverCallback) {
                fitters.push(cb);
            }
            observe(): void {}
            disconnect(): void {}
        },
    );
}

afterEach(() => vi.unstubAllGlobals());


async function mount(view: FakeView, scale: number) {
    install();
    current = { loadModule: () => Promise.reject(new Error('no module in this test')),
        keepsScenes: false,
        isolated: () => { throw new Error('no isolated engine in this test'); }, sceneCanvas: () => Promise.resolve(view) };
    const ui = (s: number) => (
        <div>
            <p>beside</p>
            <OrbitalSceneCanvas pattern="canvas" config={{ type: 'canvas', mode: '2d', unitScale: s }} width={400} height={300} />
        </div>
    );
    const result = render(ui(scale));
    await act(async () => {
        await Promise.resolve();
    });
    return { ...result, rerenderWith: (s: number) => result.rerender(ui(s)) };
}


describe('OrbitalSceneCanvas touch hold', () => {
    afterEach(() => vi.useRealTimers());

    // jsdom has no PointerEvent: without one the fired events carry no pointerType, pointerId or position
    class TestPointerEvent extends MouseEvent {
        readonly pointerType: string;
        readonly pointerId: number;
        constructor(type: string, init: PointerEventInit = {}) {
            super(type, init);
            this.pointerType = init.pointerType ?? '';
            this.pointerId = init.pointerId ?? 0;
        }
    }

    async function canvasOf(view: FakeView): Promise<HTMLCanvasElement> {
        vi.stubGlobal('PointerEvent', TestPointerEvent);
        const { container } = await mount(view, 1);
        const canvas = container.querySelector('canvas');
        if (!canvas) throw new Error('no canvas');
        canvas.setPointerCapture = () => undefined;
        return canvas;
    }

    function holds(view: FakeView): number {
        return view.inputPointer.mock.calls.filter(([kind]) => kind === 'long-press').length;
    }

    it('a touch held still for the hold time is sent to the view as a long-press at its point', async () => {
        vi.useFakeTimers();
        const view = fakeView();
        const canvas = await canvasOf(view);
        fireEvent.pointerDown(canvas, { pointerType: 'touch', pointerId: 7, clientX: 40, clientY: 50, button: 0 });
        await act(async () => {
            vi.advanceTimersByTime(HOLD_MS + 1);
        });
        const hold = view.inputPointer.mock.calls.find(([kind]) => kind === 'long-press');
        expect(hold).toBeDefined();
        expect(hold?.[4]).toBe(7);
    });

    it('control: a touch that moves past the slop, lifts early, or a mouse press sends no long-press', async () => {
        vi.useFakeTimers();
        const view = fakeView();
        const canvas = await canvasOf(view);
        fireEvent.pointerDown(canvas, { pointerType: 'touch', pointerId: 1, clientX: 40, clientY: 50, button: 0 });
        fireEvent.pointerMove(canvas, { pointerType: 'touch', pointerId: 1, clientX: 40 + HOLD_SLOP_PX + 4, clientY: 50, buttons: 1 });
        await act(async () => {
            vi.advanceTimersByTime(HOLD_MS + 1);
        });
        fireEvent.pointerUp(canvas, { pointerType: 'touch', pointerId: 1, clientX: 52, clientY: 50, button: 0 });
        fireEvent.pointerDown(canvas, { pointerType: 'touch', pointerId: 2, clientX: 40, clientY: 50, button: 0 });
        fireEvent.pointerUp(canvas, { pointerType: 'touch', pointerId: 2, clientX: 40, clientY: 50, button: 0 });
        await act(async () => {
            vi.advanceTimersByTime(HOLD_MS + 1);
        });
        fireEvent.pointerDown(canvas, { pointerType: 'mouse', pointerId: 3, clientX: 40, clientY: 50, button: 0 });
        await act(async () => {
            vi.advanceTimersByTime(HOLD_MS + 1);
        });
        expect(holds(view)).toBe(0);
    });

    it('a press reports the modifier keys before its pointer input, and the browser menu never opens', async () => {
        const view = fakeView();
        const canvas = await canvasOf(view);
        fireEvent.pointerDown(canvas, { pointerType: 'mouse', pointerId: 1, clientX: 10, clientY: 10, button: 0, shiftKey: true, metaKey: true });
        expect(view.setModifiers).toHaveBeenLastCalledWith(true, false, false, true);
        const order = (fn: { mock: { invocationCallOrder: number[] } }) => fn.mock.invocationCallOrder[0] ?? 0;
        expect(order(view.setModifiers)).toBeLessThan(order(view.inputPointerKind));
        const menu = fireEvent.contextMenu(canvas);
        expect(menu).toBe(false);
    });

    async function runFrames(count: number): Promise<void> {
        for (let i = 0; i < count; i += 1) {
            const batch = frames;
            frames = [];
            await act(async () => {
                for (const cb of batch) cb(16 * (i + 1));
            });
        }
    }

    it.each([
        ['press', (c: HTMLCanvasElement) => fireEvent.pointerDown(c, { pointerType: 'mouse', pointerId: 1 })],
        ['hover', (c: HTMLCanvasElement) => fireEvent.pointerMove(c, { pointerType: 'mouse', pointerId: 1, buttons: 0 })],
        ['release', (c: HTMLCanvasElement) => fireEvent.pointerUp(c, { pointerType: 'mouse', pointerId: 1 })],
        ['cancel', (c: HTMLCanvasElement) => fireEvent.pointerCancel(c, { pointerType: 'touch', pointerId: 1 })],
        ['leave', (c: HTMLCanvasElement) => fireEvent.pointerOut(c, { pointerType: 'mouse', pointerId: 1 })],
        ['double tap', (c: HTMLCanvasElement) => fireEvent.doubleClick(c)],
        ['wheel', (c: HTMLCanvasElement) => fireEvent.wheel(c, { deltaY: 100 })],
    ])('a %s wakes the sleeping canvas for one paint', async (_name, happen) => {
        const view = fakeView();
        const canvas = await canvasOf(view);
        await runFrames(4);
        expect(frames).toHaveLength(0);
        const paints = view.render.mock.calls.length;
        await act(async () => {
            happen(canvas);
        });
        await runFrames(4);
        expect(view.render.mock.calls.length).toBe(paints + 1);
        expect(frames).toHaveLength(0);
    });

    it('a long-press wakes the sleeping canvas for one paint', async () => {
        vi.useFakeTimers();
        const view = fakeView();
        const canvas = await canvasOf(view);
        fireEvent.pointerDown(canvas, { pointerType: 'touch', pointerId: 7, clientX: 4, clientY: 5 });
        await runFrames(4);
        expect(frames).toHaveLength(0);
        const paints = view.render.mock.calls.length;
        await act(async () => {
            vi.advanceTimersByTime(HOLD_MS + 1);
        });
        await runFrames(4);
        expect(view.render.mock.calls.length).toBe(paints + 1);
        expect(frames).toHaveLength(0);
    });

    it('control: a plain press reports no modifier held', async () => {
        const view = fakeView();
        const canvas = await canvasOf(view);
        fireEvent.pointerDown(canvas, { pointerType: 'mouse', pointerId: 1, clientX: 10, clientY: 10, button: 0 });
        expect(view.setModifiers).toHaveBeenLastCalledWith(false, false, false, false);
    });
});

describe('OrbitalSceneCanvas kept drawables (EXEC-DIST-16)', () => {
    const kernel: KeptKernel = { keepScenes: () => undefined };

    async function painted(kept: number | undefined): Promise<FakeView> {
        install();
        const view = fakeView();
        current = { loadModule: () => Promise.reject(new Error('no module in this test')),
            keepsScenes: true,
            isolated: () => { throw new Error('no isolated engine in this test'); }, sceneCanvas: () => Promise.resolve(view) };
        render(<OrbitalSceneCanvas pattern="canvas" config={{ type: 'canvas', mode: '2d', painter: 'orbital' }} {...(kept !== undefined ? { kept: { kept, kernel } } : {})} width={400} height={300} />);
        await act(async () => {
            await Promise.resolve();
        });
        return view;
    }

    it('a scene whose drawables the kernel kept is painted by its id, its frame written without them', async () => {
        const view = await painted(7);
        expect(view.setScene).not.toHaveBeenCalled();
        expect(view.setSceneKept).toHaveBeenCalledTimes(1);
        const [by, frame, kept] = view.setSceneKept.mock.calls[0];
        expect(by).toBe(kernel);
        expect(kept).toBe(7);
        expect(JSON.parse(frame)).toMatchObject({ type: 'canvas', painter: 'orbital' });
        expect(JSON.parse(frame)).not.toHaveProperty('drawables');
    });

    it('edge: a kept scene the kernel has since painted again is skipped, not an error', async () => {
        install();
        const view = fakeView();
        view.setSceneKept.mockReturnValue(false);
        current = { loadModule: () => Promise.reject(new Error('no module in this test')),
            keepsScenes: true,
            isolated: () => { throw new Error('no isolated engine in this test'); }, sceneCanvas: () => Promise.resolve(view) };
        const { container } = render(<OrbitalSceneCanvas pattern="canvas" config={{ type: 'canvas', mode: '2d', painter: 'orbital' }} kept={{ kept: 3, kernel }} width={400} height={300} />);
        await act(async () => {
            await Promise.resolve();
        });
        expect(view.setSceneKept).toHaveBeenCalledTimes(1);
        expect(view.releaseHeld).not.toHaveBeenCalled();
        expect(container.textContent ?? '').not.toMatch(/not held|error/i);
    });

    it('control: a scene with written drawables is painted from its text', async () => {
        const view = await painted(undefined);
        expect(view.setSceneKept).not.toHaveBeenCalled();
        expect(view.setScene).toHaveBeenCalledTimes(1);
    });
});

describe('OrbitalSceneCanvas first scene', () => {
    const order = (fn: { mock: { invocationCallOrder: number[] } }): number => fn.mock.invocationCallOrder[0] ?? 0;

    it('sizes the surface before it sets the first scene', async () => {
        const view = fakeView();
        await mount(view, 1);
        expect(view.resize).toHaveBeenCalledTimes(1);
        expect(view.setScene).toHaveBeenCalledTimes(1);
        expect(order(view.resize)).toBeLessThan(order(view.setScene));
    });

    it('control: a changed scene is set again without another resize', async () => {
        const view = fakeView();
        const { rerenderWith } = await mount(view, 1);
        await act(async () => {
            rerenderWith(2);
        });
        expect(view.setScene).toHaveBeenCalledTimes(2);
        expect(view.resize).toHaveBeenCalledTimes(1);
    });
});

describe('orbital canvas keyMap', () => {
    function Heard({ event, on }: { event: string; on: () => void }): null {
        const bus = useEventBus();
        React.useEffect(() => bus.on(`UI:${event}`, on), [bus, event, on]);
        return null;
    }

    const keys = { keyMap: { KeyA: 'GO' }, keyUpMap: { KeyA: 'STOP' } };
    const canvases: [string, React.ReactElement][] = [
        ['2d', <OrbitalSceneCanvas pattern="canvas" config={{ type: 'canvas', mode: '2d' }} width={320} height={200} {...keys} />],
        ['3d', <OrbitalCanvas3D pattern="canvas" config={{ type: 'canvas', mode: '3d' }} {...keys} />],
    ];

    function listen(canvas: React.ReactElement) {
        install();
        current = { loadModule: () => Promise.reject(new Error('no module in this test')),
            keepsScenes: false,
            isolated: () => { throw new Error('no isolated engine in this test'); },
            sceneCanvas: () => new Promise(() => undefined),
            canvas3d: () => new Promise(() => undefined) };
        const go = vi.fn();
        const stop = vi.fn();
        render(
            <EventBusProvider debug={false}>
                <Heard event="GO" on={go} />
                <Heard event="STOP" on={stop} />
                {canvas}
            </EventBusProvider>,
        );
        return { go, stop };
    }

    it.each(canvases)('a %s board releases a held key when the window loses the keyboard', (_mode, canvas) => {
        const { stop } = listen(canvas);
        fireEvent.keyDown(window, { code: 'KeyA' });
        fireEvent.blur(window);
        fireEvent.blur(window);
        expect(stop).toHaveBeenCalledTimes(1);
    });

    it.each(canvases)('control: a %s board emits a held key once and its release once', (_mode, canvas) => {
        const { go, stop } = listen(canvas);
        fireEvent.keyDown(window, { code: 'KeyA' });
        fireEvent.keyDown(window, { code: 'KeyA', repeat: true });
        fireEvent.keyUp(window, { code: 'KeyA' });
        fireEvent.blur(window);
        expect(go).toHaveBeenCalledTimes(1);
        expect(stop).toHaveBeenCalledTimes(1);
    });
});
