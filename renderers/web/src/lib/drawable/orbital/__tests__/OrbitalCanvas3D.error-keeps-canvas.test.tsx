/**
 * The 3D view is bound to the canvas element it was made on: a scene error must not remount that canvas, or the next
 * good scene draws to a detached element and the page stays blank (ui-arena-board-3d, 2026-11-07).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, fireEvent, render, screen }from '@testing-library/react';
import type { KernelCanvas3D } from '@almadar/shell-runtime/kernel/wire';
import type { KernelEngineValue } from '../../../../providers/KernelEngineContext';

let current: KernelEngineValue | null = null;
vi.mock('../../../../providers/KernelEngineContext', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../../providers/KernelEngineContext')>();
    return { ...actual, useKernelEngine: () => current };
});

import { OrbitalCanvas3D } from '../OrbitalCanvas3D';

function fakeView(failFirst: boolean): KernelCanvas3D & { scenes: string[] } {
    let calls = 0;
    const scenes: string[] = [];
    return {
        scenes,
        setScene(nodeJson: string): void {
            calls += 1;
            if (failFirst && calls === 1) throw new Error('draw-shape item `shape-1`: `size` is missing or not a number');
            scenes.push(nodeJson);
        },
        resize: () => undefined,
        setReducedMotion: () => undefined,
        again: () => undefined,
        render: () => undefined,
        frame: () => false,
        webgpu: () => true,
        pointerDown: () => undefined,
        pointerMove: () => false,
        pointerLeave: () => undefined,
        pointerUp: () => 'null',
        wheel: () => false,
        camera: () => 'null',
        setCameraPosition: () => false,
        lookAt: () => false,
        resetCamera: () => false,
        free: () => undefined,
    };
}

function engine(view: KernelCanvas3D, made: HTMLCanvasElement[]): KernelEngineValue {
    return {
        loadModule: () => Promise.reject(new Error('no module in this test')),
        keepsScenes: false,
        isolated: () => { throw new Error('no isolated engine in this test'); },
        canvas3d: (canvas: HTMLCanvasElement) => {
            made.push(canvas);
            return Promise.resolve(view);
        },
    };
}

async function mount(view: KernelCanvas3D, made: HTMLCanvasElement[], unitScale: number) {
    current = engine(view, made);
    const ui = (scale: number) => <OrbitalCanvas3D pattern="canvas" config={{ type: 'canvas', mode: '3d', unitScale: scale }} />;
    const result = render(ui(unitScale));
    await act(async () => {
        await Promise.resolve();
    });
    return { ...result, rerenderWith: (scale: number) => result.rerender(ui(scale)) };
}

describe('OrbitalCanvas3D through a scene error', () => {
    it('keeps the canvas the view draws to, shows the error over it, and draws the next good scene there', async () => {
        vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} });
        const view = fakeView(true);
        const made: HTMLCanvasElement[] = [];
        const { container, rerenderWith } = await mount(view, made, 2);
        expect(screen.getByText(/`size`/)).toBeTruthy();
        const canvas = container.querySelector('canvas');
        expect(canvas).toBe(made[0]);
        await act(async () => {
            rerenderWith(3);
        });
        expect(screen.queryByText(/`size`/)).toBeNull();
        expect(container.querySelector('canvas')).toBe(made[0]);
        expect(made).toHaveLength(1);
        expect(view.scenes).toHaveLength(1);
        vi.unstubAllGlobals();
    });

    it('control: a scene that maps keeps one canvas and shows no error', async () => {
        vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} });
        const view = fakeView(false);
        const made: HTMLCanvasElement[] = [];
        const { container } = await mount(view, made, 2);
        expect(container.querySelector('canvas')).toBe(made[0]);
        expect(container.querySelector('.game-canvas-3d__error')).toBeNull();
        expect(view.scenes).toHaveLength(1);
        vi.unstubAllGlobals();
    });
});

async function release(answer: string) {
    vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} });
    const view: KernelCanvas3D = { ...fakeView(false), pointerUp: () => answer };
    current = engine(view, []);
    const onShapeClick = vi.fn<(payload: { id: string; index: number }) => void>();
    const { container } = render(<OrbitalCanvas3D pattern="canvas" config={{ type: 'canvas', mode: '3d', unitScale: 2 }} onShapeClick={onShapeClick} />);
    await act(async () => {
        await Promise.resolve();
    });
    const canvas = container.querySelector('canvas');
    if (!canvas) throw new Error('no canvas');
    await act(async () => {
        fireEvent.pointerUp(canvas);
    });
    vi.unstubAllGlobals();
    return { container, onShapeClick };
}

describe('OrbitalCanvas3D pointer answer', () => {
    it('refuses a drifted answer and shows why', async () => {
        const { container, onShapeClick } = await release('{"shape":{"id":"a"}}');
        expect(container.querySelector('.game-canvas-3d__error')).not.toBeNull();
        expect(onShapeClick).not.toHaveBeenCalled();
    });

    it('control: a good answer decodes and reaches the click', async () => {
        const { container, onShapeClick } = await release('{"shape":{"id":"a","index":1}}');
        expect(container.querySelector('.game-canvas-3d__error')).toBeNull();
        expect(onShapeClick).toHaveBeenCalledWith({ id: 'a', index: 1 });
    });
});
