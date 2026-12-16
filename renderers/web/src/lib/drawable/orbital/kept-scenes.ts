/**
 * The `render-ui`s this shell's scene canvas reads as kept drawables (EXEC-DIST-16): a 2D `canvas` drawn by
 * orbital-canvas (`Canvas` with `painter: orbital`, through `OrbitalSceneCanvas`). A kernel on the canvas's module
 * declares them (`Kernel.keepScenes`); their drawables then cross as `{ "$kept": n }`.
 *
 * @packageDocumentation
 */

import type { KeptDrawables } from '@almadar/shell-runtime/kernel/held-values';

export type { KeptDrawables };

export const KEPT_SCENES = JSON.stringify([{ type: 'canvas', props: { painter: 'orbital', mode: '2d' } }]);

/** The kept id `drawables` names, or `undefined` for drawables written out. */
export function keptId(drawables: readonly object[] | KeptDrawables | undefined): number | undefined {
  return drawables !== undefined && !Array.isArray(drawables) && '$kept' in drawables ? drawables.$kept : undefined;
}
