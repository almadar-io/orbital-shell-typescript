/**
 * The kernel engine a `KernelEngineProvider` supplies: what its circuits run on, and how a guest's view gets an
 * instance of its own. Kept apart from the React context so a module that only builds engines imports no provider.
 *
 * @packageDocumentation
 */
import type { KernelModule } from '../lib/kernel-wire';
import type { KernelClock } from '../lib/kernel-frames';
import type { OsHostPort } from '@almadar/shell-runtime/kernel/os-port';
import type { KernelCanvas3DFactory, KernelGpuHost, KernelSceneCanvasFactory } from '@almadar/shell-runtime/kernel/wire';

export interface KernelEngineValue {
  /** Resolves the initialised `@almadar/kernel` module, its language installed (`@almadar/shell-browser/kernel-loader`); shared by every circuit under the provider. */
  loadModule: () => Promise<KernelModule>;
  /** The module `loadModule` has already resolved, for an answer needed before the first paint. */
  installedModule?: () => KernelModule | undefined;
  /** The clock every circuit kernel's port runs on (its ticks and live-stream deadlines); absent, the page's. */
  clock?: KernelClock;
  /** The host's `os` port (`createFetchOsHost(fetch)`) every local-store kernel under the provider is opened with; absent, a program's `os` asks are denied. */
  os?: OsHostPort;
  /** The host's GPU answerer (the kernel module's `GpuHost`), made once after the module loads and installed into every circuit kernel under the provider; absent, a `gpu/` ask answers `unsupported`. */
  gpu?: () => KernelGpuHost;
  /** The same engine on a new instance of the kernel module, its own memory freed once nothing references it: what a guest's view runs on (G-ORBITAL-WASM-009). The evaluator every render reads stays on this engine's instance. */
  isolated: () => KernelEngineValue;
  /** Makes an orbital-canvas 3D view on a page canvas once the module has loaded; absent, a 3D canvas has no renderer. */
  canvas3d?: KernelCanvas3DFactory;
  /** Makes an orbital-canvas scene canvas (2D instruments, diagrams) on a page canvas once the module has loaded. */
  sceneCanvas?: KernelSceneCanvasFactory;
  /** Whether a kernel this engine loads runs on the module its scene canvas is made from, so the canvas reads the kernel's kept drawables (EXEC-DIST-16); an isolated engine's kernels do not. */
  keepsScenes: boolean;
}

/** What a host gives an engine beside its loader. */
export interface KernelEngineHost {
  clock?: KernelClock;
  os?: OsHostPort;
  /** Makes the GPU answerer from the loaded module (`(module) => new module.GpuHost()`): a kernel installs only one of its own instance. */
  gpu?: (module: KernelModule) => KernelGpuHost;
  /** Makes a 3D view on a page canvas (`(canvas) => Canvas3D.create(canvas)`). */
  canvas3d?: KernelCanvas3DFactory;
  /** Makes a scene canvas on a page canvas (`(canvas) => SceneCanvas.create(canvas)`). */
  sceneCanvas?: KernelSceneCanvasFactory;
}

/** A wasm32 trap leaves its module instance unusable for good, whichever view or engine reaches it next. */
const trappedModules = new WeakMap<KernelModule, Error>();

export function kernelModuleTrapped(module: KernelModule, error: Error): void {
  trappedModules.set(module, error);
}

/** The engine whose circuits run on the module `loadModule` resolves; `isolated()` is the same engine on a new instance of it. */
export function kernelEngine(loadModule: () => Promise<KernelModule>, host: KernelEngineHost = {}, isolatedModule = false): KernelEngineValue {
  const { clock, os, gpu, canvas3d, sceneCanvas } = host;
  let loaded: KernelModule | undefined;
  let gpuHost: KernelGpuHost | undefined;
  const ready = (): Promise<KernelModule> => loadModule().then((module) => {
    const trap = trappedModules.get(module);
    if (trap !== undefined) throw trap;
    return (loaded = module);
  });
  const loadedModule = (): KernelModule => {
    if (loaded === undefined) throw new Error("the GPU answerer is made once the kernel module has loaded");
    return loaded;
  };
  return {
    loadModule: ready,
    installedModule: () => loaded,
    ...(clock !== undefined ? { clock } : {}),
    ...(os !== undefined ? { os } : {}),
    ...(gpu !== undefined ? { gpu: () => (gpuHost ??= gpu(loadedModule())) } : {}),
    ...(canvas3d !== undefined ? { canvas3d: (canvas: HTMLCanvasElement) => ready().then(() => canvas3d(canvas)) } : {}),
    ...(sceneCanvas !== undefined ? { sceneCanvas: (canvas: HTMLCanvasElement) => ready().then(() => sceneCanvas(canvas)) } : {}),
    keepsScenes: sceneCanvas !== undefined && !isolatedModule,
    isolated: () => {
      let own: Promise<KernelModule> | undefined;
      return kernelEngine(() => (own ??= ready().then((module) => module.isolate())), host, true);
    },
  };
}
