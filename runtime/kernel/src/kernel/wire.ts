import type { KernelEvaluatorExports } from '@almadar/core';
import type { EventRequest, FrameWire } from '@almadar/core/kernel-wire';
import type { KeptKernel } from './held-values.js';

/** Fired ticks keyed by the orbital that declares them: the one a `runTick` request is addressed to. */
export type FiredByOrbital = FrameWire['fired'];

/**
 * The server-role kernel's wire is `@almadar/core/kernel-wire` (generated from orbital-core `embed::wire`);
 * re-exported here for the kernel module's callers. Only the `Server` class surface lives in this file.
 */
export type {
  CallerWire,
  CallRoutesWire,
  CallSiteWire,
  IoAnswerWire,
  IoReplyWire,
  IoRequestWire,
  NextWire,
  PendingRequestWire,
  ResolveProgressWire,
  ServerProgressWire,
  Settled,
  SubstrateFailureWire,
} from '@almadar/core/kernel-wire';

/** The wasm `GpuHost` (orbital-wasm): the browser's GPU answerer, installed into a kernel `Server` with `installGpu` (`KernelGpuServerHandle`). */
export interface KernelGpuHost {
  closeAll(): void;
}

/**
 * The wasm `Canvas3D` (orbital-wasm): orbital-canvas drawing a `canvas mode:"3d"` render node into a page canvas, on
 * the device the page's `GpuHost` shares. JSON crosses as text; `pointerUp` answers the click it made.
 */
export interface KernelCanvas3D {
  /** `themeJson`: the page's resolved canvas theme, or `null`; orbital-canvas reads its scene axis, ground and tones. */
  setScene(nodeJson: string, themeJson: string): void;
  resize(cssWidth: number, cssHeight: number, pixelRatio: number): void;
  setReducedMotion(reduced: boolean): void;
  render(): void;
  /** Advances the canvas clock to `nowMs` (`performance.now()`) with the page clock `epochMs` (`performance.timeOrigin + now`), eases a following camera and the orbit damping; true when the frame changed. */
  frame(nowMs: number, epochMs: number): boolean;
  /** 0 while the page must call `frame` again with nothing written (an asset on its way); asked after drawing. */
  again(): number | undefined;
  /** False on the WebGL2 fallback, where GPU drawables are refused. */
  webgpu(): boolean;
  pointerDown(id: number, x: number, y: number, button: number, touch: boolean): void;
  pointerMove(id: number, x: number, y: number): boolean;
  pointerLeave(): void;
  /** `{"unit":{"id","x","z"}}`, `{"tile":{"x","z"}}`, `{"select":{"id"}}`, `{"move":{"id","x","y"}}`, `{"shape":{"id","index"}}` (a learning canvas's click payload) or `null`. */
  pointerUp(id: number, x: number, y: number, unitEvents: boolean, tileEvents: boolean): string;
  wheel(deltaY: number): boolean;
  /** The camera as the user moved it, as JSON, or `null` before a scene. */
  camera(): string;
  /** `[x, y, z]` as JSON; true when the camera moved. */
  setCameraPosition(positionJson: string): boolean;
  lookAt(targetJson: string): boolean;
  resetCamera(): boolean;
  free(): void;
}

/**
 * The wasm `SceneCanvas` (orbital-wasm): orbital-canvas mapping and drawing a canvas-style render node (learning
 * instruments, diagrams, a 2D game `canvas`) into a page canvas, with its own layout, clock and input.
 */
export interface KernelSceneCanvas {
  /** The render node as text; a long string the page already handed this canvas is named `{ "$held": n }` (EXEC-DIST-16). */
  setScene(nodeJson: string): void;
  /** `setScene` of a node whose drawables `kernel` kept (`{ "$kept": kept }`): `frameJson` is the node without them. False when the kernel has since painted that scene again or unmounted it: the canvas keeps what it shows. */
  setSceneKept(kernel: KeptKernel, frameJson: string, kept: number): boolean;
  /** The held values the page let go of, a JSON array of ids. */
  releaseHeld(idsJson: string): void;
  resize(cssWidth: number, cssHeight: number, pixelRatio: number): void;
  setMotion(enabled: boolean): void;
  /** Advances the scene clock to `nowMs` (`performance.now()`) with the page clock `epochMs` (`performance.timeOrigin + now`); true when a frame is due. */
  frame(nowMs: number, epochMs: number): boolean;
  /** When the page must call `frame` again with nothing written: 0 the next animation frame, more after that many ms, `undefined` not until a write; asked after drawing. */
  again(): number | undefined;
  /** Resolves when a picture `render` held back may be drawn; `undefined` while none is, or once it was asked for. */
  cardFree(): Promise<unknown> | undefined;
  render(): void;
  /** Material pipelines built so far: each is a shader compile on the GPU. */
  materialsMade(): number;
  setFrameProbe(on: boolean): void;
  frameTimings(): Float64Array;
  /** `touch-down`, `touch-move`, `touch-up` or `touch-cancel`, in CSS pixels. */
  input(kind: string, x: number, y: number, button: number): void;
  /** `input` from one of several pointers (`PointerEvent.pointerId`): a further finger reaches the region holding capture, and a multi-touch gesture's events carry `touches`. */
  inputPointer(kind: string, x: number, y: number, button: number, pointerId: number): void;
  /** `inputPointer` from a pointer of a stated device: `touch` true for a finger, false for any other; pointer-region payloads carry it as `pointerKind`. */
  inputPointerKind(kind: string, x: number, y: number, button: number, pointerId: number, touch: boolean): void;
  /** The modifier keys held now (shift, alt, ctrl, meta); every later pointer event carries them. */
  setModifiers(shift: boolean, alt: boolean, ctrl: boolean, meta: boolean): void;
  /** The wheel at a point in CSS pixels with its pixel deltas, and whether it is a zoom (a trackpad pinch, or Ctrl or Command held); true when the canvas declares `wheelEvent` (the page must not take the wheel). */
  wheel(x: number, y: number, dx: number, dy: number, zoom: boolean): boolean;
  /** Whether the scene took the zoom (a pannable scene); the page scrolls when it did not. */
  zoom(factor: number, x: number, y: number): boolean;
  doubleTap(x: number, y: number): void;
  /** `[{ "event", "payload" }]` queued by input. */
  takeEvents(): string;
  /** A number that moves exactly when `semanticTree` would answer differently; parse the tree again only when it moves. */
  semanticRevision(): number;
  /** Every asset whose fetch failed, as JSON `[{ url, reason }]` sorted by url. */
  failedAssets(): string;
  /** The semantic tree as JSON: `[{ id, role, name, value?, checked?, disabled, focused, caret?, selectionStart?, selectionEnd?, multiline, level?, order, rect }]`, rects in CSS pixels. */
  semanticTree(): string;
  textInput(target: string, text: string, composing: boolean): void;
  keyInput(target: string, key: string, shift: boolean, alt: boolean, ctrl: boolean, meta: boolean): void;
  /** `focus`, `activate`, `increment` or `decrement`; any other string throws. */
  accessAction(target: string, action: string): void;
  webgpu(): boolean;
  /** Where the current frame shows a figure and a camera, by drawable id, springs and glides included, as JSON: `{ figure: number[] | null, camera: number[] | null }`. */
  drawn(figure: string, camera: string): string;
  /** WCAG contrast of each text against what is painted behind it, as JSON: only the texts below AA. */
  contrastAudit(): Promise<string>;
  /** [`contrastAudit`] for every text, each with its measured ratio. */
  contrastAuditAll(): Promise<string>;
  free(): void;
}

/** Makes a `SceneCanvas` on a page canvas (`(canvas) => SceneCanvas.create(canvas)` from `@almadar/kernel/client`). */
export type KernelSceneCanvasFactory = (canvas: HTMLCanvasElement) => Promise<KernelSceneCanvas>;

/** Makes a `Canvas3D` on a page canvas (`(canvas) => Canvas3D.create(canvas)` from `@almadar/kernel/client`). */
export type KernelCanvas3DFactory = (canvas: HTMLCanvasElement) => Promise<KernelCanvas3D>;

/** The `Server` class of `@almadar/kernel` (wasm-bindgen), as the runtime uses it. */
export interface KernelServerHandle {
  /** Drop a held completion payload no request will start. */
  dropHeldPayload(ticket: number): boolean;
  /** Load the lazy `files` this host read together, their resolved programs in the same order, so requests for their traits run here (EXEC-LOAD-2); one loaded already is nothing to do. Answers the files not taken, a `RefusedLazyFile[]` as JSON. */
  loadLazyFiles(files: string[], resolvedSchemaJsons: string[]): string;
  start(orbital: string, requestJson: string): string;
  /** `start` for a caller the request does not describe: a `KernelRequestCaller` as JSON; the kernel refuses what it refuses. */
  startAs(orbital: string, requestJson: string, callerJson: string): string;
  resume(flight: number, repliesJson: string): string;
  /** The oldest request the kernel queued, started now the lane is free: a `NextWire` as JSON, or `null`. */
  next(): string;
  /** `told` runs each time `next` has something to take; it may run inside a host call, so it only wakes the host. */
  onReady(told: () => void): void;
  /** Whether `flight` is a dispatch parked holding the lane. */
  holdsProcess(flight: number): boolean;
  /** A live stream of `client`'s session opened (EXEC-DIST-9); answers the id that closes it. */
  openSessionStream(client: string): number;
  /** The live stream `id` dropped; the kernel frees its session once all have dropped and it is quiet. */
  closeSessionStream(id: number): boolean;
  dispatchStream(): string;
  /** The finished `program/live` frame of one item for `clientId`'s session, the rows it may not read removed; none: the item does not reach it. */
  liveItemForClient(itemJson: string, clientId?: string): string | undefined;
  /** The live items an `EventResponse` makes for the connection `clientId`: `LiveBroadcastItem[]` as JSON. */
  liveItems(responseJson: string, clientId?: string): string;
  /** One live message of a running `call-service`, stamped by the kernel as its calling trait `traitName`: `LiveBroadcastItem` as JSON. */
  liveMessageItem(traitName: string, event: string, payloadJson: string, clientId?: string, ranAsRef?: string): string;
  /** `liveItems` for a deferred completion (`ranJson`: `{ orbital?, traitName, event, payload?, entityId }`). */
  liveItemsCompletion(ranJson: string, responseJson: string, clientId?: string): string;
  /** Open a live stream of `client`, resumed after the frame id `since` names (EXEC-DIST-9); answers the id it is read and closed with. While it is open the client's session lives; its frames stay with the session record across streams. */
  openLiveStream(client: string, since?: string): number;
  /** The next frame of live stream `id` (the `program/live` frame with its `id`) as JSON, or `null`. */
  liveStreamNext(id: number): string;
  closeLiveStream(id: number): boolean;
  /** Publish a `LiveBroadcastItem` to the clients' live windows; answers the ids of the open live streams with a frame to read, as JSON. */
  livePublish(itemJson: string): string;
  /** `livePublish` in frame-version order: answers `{ items, streams }` as JSON, the items released (those freed by this one included) in seal order, each published to the live windows, and the open live streams with a frame to read. */
  liveRelease(itemJson: string): string;
  /** A response with frames `deltaJson` was answered straight to its tab: its session's waiting pushes are released to the live windows in frame-version order; answers `{ items, streams }` as JSON, as `liveRelease` does. */
  liveDirectAnswered(deltaJson: string): string;
  /** A row-set reference resolved through the host-answered store for the identity `clientId`'s session bound (the anonymous viewer with none); a `ResolveProgressWire` as JSON. */
  resolveRows(refJson: string, clientId?: string): string;
  /** Every row of `entity` as the viewer `viewerJson` (a `UserContext`; none: no viewer) reads it, the entity's `@read` applied by the kernel; a `ResolveProgressWire` as JSON, resumed with `resumeResolve`. */
  readEntityRows(entity: string, viewerJson?: string): string;
  resumeResolve(flight: number, repliesJson: string): string;
  /** `onReady` runs once a resolve flight that awaited no host request has the reply it is parked on (the kernel's wake); `false` when no resolve waits as `flight`. */
  resolveReady(flight: number, onReady: () => void): boolean;
  abandon(flight: number): boolean;
  /** `OsGrants::allows` over the grants the registered program declares; `requirementJson` is an `OsRequirement`. */
  osAllows(requirementJson: string, orbital?: string): boolean;
  /** Whether `url`'s origin is one the program declares in `egress`. */
  egressAllows(url: string): boolean;
  /** Place the program's anchored grants and arguments under the host's anchors; answers `[{ path, message }]` for what grants nothing. */
  setOsAnchors(anchorsJson: string): string;
  /** Feed a deferred raw `os` outcome (`Settled`) into the TLS operation parked under `key`: `null`, `{ ask }` or `{ done }`. */
  tlsComplete(key: string, outcomeJson: string): string;
  /** An `os/` call's arguments with its anchored parts resolved; a `Settled<args, OsError>` as JSON. */
  osResolveArgs(op: string, argsJson: string): string;
  inFlight(): number;
  getState(traitName: string, entityId?: string): string;
  /** The kernel's mounts for a host start on `side` (`client|server|process|start`): `MountSeed[]` as JSON. */
  /** `[{ orbital, request }]` JSON: the requests a host start on `side` runs, one mount batch per owning orbital. */
  bootRequests(side: string): string;
  /** `{ orbital, request }` JSON, or `null`: the request a deferred keyed ask's outcome (a `CompletionWire` as JSON) starts, for the tab that asked. */
  completionRequest(completionJson: string): string;
  /** A keyed ask (its `CallSiteWire` as JSON, and its key) whose outcome takes no declared route ends: the kernel drops its record and the row it held (EXEC-QUEUE-10). */
  endKeyedAsk(siteJson: string, key: string): void;
  /** The kernel's mounts for a client opening `routePath`: `MountSeed[]` as JSON. */
  routeMounts(routePath: string): string;
  /** The mount requests a client opening `routePath` sends, `[{ orbital, request }]` as JSON. */
  routeRequests(routePath: string): string;
  /** Whether a browser runs `traitName`: no browser runs a store driver's trait (EXEC-STORE-4) or a boot-only one (EXEC-DIST-9). */
  browserRuns(traitName: string): boolean;
  /** The payload a deferred completion's push carries to the browser (EXEC-QUEUE-10): JSON. */
  browserCompletionPayload(traitName: string, payloadJson: string): string;
  /** One question about the registered program (a `ContractQuery`: the declared inputs, inbound hooks, entity owner, scoped rows): its answer as JSON. */
  contractQuery(queryJson: string): string;
  mount(traitsJson: string): void;
  remount(traitsJson: string): void;
  /** Whether the kernel holds the circuit state: a client's copy of it is then taken only on a delegated leg, and any other request carrying one is refused. */
  setStateful(stateful: boolean): void;
  /** `client` mounted the traits (`string[]` JSON) of `orbital`: their mount-scoped ticks fire while any client holds them. */
  mountClient(client: string, orbital: string, traitsJson: string): void;
  unmountClient(client: string, orbital: string, traitsJson: string): void;
  /** `client` is gone: everything it mounted is released. */
  releaseClient(client: string): void;
  /** The `[{trait, tick}]` JSON of the `[background]` ticks that name their states and wait on the one their trait is in. */
  pendingBackgroundTicks(): string;
  /** Whether the program declares any tick. */
  declaresTicks(): boolean;
  /** One wake of the kernel's clock at monotonic `nowMs`, as `Wake` JSON: the ticks due by orbital, the relayed items, the deferred calls a reply or a timeout released, and the next wake. */
  wake(nowMs: number): string;
  /** One drive of the kernel's clock at monotonic `nowMs`, as `DriveDue` JSON: the `runTick` requests due by orbital, the relayed items, the released completions and the next wake. */
  driveDue(nowMs: number): string;
  /** An inbound delivery the host evaluated: `{ route, emitted, error? }` in; `answered` hears its answer as JSON, or why there is none. */
  inboundHold(holdJson: string, nowMs: number, answered: (answer: string | undefined, failure: string | undefined) => void): void;
  /** What a wake evaluated, added to the open inbound deliveries: `{ emitted, failure? }` in. */
  inboundSettle(settleJson: string, nowMs: number): void;
  /** How long after monotonic `nowMs` the host wakes the clock next; absent while nothing is ever due. */
  nextWakeInMs(nowMs: number): number | null | undefined;
  tickPause(): void;
  tickResume(): void;
  tickPaused(): boolean;
  setCapabilities(entityType: string, queryJson: string, writeJson: string): void;
  /** The program (as JSON) whose declared credentials this server's credential effects manage beside its own. */
  setManagedProgram(programJson: string): void;
  lastError(): string;
  /** A server holding this one's registered program and none of its session (a stateless request's kernel). */
  fork(): KernelServerHandle;
  forkProgram(programJson: string): KernelServerHandle;
  free(): void;
}

/** The wasm module's `Server`, which holds `gpu/` asks for an installed answerer; the native add-on's has no GPU. */
export interface KernelGpuServerHandle extends KernelServerHandle {
  /** Install the GPU answerer: the server then holds every `gpu/` ask, and the host answers it by ticket. */
  installGpu(gpu: KernelGpuHost): void;
  /** Answer the held `gpu` ask `ticket`: the `IoAnswerWire` JSON to reply with. A deferred completion reaches `completed` as the `{ orbital, request }` JSON it starts, or `null`. */
  answerGpu(ticket: number, completed: (completionJson: string) => void): Promise<string>;
  /** A fork keeps the answerer installed. */
  fork(): KernelGpuServerHandle;
  forkProgram(programJson: string): KernelGpuServerHandle;
}

/** The native add-on's `OsHost` (`orbital-core`'s `os_host`): `os/` asks answered in Rust under the grants of the `server` handle given. */
/** What the native `os` port needs of a server handle: it is the add-on's own `Server` that `OsHost` reads the grants from. */
export type NativeOsServer = Pick<KernelServerHandle, 'setOsAnchors'>;

export interface NativeOsHost {
  /** One ask, answered off the event loop: a promise of a `Settled<value, OsError>` as JSON. */
  answer(server: NativeOsServer, op: string, argsJson: string, orbital?: string): Promise<string>;
  /** A keyed ask from `siteJson` (a `CallSiteWire`): `{"deferred":true}` when it completes through the callback, else the in-place `Settled`. */
  answerKeyed(server: NativeOsServer, op: string, argsJson: string, key: string, siteJson: string, orbital?: string): string;
  /** Drop the pending completion of `key`, or stop its stream; `false` when none is open. */
  cancel(key: string): boolean;
  close(): void;
}

/** The `OsHost` constructor: `anchorsJson` places `~/` and `./`; `onCompletion(key, kind, json)` reports a deferred call finished (`complete`), a stream event (`message`) or a stream's end (`ended`). */
export interface NativeOsHostClass {
  new (anchorsJson: string, onCompletion: (key: string, kind: string, json: string) => void): NativeOsHost;
}

/** The host's statement, made when it creates a kernel, of whether another kernel runs the other half of the program (EXEC-TICK-3). */
export type ProgramHalves = 'whole' | 'split';

/** What a server-role kernel is created with: `store` is the server half that runs in the browser over its stored rows (EXEC-TICK-3). A client kernel is never one. */
export type ServerHalves = ProgramHalves | 'store';

/** The `Server` constructor of a kernel module. */
export interface KernelServerClass {
  /** `lazyDir`: the folder the program's `uses lazy` files sit beside; the kernel loads each on the first dispatch that reaches it (EXEC-LOAD-2). */
  new (resolvedSchemaJson: string, halves: ServerHalves, lazyDir?: string): KernelServerHandle;
}

/** The wasm module's `Server` constructor. */
export interface KernelGpuServerClass {
  new (resolvedSchemaJson: string, halves: ServerHalves, lazyDir?: string): KernelGpuServerHandle;
}

/** An initialised `@almadar/kernel` module: what `OrbitalServerRuntime({ engine: 'kernel' })` is handed. */
export interface KernelModule extends KernelEvaluatorExports {
  Server: KernelServerClass;
  /** The native add-on's `os/` answerer; absent from the wasm module, whose host answers every `os` ask `unsupported`. */
  OsHost?: NativeOsHostClass;
  /** Whether the absolute `glob` matches `path`, as the one-grant matcher `os/glob` filters with. */
  osGlobMatches(glob: string, path: string): boolean;
  /** `is_public_address`: the rule an outbound host name must pass. */
  isPublicAddress(ip: string): boolean;
  /** One `ContractQuery` (as JSON) answered for a host with no registered program: the kernel's own answer on an empty kernel, as JSON. */
  contractQueryWithoutProgram(queryJson: string): string;
  /** The `os/` operations whose keyed call may defer its completion (`OsOp::defers_completion`), as a JSON array of names. */
  osDeferringOps(): string;
  /** The `os/` operations whose keyed call is a stream (`OsOp::is_stream`), as a JSON array of names. */
  osStreamOps(): string;
  /** The credentials an `os/send`'s segments name: `{ ok: [{ name, owner? }] }` or `{ error }` as JSON. */
  credentialReads(op: string, argsJson: string, principal?: string): string;
  /** The args with the segments filled from `heldJson` (`[{ name, owner?, value? }]`): `{ ok }` or `{ error }` as JSON. */
  resolveCredentialSegments(op: string, argsJson: string, principal: string | undefined, heldJson: string): string;
  /** Whether the Chrome match pattern matches the URL: the one rule a browser-tab host filters tabs with. */
  tabUrlMatches(pattern: string, url: string): boolean;
  /** The typed event request a `program/dispatch` call names (`EventRequest::from_dispatch`); a record that is no event request throws the reason. */
  parseEventRequest(payloadJson: string, optionsJson: string): EventRequest;
  /** Installs the language data (`@almadar/core/language-data` `LanguageBundle` as JSON) for a host with no `node_modules`; the first install wins. */
  installLanguage(bundleJson: string): void;
}
