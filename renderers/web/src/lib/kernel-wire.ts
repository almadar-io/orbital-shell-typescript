/**
 * The `Kernel` class surface of `@almadar/kernel` (JSON strings in, JSON strings out). The wire data it
 * speaks (`DispatchWire`, `AppliedWire`, `FrameWire`, ...) is imported from `@almadar/core/kernel-wire`.
 *
 * @packageDocumentation
 */

import type { KernelModule as RuntimeKernelModule } from '../index';
import type { KernelGpuHost, KernelGpuServerClass } from '@almadar/shell-runtime/kernel/wire';

/** The `Kernel` class `@almadar/kernel` exports: JSON strings in, JSON strings out. */
export interface KernelInstance {
  dispatch(traitName: string, entityId: string | undefined, event: string, payloadJson?: string): string;
  /** Load a lazy page's resolved program (UTF-8 JSON) into this kernel, so the page runs in its program's one kernel (EXEC-LOAD-2). */
  registerLazy(resolvedSchemaJson: Uint8Array): void;
  /** `leave` for the page entered under `mountKey` only: `[]` (a `Left[]` as JSON) when another page of this kernel entered since. */
  leaveMount(mountKey: string): string;
  /** Install the GPU answerer: every `gpu/` ask is held in the kernel and answered in ask order, and each outcome's route event reaches `completed` as `HeldGpuCompletion` JSON (`null` when it takes no route) for the host to dispatch with `dispatchHeld`. */
  installGpu(gpu: KernelGpuHost, completed: (completionJson: string) => void): void;
  /** `dispatch` with the payload the kernel holds under `heldPayload` (a gpu completion's), taken once. */
  dispatchHeld(traitName: string, entityId: string | undefined, event: string, heldPayload: number): string;
  /** Drop a held completion payload no dispatch will take. */
  dropHeldPayload(heldPayload: number): boolean;
  /** A flight for work the kernel did not wire (a dispatch the host ran on its own, a frame's browser leg). */
  openFlight(): number;
  /** `applyServerResponse` in flight order (EXEC-CONC-8): a `FoldProgressWire` as JSON, folded now or queued behind an older flight. The answer's JSON arrives as UTF-8 bytes, which the kernel copies at their size (a string is reserved at three times its length). */
  foldInOrder(flight: number, responseJson: Uint8Array, alreadyDeliveredJson?: string, blobsJson?: string): string;
  /** `foldInOrder` for an emit that entered from outside the kernel (another client's push): delivered to its declared listeners only, a `FoldProgressWire` as JSON. */
  deliverEmitToListeners(flight: number, emittedJson: string): string;
  /** `deliverEmitToListeners` for a live message of this client's own running call, whose emitter ran its own arm as that call's progress dispatch: the emitter is not delivered its own emit a second time. */
  deliverOriginEmit(flight: number, emittedJson: string): string;
  /** The oldest queued answer that can fold now, folded: a `FoldedNextWire` as JSON, or `undefined` when none waits. */
  nextFold(): string | undefined;
  /** The held render values (EXEC-DIST-16) the kernel let go of since the last call: a JSON array of ids. */
  heldReleased(): string;
  /** The blobs (EXEC-DIST-16b) the kernel let go of since the last call: a JSON array of ids, which the host drops. */
  blobsReleased(): string;
  /** The flight is done: its answers are folded, or the host gave up on them. */
  endFlight(flight: number): boolean;
  /** The leg as a host that holds the circuit state takes it: only the `[shared]` frame rows its traits read. */
  statefulLeg(legJson: string): string;
  /** Hold the topology the host's `/register` answer (JSON, `{ topology?: 'stateless' | 'stateful' }`) declares: the one the plans below are made for. */
  declareTopology(registerAnswerJson: string): void;
  /** What a dispatch wire (`DispatchWire` JSON) posts to the declared host: a `PlannedDispatch` as JSON. */
  planDispatch(dispatchWireJson: string): string;
  /** The mount legs the declared host is posted: a `MountWire`'s `legs` or `statefulLegs`, each a JSON array of `MountLegWire`. */
  mountLegs(legsJson: string, statefulLegsJson: string): string;
  /** What to post when the host refuses a leg with `SESSION_ENDED`: a `ReseedPlan` as JSON from a `SessionHeld`. */
  planReseed(sessionHeldJson: string): string;
  /** The `$FRAMES` request (`EventRequest` JSON) for a host that numbered `session`'s frames past version `since`. */
  resyncLeg(session: string, since: number): string;
  dispatchMount(seedsJson: string, entityId?: string, payloadJson?: string, route?: string, crumb?: string): string;
  /** The frame delta a painter at version `since` of this kernel's frames needs (`FrameDelta` JSON): empty when current, else a snapshot. */
  framesSince(since: number): string;
  /** The resync this client owes now (`FramesResync` JSON), `undefined` when none: asked after each `endFlight`. */
  framesResync(): string | undefined;
  restore(traitName: string, entityId: string | undefined, snapshotJson: string): string;
  tick(traitName: string, tickName: string, entityId?: string): string;
  frame(nowMs: number): string | undefined;
  framePause(): void;
  frameResume(): void;
  tickCount(): number;
  /** The theme key the server bound to this client's session with `theme/set` (mirrored from its frames); `undefined` when none is. */
  sessionTheme(): string | undefined;
  /** The locale the server bound to this client's session with `locale/set` (mirrored from its frames); `undefined` when none is. */
  sessionLocale(): string | undefined;
  /** Seed the locale the browser kept while this client holds none; `false` when it holds one or the program does not declare it. */
  seedLocale(code: string): boolean;
  /** Seed the identity the browser kept (`FrameIdentity` JSON) while no server frame has set one; `false` when one has. */
  seedIdentity(identityJson: string): boolean;
  /** The identity this client holds (`FrameIdentity` JSON), `undefined` while none is. */
  sessionIdentity(): string | undefined;
  /** The kernel's dispatch mode for a registered trait (`DispatchMode` as JSON text); throws for an unregistered one. */
  dispatchMode(traitName: string): string;
  /** The mode of a host-run dispatch this browser folds (`DispatchMode` JSON): a trait this program does not hold is the host's. */
  hostDispatchMode(traitName: string): string;
  /** The config the kernel binds as `@config` for a registered trait (JSON text); throws for an unregistered one. */
  traitConfig(traitName: string): string;
  getState(traitName: string, entityId?: string): string;
  /** The page's locale `i18n/t` paints in when a dispatch names none; the program carries its own messages. */
  setViewerLocale(locale: string | undefined): void;
  /** The host runs the listeners of every emit it marks `dispatched` (the JS runtime, `orbital-server`). */
  setHostFansOut(fansOut: boolean): void;
  /** Carry each hop's `@entity` before and after it on the dispatch's transitions, for a verifier (EXEC-STEP-10). */
  setRecordEntityAfter(record: boolean): void;
  /** Carry each executed hop's effects on the dispatch's transitions, for a verifier or debugger; off by default (P-049). */
  setHopEffects(carry: boolean): void;
  /** Record each dispatch as a trace item while on, for the host's `program/live { kind: "trace" }` streams (EXEC-DIST-14). */
  setTraceOn(on: boolean): void;
  /** The trace items recorded since the last take, in dispatch order: a JSON array. */
  takeTrace(): string;
  /** Measure each recorded dispatch while on (EXEC-COST-1). */
  setTraceCost(on: boolean): void;
  /** The items recorded since the last take, each `{ plain, costed? }` (EXEC-COST-1): a JSON array. */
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
  mount(traitsJson: string): void;
  /** The page `mountKey` holds `traitsJson`, opened at `routePath` when it has one: an `Entered` as JSON (the seeds to mount, the traits that left with the legs that release them). */
  enter(routePath: string | undefined, mountKey: string, traitsJson: string): string;
  /** Every trait the page entered leaves: `Left[]` as JSON. */
  leave(): string;
  /** The host's report of whether a trait's rendered output is on screen; gates its `[visible]` ticks. */
  setTraitOnScreen(traitName: string, onScreen: boolean): void;
  seed(entityType: string, rowsJson: string): void;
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
  /** The resolved program's JSON as UTF-8 bytes, which the kernel copies at their size (a string is reserved at three times its length). */
  Kernel: new (resolvedSchemaJson: Uint8Array, clientId: string) => KernelInstance;
  /** The module's GPU answerer: a kernel installs only a `GpuHost` of its own instance. */
  GpuHost: new () => KernelGpuHost;
  /** One more instance of this module with its own memory and the language installed (`@almadar/kernel/client/instance`); each guest's kernel runs on one, freed once nothing references it (G-ORBITAL-WASM-009). */
  isolate(): Promise<KernelModule>;
}

export type KernelLoader = () => Promise<KernelModule>;


