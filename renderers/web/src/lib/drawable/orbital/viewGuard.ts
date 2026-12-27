import type { KernelCanvas3D, KernelSceneCanvas } from '@almadar/shell-runtime/kernel/wire';

/** A canvas's frame loop: it asks for animation frames only while a write is pending or the crate says one is due. */
export interface FrameLoop {
    /** No animation frame is pending, so the view's clock is stale. */
    asleep(): boolean;
    /** A write is pending: the next animation frame paints it. */
    wake(): void;
    /** The pending animation frame runs now; nothing happens while none is pending. */
    now(): void;
    stop(): void;
}

/**
 * `tick` hears whether a write is pending and answers as the view's `again`: 0 the next frame, more after that many
 * ms, `undefined` sleep.
 */
export function createFrameLoop(tick: (now: number, written: boolean) => number | undefined): FrameLoop {
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending = false;
    let stopped = false;
    const schedule = (): void => {
        if (stopped) return;
        clearTimeout(timer);
        if (frame === 0) frame = requestAnimationFrame(run);
    };
    const wake = (): void => {
        pending = true;
        schedule();
    };
    const run = (now: number): void => {
        frame = 0;
        const written = pending;
        pending = false;
        const wait = tick(now, written);
        if (stopped) return;
        if (pending || (wait !== undefined && wait <= 0)) schedule();
        // the one instant the crate named, for a paced material
        else if (wait !== undefined) timer = setTimeout(schedule, wait);
    };
    // a new loop has a view nothing has painted
    wake();
    return {
        asleep: () => frame === 0,
        wake,
        now: () => {
            if (frame === 0) return;
            cancelAnimationFrame(frame);
            run(performance.now());
        },
        stop: () => {
            stopped = true;
            clearTimeout(timer);
            cancelAnimationFrame(frame);
            frame = 0;
        },
    };
}

/** A canvas's frame loop as its view's writes see it. */
export interface Sleeper {
    asleep(): boolean;
    wake(): void;
}

function writer(view: { frame(nowMs: number, epochMs: number): boolean }, loop: Sleeper) {
    // a sleeping view's clock is stale: springs and a following camera would jump the whole gap
    const tellTime = (): void => {
        const now = performance.now();
        try {
            if (view.frame(now, performance.timeOrigin + now)) loop.wake();
        } catch (cause) {
            // a returned scene error must not block the write that replaces the scene; the loop's next tick reports it
            if (cause instanceof WebAssembly.RuntimeError) throw cause;
        }
    };
    return <T>(run: () => T, changed: (answer: T) => boolean = () => true): T => {
        if (loop.asleep()) tellTime();
        let answer: T;
        try {
            answer = run();
        } catch (cause) {
            // the failure is what the page shows next
            loop.wake();
            throw cause;
        }
        if (changed(answer)) loop.wake();
        return answer;
    };
}

/** `view` whose writes wake its loop. Every member is listed, so a new one does not compile until it is placed. */
export function wakingSceneCanvas(view: KernelSceneCanvas, loop: Sleeper): KernelSceneCanvas {
    const write = writer(view, loop);
    return {
        setScene: (node) => write(() => view.setScene(node)),
        setSceneKept: (kernel, frame, kept) => write(() => view.setSceneKept(kernel, frame, kept)),
        resize: (w, h, r) => write(() => view.resize(w, h, r)),
        setMotion: (on) => write(() => view.setMotion(on)),
        input: (k, x, y, b) => write(() => view.input(k, x, y, b)),
        inputPointer: (k, x, y, b, id) => write(() => view.inputPointer(k, x, y, b, id)),
        inputPointerKind: (k, x, y, b, id, touch) => write(() => view.inputPointerKind(k, x, y, b, id, touch)),
        wheel: (x, y, dx, dy, zoom) => write(() => view.wheel(x, y, dx, dy, zoom)),
        zoom: (f, x, y) => write(() => view.zoom(f, x, y)),
        doubleTap: (x, y) => write(() => view.doubleTap(x, y)),
        textInput: (t, text, composing) => write(() => view.textInput(t, text, composing)),
        keyInput: (t, key, s, a, c, m) => write(() => view.keyInput(t, key, s, a, c, m)),
        accessAction: (t, action) => write(() => view.accessAction(t, action)),
        releaseHeld: (ids) => view.releaseHeld(ids),
        setModifiers: (s, a, c, m) => view.setModifiers(s, a, c, m),
        setFrameProbe: (on) => view.setFrameProbe(on),
        frame: (now, epoch) => view.frame(now, epoch),
        again: () => view.again(),
        cardFree: () => view.cardFree(),
        render: () => view.render(),
        materialsMade: () => view.materialsMade(),
        frameTimings: () => view.frameTimings(),
        takeEvents: () => view.takeEvents(),
        semanticRevision: () => view.semanticRevision(),
        failedAssets: () => view.failedAssets(),
        semanticTree: () => view.semanticTree(),
        webgpu: () => view.webgpu(),
        drawn: (figure, camera) => view.drawn(figure, camera),
        contrastAudit: () => view.contrastAudit(),
        contrastAuditAll: () => view.contrastAuditAll(),
        free: () => view.free(),
    };
}

/** [`wakingSceneCanvas`] for the 3D view: a pointer move or camera call that answers false changed nothing. */
export function wakingCanvas3D(view: KernelCanvas3D, loop: Sleeper): KernelCanvas3D {
    const write = writer(view, loop);
    const moved = (answer: boolean): boolean => answer;
    return {
        setScene: (node, theme) => write(() => view.setScene(node, theme)),
        resize: (w, h, r) => write(() => view.resize(w, h, r)),
        setReducedMotion: (reduced) => write(() => view.setReducedMotion(reduced)),
        pointerDown: (id, x, y, b, touch) => view.pointerDown(id, x, y, b, touch),
        pointerMove: (id, x, y) => write(() => view.pointerMove(id, x, y), moved),
        pointerLeave: () => write(() => view.pointerLeave()),
        pointerUp: (id, x, y, units, tiles) => write(() => view.pointerUp(id, x, y, units, tiles)),
        wheel: (dy) => write(() => view.wheel(dy), moved),
        setCameraPosition: (p) => write(() => view.setCameraPosition(p), moved),
        lookAt: (t) => write(() => view.lookAt(t), moved),
        resetCamera: () => write(() => view.resetCamera(), moved),
        frame: (now, epoch) => view.frame(now, epoch),
        again: () => view.again(),
        render: () => view.render(),
        webgpu: () => view.webgpu(),
        camera: () => view.camera(),
        free: () => view.free(),
    };
}

/**
 * Calls into one WebAssembly view. A call that traps (a renderer panic) leaves the view's borrow held, so the view is
 * dead: no later call reaches it, `free` included.
 */
export interface ViewGuard {
    /** Whether a call trapped. */
    readonly dead: boolean;
    /** Run one call on the view; `undefined` when the view is dead or the call threw, after `onError` heard why. */
    call<T>(run: () => T, onError: (message: string) => void): T | undefined;
}

export function createViewGuard(): ViewGuard {
    let dead = false;
    return {
        get dead() {
            return dead;
        },
        call(run, onError) {
            if (dead) return undefined;
            try {
                return run();
            } catch (cause) {
                if (cause instanceof WebAssembly.RuntimeError) dead = true;
                onError(String(cause));
                return undefined;
            }
        },
    };
}
