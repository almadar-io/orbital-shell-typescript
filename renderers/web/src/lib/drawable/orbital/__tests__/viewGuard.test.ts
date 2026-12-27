/**
 * A wasm view whose call traps keeps its borrow held, so no later call may reach it; a returned error leaves it alive.
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { createFrameLoop, createViewGuard } from '../viewGuard';

describe('createViewGuard', () => {
    it('a call that traps kills the view: later calls never run', () => {
        const guard = createViewGuard();
        const onError = vi.fn();
        const result = guard.call(() => {
            throw new WebAssembly.RuntimeError('unreachable');
        }, onError);
        expect(result).toBeUndefined();
        expect(onError).toHaveBeenCalledTimes(1);
        expect(onError.mock.calls[0]?.[0]).toContain('unreachable');
        expect(guard.dead).toBe(true);
        const later = vi.fn(() => 1);
        expect(guard.call(later, onError)).toBeUndefined();
        expect(later).not.toHaveBeenCalled();
        expect(onError).toHaveBeenCalledTimes(1);
    });

    it('a call that throws an ordinary error leaves the view alive', () => {
        const guard = createViewGuard();
        const onError = vi.fn();
        expect(
            guard.call(() => {
                throw new Error('bad scene');
            }, onError),
        ).toBeUndefined();
        expect(onError).toHaveBeenCalledTimes(1);
        expect(guard.dead).toBe(false);
        expect(guard.call(() => 7, onError)).toBe(7);
    });

    it('a healthy call returns its value', () => {
        const guard = createViewGuard();
        const onError = vi.fn();
        expect(guard.call(() => 'ok', onError)).toBe('ok');
        expect(onError).not.toHaveBeenCalled();
        expect(guard.dead).toBe(false);
    });
});

describe('createFrameLoop now', () => {
    afterEach(() => vi.unstubAllGlobals());

    function clock(): { pending: Map<number, FrameRequestCallback>; next(at: number): void } {
        const pending = new Map<number, FrameRequestCallback>();
        let id = 0;
        vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback): number => {
            pending.set(++id, cb);
            return id;
        });
        vi.stubGlobal('cancelAnimationFrame', (at: number): void => void pending.delete(at));
        return {
            pending,
            next: (at) => {
                const due = [...pending.values()];
                pending.clear();
                for (const cb of due) cb(at);
            },
        };
    }

    it('runs the pending frame at once, and that frame does not come again', () => {
        const frames = clock();
        const tick = vi.fn<(now: number, written: boolean) => number | undefined>(() => 0);
        const loop = createFrameLoop(tick);
        frames.next(1);
        expect(tick).toHaveBeenCalledTimes(1);
        loop.now();
        expect(tick).toHaveBeenCalledTimes(2);
        expect(frames.pending.size).toBe(1);
        frames.next(2);
        expect(tick).toHaveBeenCalledTimes(3);
    });

    it('does nothing while asleep or stopped', () => {
        const frames = clock();
        const tick = vi.fn<(now: number, written: boolean) => number | undefined>(() => undefined);
        const loop = createFrameLoop(tick);
        frames.next(1);
        loop.now();
        expect(tick).toHaveBeenCalledTimes(1);
        loop.wake();
        loop.stop();
        loop.now();
        expect(tick).toHaveBeenCalledTimes(1);
    });
});
