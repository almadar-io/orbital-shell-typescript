/**
 * The `render-ui`s this shell's scene canvas reads as kept drawables (EXEC-DIST-16): a 2D `canvas` drawn by
 * orbital-canvas (`Canvas` with `painter: orbital`, through `OrbitalSceneCanvas`). A kernel on the canvas's module
 * declares them (`Kernel.keepScenes`); their drawables then cross as `{ "$kept": n }`.
 *
 * @packageDocumentation
 */

import { KEPT_KERNEL, type KeptDrawables, type KeptKernel } from '@almadar/shell-runtime/kernel/held-values';

export type { KeptDrawables };

/** A kept list: its number and the kernel that holds it. */
export interface KeptScene {
  readonly kept: number;
  readonly kernel: KeptKernel;
}

export const KEPT_SCENES = JSON.stringify([{ type: 'canvas', props: { painter: 'orbital', mode: '2d' } }]);

/** The kept list `drawables` names, or `undefined` for drawables written out. */
export function keptScene(drawables: readonly object[] | KeptDrawables | undefined): KeptScene | undefined {
  return drawables !== undefined && !Array.isArray(drawables) && '$kept' in drawables
    ? { kept: drawables.$kept, kernel: drawables[KEPT_KERNEL] }
    : undefined;
}
