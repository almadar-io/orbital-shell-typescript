/**
 * A guest's kernel runs on a module instance of its own, and what its program writes on the graphics card is known to
 * that instance alone: its canvases are made from the same instance, or a picture names memory nobody has.
 */
import { describe, expect, it } from 'vitest';
import type { KernelModule } from '../../lib/kernel-wire';
import type { KernelCanvas3D, KernelGpuHost, KernelSceneCanvas } from '@almadar/shell-runtime/kernel/wire';
import { kernelEngine, type KernelEngineHost, type KernelEngineValue } from '../kernel-engine';

interface Made { kind: 'gpu' | 'canvas3d' | 'sceneCanvas'; by: KernelModule }

function engineOf(): { engine: KernelEngineValue; page: KernelModule; made: Made[] } {
  const made: Made[] = [];
  const instance = (): KernelModule => ({ isolate: () => Promise.resolve(instance()) }) as Partial<KernelModule> as KernelModule;
  const page = instance();
  const host: KernelEngineHost = {
    gpu: (by) => { made.push({ kind: 'gpu', by }); return {} as Partial<KernelGpuHost> as KernelGpuHost; },
    canvas3d: (_canvas, by) => { made.push({ kind: 'canvas3d', by }); return Promise.resolve({} as Partial<KernelCanvas3D> as KernelCanvas3D); },
    sceneCanvas: (_canvas, by) => { made.push({ kind: 'sceneCanvas', by }); return Promise.resolve({} as Partial<KernelSceneCanvas> as KernelSceneCanvas); },
  };
  return { engine: kernelEngine(() => Promise.resolve(page), host), page, made };
}

async function makeAll(engine: KernelEngineValue): Promise<void> {
  await engine.loadModule();
  engine.gpu?.();
  await engine.canvas3d?.(document.createElement('canvas'));
  await engine.sceneCanvas?.(document.createElement('canvas'));
}

describe('which kernel module a canvas is made from', () => {
  it("makes a guest's canvases from the instance its graphics card answers on", async () => {
    const { engine, page, made } = engineOf();
    await makeAll(engine.isolated());
    expect(made.map((m) => m.kind)).toEqual(['gpu', 'canvas3d', 'sceneCanvas']);
    expect(made[0].by).not.toBe(page);
    expect(made[1].by).toBe(made[0].by);
    expect(made[2].by).toBe(made[0].by);
  });

  it("control: the page's own canvases are made from the page's module", async () => {
    const { engine, page, made } = engineOf();
    await makeAll(engine);
    expect(made.every((m) => m.by === page)).toBe(true);
  });
});
