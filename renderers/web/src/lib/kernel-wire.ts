/**
 * The `Kernel` class surface of `@almadar/kernel` (JSON strings in, JSON strings out). The wire data it
 * speaks (`DispatchWire`, `AppliedWire`, `FrameWire`, ...) is imported from `@almadar/core/kernel-wire`.
 *
 * @packageDocumentation
 */

import type { KernelModule as RuntimeKernelModule } from '../index';
import type { IslandLearn, IslandRun, KernelIslands } from '@almadar/shell-browser/kernel-loader';
import type { KernelCanvas3D, KernelGpuHost, KernelGpuServerClass, KernelSceneCanvas, ProgramHalves } from '@almadar/shell-runtime/kernel/wire';

/** A program a kernel module opened; `free` lets go of it. */
export interface KernelProgram {
  boot(clientId: string, halves: ProgramHalves): KernelInstance;
  free(): void;
}

/** The `Kernel` class `@almadar/kernel` exports: JSON strings in, JSON strings out. */
export interface KernelInstance {
  /** Post one `ClientIn` (JSON) into the client port; answers the input number every `ClientOut` it causes carries. */
  post(messageJson: string): number;
  /** The program this kernel opened: it boots another kernel of the same module without parsing it again. */
  openedProgram(): KernelProgram;
  /** Run what was posted, at the host's monotonic `nowMs`, until every job waits on an answer. */
  run(nowMs: number): void;
  /** Everything the port asks of the host now: a JSON array of `ClientOut`, held values by reference. */
  take(): string;
  /** The last dispatch's kernel run and answer encode (ns) and answer size (bytes) as JSON; `undefined` without a cost meter. */
  dispatchStages(): string | undefined;
  /** Answer post `ask` with a framed answer's head (UTF-8) whose blob markers name the ids `handedJson` lists (EXEC-DIST-16b); answers the input number. */
  answerFramed(ask: number, status: number, bytes: Uint8Array, handedJson?: string): number;
  /** Install the GPU answerer: every `gpu/` ask is held in the kernel, which starts and answers them in ask order (submitted jobs may overlap, EXEC-GPU-1), and each outcome's route event reaches `completed` as `HeldGpuCompletion` JSON (`null` when it takes no route), which the host posts as `ClientIn.dispatchHeld`. */
  installGpu(gpu: KernelGpuHost, completed: (completionJson: string) => void): void;
  /** Load a lazy page's resolved program (UTF-8 JSON) into this kernel, so the page runs in its program's one kernel (EXEC-LOAD-2). */
  registerLazy(resolvedSchemaJson: Uint8Array): void;
  /** The held render values (EXEC-DIST-16) the kernel let go of since the last call: a JSON array of ids. */
  heldReleased(): string;
  /** The blobs (EXEC-DIST-16b) the kernel let go of since the last call: a JSON array of ids, which the host drops. */
  blobsReleased(): string;
  /** The frame delta a painter at version `since` of this kernel's frames needs (`FrameDelta` JSON): empty when current, else a snapshot. */
  framesSince(since: number): string;
  /** What a painter holding `paintedJson` does with `deltaJson` (its first op is enough): `applied`, `stale` or `gap`. */
  frameAdmits(paintedJson: string, deltaJson: string): string;
  /** The theme key the server bound to this client's session with `theme/set` (mirrored from its frames); `undefined` when none is. */
  sessionTheme(): string | undefined;
  /** The locale the server bound to this client's session with `locale/set` (mirrored from its frames); `undefined` when none is. */
  sessionLocale(): string | undefined;
  /** The identity frame (`FrameIdentity` JSON) the kernel mirrored from the server; `undefined` while none arrived. */
  sessionIdentity(): string | undefined;
  /** `SessionViewerWire` JSON: the `@user` the kernel binds for this client's session (the anonymous one while identity is pending) and whether a subject is bound; throws when it cannot be read. */
  sessionViewer(): string;
  /** The kernel's dispatch mode for a registered trait (`DispatchMode` as JSON text); throws for an unregistered one. */
  dispatchMode(traitName: string): string;
  /** The config the kernel binds as `@config` for a registered trait (JSON text); throws for an unregistered one. */
  traitConfig(traitName: string): string;
  /** The linked schema the kernel registered under `name` (JSON text); throws for an unregistered program. */
  registeredSchema(name: string): string;
  getState(traitName: string, entityId?: string): string;
  /** The host's statement, made when it creates this kernel, that it opened a `store` kernel over the browser's rows: a mount opens its session there too. */
  stateBrowserStore(): void;
  /** The page's locale `i18n/t` paints in when a dispatch names none; the program carries its own messages. */
  setViewerLocale(locale: string | undefined): void;
  /** The `render-ui`s whose drawables this page's scene canvas reads in this module, a JSON array of `{ type, props }`: their drawables cross as `{ "$kept": n }` (EXEC-DIST-16). */
  keepScenes(keepJson: string): void;
  /** Carry each hop's `@entity` before and after it on the dispatch's transitions, for a verifier (EXEC-STEP-10). */
  setRecordEntityAfter(record: boolean): void;
  /** Carry each executed hop's effects on the dispatch's transitions, for a verifier or debugger; off by default (P-049). */
  setHopEffects(carry: boolean): void;
  /** Record each dispatch as a trace item while on, for the host's `program/live { kind: "trace" }` streams (EXEC-DIST-14). */
  setTraceOn(on: boolean): void;
  /** The trace items recorded since the last take, in dispatch order: a JSON array. */
  takeTrace(): string;
  /** Measure each recorded dispatch while on (EXEC-COST-1). */
  setObservesTransitions(on: boolean): void;
  setTraceCost(on: boolean): void;
  /** Record each dispatch's seeds as replay steps while on (EXEC-DIST-14). */
  setTraceSteps(on: boolean): void;
  /** The items recorded since the last take, each `{ plain, costed?, steps? }` (EXEC-COST-1, EXEC-DIST-14): a JSON array. */
  takeTraceViews(): string;
  /** Carry each frame response's `effectResults` (omitted otherwise), for a verifier. */
  setFrameEffectResults(carry: boolean): void;
  /** The kernel's mounts for a host start on `side` (`client|server|process|start`): `MountSeed[]` as JSON. */
  bootMounts(side: string): string;
  /** The kernel's mounts for a client opening `routePath`: `MountSeed[]` as JSON. */
  routeMounts(routePath: string): string;
  /** The circuit a client mounts for `page` or `route` (neither: the initial page): a `PageCircuit` as JSON. */
  pageCircuit(page?: string, route?: string): string;
  /** One question about the registered program (a `ContractQuery` as JSON): its answer as JSON. */
  contractQuery(queryJson: string): string;
  seed(entityType: string, rowsJson: string): void;
  /** Adds a program's compiled islands (its `islands` asset) to this kernel, run by `run`; learns later ones with `learn`. */
  installIslands(specsJson: string, run: IslandRun, learn: IslandLearn): void;
  free(): void;
}

/**
 * What a host's loader resolves: the `@almadar/kernel` module with its WebAssembly already
 * initialised and its language installed (`loadBrowserKernel` in a browser, `initSync` in Node). `@almadar/ui` never imports the
 * package itself, so the default bundle carries none of it.
 */
export interface KernelModule extends RuntimeKernelModule {
  /** The wasm `Server`, which holds `gpu/` asks for an installed answerer. */
  Server: KernelGpuServerClass;
  /** Absent when the program has no compiled islands; else every kernel built from this module takes them in once, right after it is built. */
  islands?: KernelIslands;
  /** The resolved program's JSON as UTF-8 bytes, which the kernel copies at their size (a string is reserved at three times its length). */
  Kernel: new (resolvedSchemaJson: Uint8Array, clientId: string, halves: ProgramHalves) => KernelInstance;
  /** The module's GPU answerer: a kernel installs only a `GpuHost` of its own instance. */
  GpuHost: new () => KernelGpuHost;
  /** The module's canvases: each draws what programs on this same instance wrote on the graphics card. */
  Canvas3D: { create(canvas: HTMLCanvasElement): Promise<KernelCanvas3D> };
  SceneCanvas: { create(canvas: HTMLCanvasElement): Promise<KernelSceneCanvas> };
  /** One more instance of this module with its own memory and the language installed (`@almadar/kernel/client/instance`); each guest's kernel runs on one, freed once nothing references it (G-ORBITAL-WASM-009). */
  isolate(): Promise<KernelModule>;
}

export type KernelLoader = () => Promise<KernelModule>;


