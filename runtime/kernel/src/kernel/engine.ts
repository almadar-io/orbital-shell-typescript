/**
 * The kernel-backed implementation of `evaluateOrbitalEvent` / `OrbitalServerRuntime`: the Rust kernel
 * (`@almadar/kernel`, WebAssembly) decides every execution step; this host answers the I/O it asks for
 * and nothing else. The continuation of a stopped dispatch never leaves the wasm instance.
 */
import { ExternalInputSchema, InboundAnswerSchema, InboundFoundSchema, InboundBegunSchema, InboundOnlySchema, NameListSchema, OptionalNameSchema, PayloadIssueSchema, PayloadJsonSchemaSchema, installKernelEvaluator, isEntityReferenceAny, isJsonObject, MountSeedSchema, EntityRowSchema, type ExternalInput, type ExternalInputRequest, type InboundAnswer, type InboundDelivery, type InboundRoute, type JsonSchema, type PayloadField, type PayloadIssue, type MountSeed, type EntityRow, type EventPayload, type EventStreamItem, type EventRequest, type EventResponse, type OrbitalSchema, type RowQueryPage, type RowSetRef, type UserContext, type LiveBroadcastItem, type JsonValue, type JsonObject } from '@almadar/core';
import { decodeEventRequest, decodeEventResponse, decodeProgramSurface, decodeRefusedLazyFile, type FrameDelta, type ProgramSurface, type RefusedLazyFile } from '@almadar/core/kernel-wire';

import { decodeAnswer, decodeWake, decodeDriveDue, decodeNext, decodeProgress, decodeResolveProgress, decodeResponse, decodePendingBackgroundTicks, decodeOrbitalRequest, type KernelWake, type KernelDrive, type PendingBackgroundTick } from './decode.js';
import { answerRequest, declareCapabilities, kernelCredentialSegments, type DeferredCallOutcome, type KernelAnswerScope, type KernelHostPorts } from './host.js';
import type { IoAnswerWire, IoReplyWire, IoRequestWire, KernelGpuServerHandle, KernelModule, KernelServerHandle, NextWire, PendingRequestWire, ServerHalves, ResolveProgressWire, ServerProgressWire } from './wire.js';
import { createLogger } from '@almadar/logger';
import { readDefsJson } from './blobs.js';

/** A lazy file as the host read it: its name and its resolved program's text. */
export interface LazyFile {
  file: string;
  programText: string;
}

/** A server the engine runs on; `gpu` is the same server when it holds `gpu/` asks for an installed answerer. */
export interface OpenedServer {
  handle: KernelServerHandle;
  gpu: KernelGpuServerHandle | undefined;
}

function gpuServer(gpu: KernelGpuServerHandle): OpenedServer {
  return { handle: gpu, gpu };
}

/** The native add-on's server: it can record the order its processes start their messages. */
interface ScheduleServerHandle extends KernelServerHandle {
  recordSchedule(): void;
  recordedSchedule(): string;
}

function recordsSchedule(handle: KernelServerHandle): handle is ScheduleServerHandle {
  return 'recordSchedule' in handle && 'recordedSchedule' in handle;
}

/** A dispatch the host ran on its own, as the kernel's live item carries it. */
export interface KernelLiveDispatch {
  orbitalName: string;
  request: EventRequest;
  response: EventResponse;
}

/** One live item as the kernel makes it: who it goes to, and the dispatch it carries when the host ran one. */
export interface KernelLiveItem {
  event: string;
  payload?: EventPayload;
  source: LiveBroadcastItem['source'];
  originClientId?: string;
  target?: 'peers' | 'origin';
  dispatch?: KernelLiveDispatch;
}

/** What the kernel released to the live windows: the items in seal order and the ids of the open live streams with a frame to read. */
export interface KernelReleased {
  items: LiveBroadcastItem[];
  streams: number[];
}

/** The completion a host ran for a deferred call: which trait stepped, on what, for the tab that asked. */
export interface KernelHostRan {
  orbital?: string;
  traitName: string;
  event: string;
  payload?: EventPayload;
  /** The runtime singleton when the completing trait has none. */
  entityId?: string;
}

/** Where a dispatch stands once the kernel runs it, with the stream of a finished one read the moment it finished. */
/** What the kernel's dispatch stream carries: event, effect and error items; the response comes in the dispatch's own answer. */
type KernelStreamItem = Extract<EventStreamItem, { type: 'event' | 'effect' | 'error' }>;

type Running = { progress: Exclude<ServerProgressWire, { status: 'queued' }>; stream: string | undefined };

/** Work the kernel queued behind the lane: settled when the kernel runs it (`next`). */
interface Turn {
  readonly what: string;
  readonly streams: boolean;
  readonly ran: (running: Running) => void;
  readonly failed: (error: Error) => void;
}

/** What a kernel asked only for the stores of pages not loaded yet holds: a program has at least one orbital. */
const NO_ENTITY_ORBITAL = { name: 'Asked', entity: { name: 'Asked', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] }, traits: [], pages: [] };

function declaredEntityTypes(schema: OrbitalSchema): string[] {
  return schema.orbitals.flatMap((orbital) =>
    [orbital.entity, ...(orbital.auxiliaryEntities ?? [])].flatMap((entity) => isEntityReferenceAny(entity) ? [] : [entity.name]));
}

type ContractAsk = <T>(schema: { parse(input: ReturnType<typeof JSON.parse>): T }, query: object) => T;

/** The kernel's verdict on an outside input: the request to send its trait, or the kernel's refusal. */
export type InputAdmission = { admitted: EventRequest } | { refused: EventResponse };

const EVENT_RESPONSE = {
  parse(input: ReturnType<typeof JSON.parse>): EventResponse {
    return decodeEventResponse(input);
  },
};

const INPUT_ADMISSION = {
  parse(input: ReturnType<typeof JSON.parse>): InputAdmission {
    if (isJsonObject(input) && input['admitted'] !== undefined) return { admitted: decodeEventRequest(input['admitted']) };
    if (isJsonObject(input) && input['refused'] !== undefined) return { refused: decodeEventResponse(input['refused']) };
    throw new Error(`kernel wire: admitInput answered neither admitted nor refused: ${JSON.stringify(input)}`);
  },
};

/** The `admitInput` question for an outside input: what the caller sent of it, never a user it named (EXEC-IDENTITY-1). */
export function inputAdmissionQuery(orbital: string, request: ExternalInputRequest): object {
  return {
    kind: 'admitInput', orbital, trait: request.targetTrait, event: request.event,
    ...(request.payload !== undefined ? { payload: request.payload } : {}),
    ...(request.entityId !== undefined ? { entityId: request.entityId } : {}),
    ...(request.askedUnder !== undefined ? { askedUnder: request.askedUnder } : {}),
    ...(request.clientId !== undefined ? { clientId: request.clientId } : {}),
  };
}

function contractAnswers(ask: ContractAsk) {
  return {
    admitInput(orbital: string, request: ExternalInputRequest): InputAdmission {
      return ask(INPUT_ADMISSION, inputAdmissionQuery(orbital, request));
    },
    dispatchRefusal(orbital: string, request: EventRequest, caller: KernelRequestCaller): EventResponse {
      return ask(EVENT_RESPONSE, { kind: 'dispatchRefusal', orbital, request, input: caller.input, wire: caller.wire, ...(caller.client !== undefined ? { client: caller.client } : {}) });
    },
    findInbound(name: string): { route: InboundRoute } | { answer: InboundAnswer } {
      return ask(InboundFoundSchema, { kind: 'findInbound', name });
    },
    inboundBegin(route: InboundRoute, delivery: InboundDelivery, credential: string | null | undefined): { answer: InboundAnswer } | { payload: EventPayload } {
      const headers = Object.fromEntries(Object.entries(delivery.headers).flatMap(([name, value]) => (value === undefined ? [] : [[name, value]])));
      return ask(InboundBegunSchema, { kind: 'inboundBegin', route, headers, rawBody: delivery.rawBody, ...(typeof credential === 'string' ? { credential } : {}) });
    },
    dispatchFailed(message: string): InboundAnswer {
      return ask(InboundAnswerSchema, { kind: 'dispatchFailed', message });
    },
  };
}

/** The declared-contract answers of a host holding no program: the kernel's own answers on an empty kernel. */
export type ProgramlessContract = ReturnType<typeof contractAnswers>;

/** One request a host start sends: a mount batch of `orbital`'s boot traits, as the kernel built it. */
export interface BootRequest {
  orbital: string;
  request: EventRequest;
}

function decodeBootRequests(text: string): BootRequest[] {
  const value: JsonValue = JSON.parse(text);
  if (!Array.isArray(value)) throw new Error(`bootRequests: not an array: ${text}`);
  return value.map((item) => decodeOrbitalRequest(item, 'bootRequests'));
}

/** The kernel's `completionRequest` answer: the request a deferred outcome starts, or `null`. */
export function decodeCompletionRequest(text: string): DeferredCallOutcome | null {
  const value: JsonValue = JSON.parse(text);
  return value === null ? null : decodeOrbitalRequest(value, 'completionRequest');
}

const log = createLogger('almadar:runtime:kernel-engine');

/** Engines with a dispatch waiting on a queued ticket: a kernel's wake holds its engine weakly. */
const awaitingTickets = new Set<object>();

export class KernelEngine {
  private handle: KernelServerHandle;
  private gpu: KernelGpuServerHandle | undefined;
  private readonly turns = new Map<number, Turn>();
  /** Which handle a wake was registered on: a wake of a freed one is dropped. */
  private generation = 0;
  private stateful = false;
  private disposed = false;
  /** Rejects each wait on a host answer for the current handle. */
  private readonly unsettled = new Set<() => void>();

  constructor(
    private readonly kernel: KernelModule,
    private readonly schemaJson: string,
    private readonly ports: KernelHostPorts,
    private readonly halves: ServerHalves,
    private readonly entityTypes: readonly string[] = [],
    opened?: OpenedServer,
    private readonly preserveProgramContext = false,
    private readonly lazyDir?: string,
  ) {
    installKernelEvaluator(kernel);
    this.ports = {
      ...ports,
      credentials: kernelCredentialSegments(kernel),
      completionRequest: (completion) => {
        const made = decodeCompletionRequest(this.handle.completionRequest(JSON.stringify(completion)));
        if (made === null) ports.clockMoved();
        return made;
      },
      endKeyedAsk: (site, key) => { this.handle.endKeyedAsk(JSON.stringify(site), key); },
      ...(ports.gpu !== undefined ? {
        heldGpu: {
          answer: async (ticket, completed) => decodeAnswer(await this.gpuHandle().answerGpu(ticket, (json) => completed(decodeCompletionRequest(json)))),
          drop: (heldPayload) => { this.handle.dropHeldPayload(heldPayload); },
        },
      } : {}),
    };
    ({ handle: this.handle, gpu: this.gpu } = opened ?? this.openServer());
    this.declare();
  }

  /**
   * A kernel on the same program, registered once, holding none of this one's session: every trait at its initial
   * state, no rows the kernel held, its mounted ticks kept. A stateless host serves each request a
   * fork (EXEC-DIST-5), `ports` answering it.
   */
  fork(ports: KernelHostPorts = this.ports): KernelEngine {
    return new KernelEngine(this.kernel, this.schemaJson, ports, this.halves, this.entityTypes, this.forked(), this.preserveProgramContext, this.lazyDir);
  }

  forkProgram(program: OrbitalSchema, ports: KernelHostPorts = this.ports): KernelEngine {
    const schemaJson = JSON.stringify(program);
    const entityTypes = [...new Set([
      ...this.entityTypes,
      ...declaredEntityTypes(program),
    ])];
    const opened = this.gpu !== undefined ? gpuServer(this.gpu.forkProgram(schemaJson)) : { handle: this.handle.forkProgram(schemaJson), gpu: undefined };
    return new KernelEngine(this.kernel, schemaJson, ports, this.halves, entityTypes, opened, true);
  }

  /** A server over the host's ports. */
  /** A server over the host's ports; the host's GPU answerer is installed in it, so it holds every `gpu/` ask. */
  private openServer(): OpenedServer {
    const gpu = this.ports.gpu;
    if (gpu === undefined) return { handle: new this.kernel.Server(this.schemaJson, this.halves, this.lazyDir), gpu: undefined };
    const server = new gpu.Server(this.schemaJson, this.halves, this.lazyDir);
    server.installGpu(gpu.host);
    return gpuServer(server);
  }

  /** This server's fork, the GPU answerer kept installed. */
  private forked(): OpenedServer {
    return this.gpu !== undefined ? gpuServer(this.gpu.fork()) : { handle: this.handle.fork(), gpu: undefined };
  }

  private gpuHandle(): KernelGpuServerHandle {
    if (this.gpu === undefined) throw new Error('the kernel server holds no gpu/ asks: no GPU answerer is installed');
    return this.gpu;
  }

  private readonly lazyFiles = new Map<string, string>();

  /** Load the lazy files the host read, together, so requests for their traits run here (EXEC-LOAD-2); answers the files the kernel did not take. */
  loadLazyFiles(files: readonly LazyFile[]): RefusedLazyFile[] {
    const fresh = files.filter(({ file }) => !this.lazyFiles.has(file));
    const refused = this.takeLazyFiles(fresh);
    for (const { file, programText } of fresh) if (!refused.some((left) => left.file === file)) this.lazyFiles.set(file, programText);
    return refused;
  }

  private takeLazyFiles(files: readonly LazyFile[]): RefusedLazyFile[] {
    if (files.length === 0) return [];
    const handle = this.handle;
    const answer: JsonValue = JSON.parse(handle.loadLazyFiles(files.map(({ file }) => file), files.map(({ programText }) => programText)));
    if (!Array.isArray(answer)) throw new Error(`kernel wire: loadLazyFiles answered no list: ${JSON.stringify(answer)}`);
    const refused = answer.map((left) => decodeRefusedLazyFile(left));
    for (const { file, programText } of files) {
      if (refused.some((left) => left.file === file)) continue;
      declareCapabilities(this.ports.persistence, (entityType, queryJson, writeJson) => handle.setCapabilities(entityType, queryJson, writeJson), declaredEntityTypes(readDefsJson<OrbitalSchema>(programText)));
    }
    return refused;
  }

  private declare(): void {
    const handle = this.handle;
    declareCapabilities(this.ports.persistence, (entityType, queryJson, writeJson) => handle.setCapabilities(entityType, queryJson, writeJson), this.entityTypes);
    handle.onReady(KernelEngine.wakeOf(new WeakRef(this), ++this.generation));
  }

  /** Static, so the kernel's hold on the callback never holds the engine. Deferred: the wake may run inside the host call whose ticket is not yet recorded. */
  private static wakeOf(engine: WeakRef<KernelEngine>, generation: number): () => void {
    return () => queueMicrotask(() => {
      const woken = engine.deref();
      if (woken === undefined || woken.generation !== generation) return;
      woken.takeReady();
      woken.ports.clockMoved();
    });
  }

  /** The contract answers for a host with no program registered yet: the kernel's, asked with no program. */
  static withoutProgram(kernel: KernelModule): ProgramlessContract {
    return contractAnswers((schema, query) => schema.parse(JSON.parse(kernel.contractQueryWithoutProgram(JSON.stringify(query)))));
  }

  /** Every browser-stored entity of `schema` and the store its rows live in, as the kernel names them: the object stores a browser host opens. */
  static browserStores(kernel: KernelModule, schema: OrbitalSchema): Record<string, string> {
    // The store map reads entity declarations and lazy entries only: the kernel asked holds those, never the whole program again.
    const declared = schema.orbitals.map(({ name, entity, auxiliaryEntities }) => ({ name, entity, auxiliaryEntities, traits: [], pages: [] }));
    const lazyPages = (schema.lazyPages ?? []).map(({ path, name, orbital, orbRef, browserStores }) => ({ path, name, orbital, orbRef, browserStores }));
    const handle = new kernel.Server(JSON.stringify({ name: schema.name, typeContractVersion: schema.typeContractVersion, orbitals: declared.length > 0 ? declared : [NO_ENTITY_ORBITAL], ...(lazyPages.length > 0 ? { lazyPages } : {}) }), 'whole');
    try {
      const answer: JsonValue = JSON.parse(handle.contractQuery(JSON.stringify({ kind: 'browserStores' })));
      if (!isJsonObject(answer)) throw new Error(`kernel wire: browserStores answered ${JSON.stringify(answer)}`);
      const stores: Record<string, string> = {};
      for (const [entity, store] of Object.entries(answer)) {
        if (typeof store !== 'string') throw new Error(`kernel wire: browserStores answered ${JSON.stringify(store)} for ${entity}`);
        stores[entity] = store;
      }
      return stores;
    } finally {
      handle.free();
    }
  }

  static open(kernel: KernelModule, schema: OrbitalSchema, ports: KernelHostPorts, halves: ServerHalves, lazyDir?: string): KernelEngine {
    return new KernelEngine(kernel, JSON.stringify(schema), ports, halves, declaredEntityTypes(schema), undefined, false, lazyDir);
  }

  /** Opens on program document text as written: the kernel reads the text itself, the typed schema comes from the same text. */
  static openDocument(kernel: KernelModule, programText: string, ports: KernelHostPorts, halves: ServerHalves, lazyDir?: string): KernelEngine {
    const schema = readDefsJson<OrbitalSchema>(programText);
    return new KernelEngine(kernel, programText, ports, halves, declaredEntityTypes(schema), undefined, false, lazyDir);
  }

  /** A fresh kernel on the same program: every trait back at its initial state. */
  reset(): void {
    const contextual = this.preserveProgramContext ? this.forked() : undefined;
    this.generation++;
    this.settleWaiting();
    this.handle.free();
    ({ handle: this.handle, gpu: this.gpu } = contextual ?? this.openServer());
    this.declare();
    for (const { file, reason } of this.takeLazyFiles([...this.lazyFiles].map(([file, programText]) => ({ file, programText })))) {
      this.lazyFiles.delete(file);
      log.error('a lazy file taken before the reset was refused after it', { file, reason });
    }
    if (this.stateful) this.handle.setStateful(true);
    if (this.managedProgram !== undefined) this.handle.setManagedProgram(this.managedProgram);
  }

  private managedProgram: string | undefined;

  /** The program whose declared credentials this kernel's credential effects manage beside its own (a console's app). */
  setManagedProgram(program: OrbitalSchema): void {
    this.managedProgram = JSON.stringify(program);
    this.handle.setManagedProgram(this.managedProgram);
  }

  /** `client` mounted `traits` of `orbital`: their mount-scoped ticks fire while any client holds them. A request derives this itself; this is for a mount made outside a request. */
  mountClient(client: string, orbital: string, traits: readonly string[]): void {
    this.handle.mountClient(client, orbital, JSON.stringify(traits));
  }

  unmountClient(client: string, orbital: string, traits: readonly string[]): void {
    this.handle.unmountClient(client, orbital, JSON.stringify(traits));
  }

  /** `client` is gone: everything it mounted is released. */
  releaseClient(client: string): void {
    this.handle.releaseClient(client);
  }

  /** This host holds the circuit state: the kernel takes a client's copy of it only on a delegated leg and refuses any other request carrying one. */
  setStateful(): void {
    this.stateful = true;
    this.handle.setStateful(true);
  }

  /** The `[background]` ticks that name their states and wait on the one their trait is in (EXEC-INBOUND awaited answer). */
  pendingBackgroundTicks(): PendingBackgroundTick[] {
    return decodePendingBackgroundTicks(this.handle.pendingBackgroundTicks());
  }

  /** Whether the program declares any tick; a host's timer follows `nextWakeInMs`, not this. */
  declaresTicks(): boolean {
    return this.handle.declaresTicks();
  }

  /** One wake of the kernel's clock at monotonic `nowMs`: the ticks due, keyed by the orbital each `runTick` request is addressed to (`[background]` ticks, and those of a mounted trait), the relayed items, and when to wake next. The released completions it names are run here, through the deferred-outcome sink. */
  wake(nowMs: number): KernelWake {
    const woke = decodeWake(this.handle.wake(nowMs));
    for (const made of woke.completions) {
      const sink = this.ports.deferCallOutcome(true);
      if (sink === undefined) throw new Error(`wake: no sink runs the released completion of ${made.orbital} ${made.request.event}`);
      sink(made);
    }
    return woke;
  }

  /** One drive of the kernel's clock at monotonic `nowMs`: the `runTick` requests the kernel built for what is due, by orbital, the relayed items, and when to wake next. The host evaluates the requests and decides nothing about what is due; the released completions it names are run here, through the deferred-outcome sink. */
  driveDue(nowMs: number): KernelDrive {
    const drive = decodeDriveDue(this.handle.driveDue(nowMs));
    for (const made of drive.completions) {
      const sink = this.ports.deferCallOutcome(true);
      if (sink === undefined) throw new Error(`driveDue: no sink runs the released completion of ${made.orbital} ${made.request.event}`);
      sink(made);
    }
    return drive;
  }

  /** An inbound delivery whose handler event the host evaluated: its answer, once the kernel has it (now, or after a later wake). */
  inboundHold(route: InboundRoute, emitted: readonly { event: string; payload?: EventPayload }[], error: string | undefined, nowMs: number): Promise<InboundAnswer> {
    return new Promise<InboundAnswer>((resolve, reject) => {
      this.handle.inboundHold(JSON.stringify({ route, emitted, ...(error !== undefined ? { error } : {}) }), nowMs, (answer, failure) => {
        // A throw here would reach no caller: the callback is the kernel's.
        try {
          if (answer === undefined) reject(new Error(failure));
          else resolve(InboundAnswerSchema.parse(JSON.parse(answer)));
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  /** The events a wake evaluated, added to every open inbound delivery; the kernel answers those now due. `failure` is why one of the wake's requests failed. */
  inboundSettle(emitted: readonly { event: string; payload?: EventPayload }[], nowMs: number, failure?: string): void {
    this.handle.inboundSettle(JSON.stringify({ emitted, ...(failure !== undefined ? { failure } : {}) }), nowMs);
  }

  /** How long after monotonic `nowMs` the host wakes the clock next; `undefined` while nothing is ever due. */
  nextWakeInMs(nowMs: number): number | undefined {
    return this.handle.nextWakeInMs(nowMs) ?? undefined;
  }

  /** Start recording the order the kernel's processes start their messages (EXEC-CONC-2): a one-slot picking schedule that runs free. Only the native add-on records; the wasm module refuses. */
  recordSchedule(): void {
    this.scheduleHandle().recordSchedule();
  }

  /** The messages the processes started since `recordSchedule`, in the order the kernel started them, as `RecordedEntry` (the host twins' `recordedEntry`). */
  recordedSchedule(): JsonObject[] {
    const entries: JsonValue = JSON.parse(this.scheduleHandle().recordedSchedule());
    if (!Array.isArray(entries) || !entries.every(isJsonObject)) throw new Error(`recordedSchedule: the kernel answered a non-list of entries: ${JSON.stringify(entries)}`);
    return entries;
  }

  private scheduleHandle(): ScheduleServerHandle {
    if (!recordsSchedule(this.handle)) throw new Error('this kernel records no schedule: load the native add-on (ALMADAR_KERNEL_NODE)');
    return this.handle;
  }

  /** The live items a request's response makes for the connection `clientId`: its persisted rows and the program-wide emits a browser listens to (EXEC-DIST-9). */
  liveItems(response: EventResponse, clientId?: string): KernelLiveItem[] {
    return JSON.parse(this.handle.liveItems(JSON.stringify(response), clientId));
  }

  /** One live message of a running `call-service` (its site's `onMessage`), stamped by the kernel as its calling trait, for the asking tab only. */
  liveMessageItem(traitName: string, event: string, payload: EventPayload, clientId?: string, ranAsRef?: string): KernelLiveItem {
    return JSON.parse(this.handle.liveMessageItem(traitName, event, JSON.stringify(payload), clientId, ranAsRef));
  }

  /** `liveItems` for a deferred completion: the asking tab also hears the program-wide emits and gets the completion as a dispatch (EXEC-QUEUE-10). */
  liveItemsOfCompletion(ran: KernelHostRan, response: EventResponse, clientId?: string): KernelLiveItem[] {
    return JSON.parse(this.handle.liveItemsCompletion(JSON.stringify(ran), JSON.stringify(response), clientId));
  }

  /** Open a live stream of `client` resumed after the frame id `since` names (EXEC-DIST-9); answers its id. */
  openLiveStream(client: string, since: string | undefined): number {
    return this.handle.openLiveStream(client, since);
  }

  /** The next frame live stream `id` sends (with its `id`), if any. */
  liveStreamNext(id: number): JsonObject | undefined {
    const frame: JsonValue = JSON.parse(this.handle.liveStreamNext(id));
    if (frame === null) return undefined;
    if (!isJsonObject(frame)) throw new Error(`kernel wire: liveStreamNext answered ${JSON.stringify(frame)}`);
    return frame;
  }

  closeLiveStream(id: number): boolean {
    return this.handle.closeLiveStream(id);
  }

  /** Publish `item` to the clients' live windows; answers the open live streams with a frame to read. */
  livePublish(item: KernelLiveItem): number[] {
    return JSON.parse(this.handle.livePublish(JSON.stringify(item)));
  }

  /** `livePublish` in frame-version order: the items released, in seal order, and the open live streams with a frame to read. */
  liveRelease(item: KernelLiveItem): KernelReleased {
    return JSON.parse(this.handle.liveRelease(JSON.stringify(item)));
  }

  /** A response carrying `frames` was answered straight to its tab: the items of its session freed behind those versions, in seal order, and the streams to read. */
  liveDirectAnswered(frames: FrameDelta): KernelReleased {
    return JSON.parse(this.handle.liveDirectAnswered(JSON.stringify(frames)));
  }

  /** Stop the kernel's tick clock; its phase is kept. */
  tickPause(): void {
    this.handle.tickPause();
  }

  /** Restart the kernel's tick clock; the paused span is never counted. */
  tickResume(): void {
    this.handle.tickResume();
  }

  tickPaused(): boolean {
    return this.handle.tickPaused();
  }

  /** What this host sends when it starts: the kernel's boot mounts for the side it serves, one request per owning orbital (EXEC-ENDPOINT-3). */
  bootRequests(side: 'server' | 'process'): BootRequest[] {
    return decodeBootRequests(this.handle.bootRequests(side));
  }

  /** Whether a browser runs `traitName`; a host pushes no dispatch of a trait it does not (EXEC-STORE-4, EXEC-DIST-9). */
  browserRuns(traitName: string): boolean {
    return this.handle.browserRuns(traitName);
  }

  /** The payload a deferred completion's push carries to the browser (EXEC-QUEUE-10): none when the completing trait runs on the server. */
  browserCompletionPayload(traitName: string, payload: EventPayload | undefined): EventPayload | undefined {
    const shaped: EventPayload | null = JSON.parse(this.handle.browserCompletionPayload(traitName, JSON.stringify(payload ?? null)));
    return shaped === null ? undefined : shaped;
  }

  /** What mounts when a client opens `routePath` (EXEC-ENDPOINT-3). */
  routeRequests(routePath: string): BootRequest[] {
    return decodeBootRequests(this.handle.routeRequests(routePath));
  }

  routeMounts(routePath: string): MountSeed[] {
    return MountSeedSchema.array().parse(JSON.parse(this.handle.routeMounts(routePath)));
  }

  dispose(): void {
    this.generation++;
    this.disposed = true;
    this.settleWaiting();
    this.handle.free();
  }

  private dropped(what: string): Error {
    return new Error(`KernelEngine ${this.disposed ? 'disposed' : 'reset'}: ${what} was still waiting`);
  }

  /** The handle is going away: nothing waiting on it will be answered by the kernel. */
  private settleWaiting(): void {
    const turns = [...this.turns.values()];
    this.turns.clear();
    awaitingTickets.delete(this);
    for (const turn of turns) turn.failed(this.dropped(turn.what));
    for (const drop of this.unsettled) drop();
    this.unsettled.clear();
  }

  private untilDropped<T>(what: string, work: Promise<T>): Promise<T> {
    return new Promise<T>((done, failed) => {
      const drop = () => failed(this.dropped(what));
      this.unsettled.add(drop);
      work.then(
        (value) => { this.unsettled.delete(drop); done(value); },
        (error: Error) => { this.unsettled.delete(drop); failed(error); },
      );
    });
  }

  private readonly answers = contractAnswers((schema, query) => this.contract(schema, query));

  private contract<T>(schema: { parse(input: ReturnType<typeof JSON.parse>): T }, query: object): T {
    return schema.parse(JSON.parse(this.handle.contractQuery(JSON.stringify(query))));
  }

  /** Every external input the program declares: what an outside client may send which trait. */
  externalInputs(): ExternalInput[] {
    return this.contract(ExternalInputSchema.array(), { kind: 'externalInputs' });
  }

  /** What the kernel holds of every trait of the program, in name order, and the browser-stored entities. */
  programSurface(): ProgramSurface {
    return this.contract({ parse: decodeProgramSurface }, { kind: 'programSurface' });
  }

  /** The entities a provider acting as the caller may read. */
  readableEntities(): string[] {
    return this.contract(NameListSchema, { kind: 'readableEntities' });
  }

  /** The declared input of `trait.event` in `orbital`, when there is one. */
  admitInput(orbital: string, request: ExternalInputRequest): InputAdmission {
    return this.answers.admitInput(orbital, request);
  }

  /** The kernel's answer to a dispatch of `request` to an orbital it does not hold. */
  dispatchRefusal(orbital: string, request: EventRequest, caller: KernelRequestCaller): EventResponse {
    return this.answers.dispatchRefusal(orbital, request, caller);
  }

  /** The declared input a `listens`-addressed event names from `caller`'s position (`EVENT`, `Trait.EVENT`, `Orbital.Trait.EVENT`), when there is one. */
  findInputByAddress(address: string, caller: { orbital: string; trait: string }): ExternalInput | undefined {
    return this.contract(ExternalInputSchema.nullable(), { kind: 'findInputByAddress', address, caller }) ?? undefined;
  }

  /** A declared payload as the JSON Schema of one object: what a tool-calling model fills. */
  payloadJsonSchema(fields: readonly PayloadField[]): JsonSchema {
    return this.contract(PayloadJsonSchemaSchema, { kind: 'payloadSchemaToJsonSchema', fields });
  }

  /** The ways `value` misses the declared payload `fields`. */
  payloadIssues(fields: readonly PayloadField[], value: EventPayload): PayloadIssue[] {
    return this.contract(PayloadIssueSchema.array(), { kind: 'payloadIssues', fields, value });
  }

  /** The route a hook name is delivered to, or the answer to write for a hook the program does not serve. */
  findInbound(name: string): { route: InboundRoute } | { answer: InboundAnswer } {
    return this.answers.findInbound(name);
  }

  /** The trait that handles `event` as an inbound hook in `orbital`, with the refusal message, when a client-facing request names it. */
  inboundOnly(orbital: string, trait: string | undefined, event: string): { trait: string; message: string } | undefined {
    return this.contract(InboundOnlySchema, { kind: 'inboundOnly', orbital, ...(trait !== undefined ? { trait } : {}), event }) ?? undefined;
  }

  /** The refusal for a verifying route whose credential the host holds no value for, else the payload an inbound event is delivered with: the host passes the raw secret it read and decides nothing. */
  inboundBegin(route: InboundRoute, delivery: InboundDelivery, credential: string | null | undefined): { answer: InboundAnswer } | { payload: EventPayload } {
    return this.answers.inboundBegin(route, delivery, credential);
  }

  /** The answer for a delivery whose dispatch failed. */
  dispatchFailed(message: string): InboundAnswer {
    return this.answers.dispatchFailed(message);
  }

  /** The name of the program's `[identity]` entity, when it declares one. */
  identityEntity(): string | undefined {
    return this.contract(OptionalNameSchema, { kind: 'identityEntity' }) ?? undefined;
  }

  /** The orbital that declares `entity` inline. */
  entityOwnerOrbital(entity: string): string | undefined {
    return this.contract(OptionalNameSchema, { kind: 'entityOwner', entity }) ?? undefined;
  }

  /** The store `entity`'s rows live in, as every row ask names it: a host reading rows outside an ask lists this store. */
  storeOf(entity: string): string {
    return this.contract({ parse: (store: JsonValue) => { if (typeof store !== 'string') throw new Error(`kernel wire: storeOf ${entity} answered ${JSON.stringify(store)}`); return store; } }, { kind: 'storeOf', entity });
  }

  /** The `program/live` stream event of one item for `clientId`'s session (the anonymous viewer with none), without the rows it may not read; `undefined`: send nothing. */
  liveItemForClient(item: KernelLiveItem, clientId?: string): JsonValue | undefined {
    const frame = this.handle.liveItemForClient(JSON.stringify(item), clientId);
    // The native add-on answers `null` for none, the wasm `undefined`.
    return frame === undefined || frame === null ? undefined : JSON.parse(frame);
  }

  /** `OsGrants::allows` over the grants of `orbital` in the program this kernel runs (the app level alone with no orbital). */
  osAllows(requirementJson: string, orbital?: string): boolean {
    return this.handle.osAllows(requirementJson, orbital);
  }

  /** The server the kernel runs on now, for the native `OsHost` to answer under its grants; it changes when the engine reopens. */
  serverHandle(): KernelServerHandle {
    return this.handle;
  }

  /** Whether `url`'s origin is declared in the program's `egress` (the kernel's rule). */
  egressAllows(url: string): boolean {
    return this.handle.egressAllows(url);
  }

  /** Place the program's anchored grants and arguments under the host's anchors. */
  setOsAnchors(anchorsJson: string): string {
    return this.handle.setOsAnchors(anchorsJson);
  }

  /** An `os/` call's arguments with its anchored parts resolved under the host's anchors. */
  osResolveArgs(op: string, argsJson: string): string {
    return this.handle.osResolveArgs(op, argsJson);
  }

  tlsComplete(key: string, outcomeJson: string): string {
    return this.handle.tlsComplete(key, outcomeJson);
  }

  /** A live stream of `client`'s session opened (EXEC-DIST-9); the id closes it. */
  openSessionStream(client: string): number {
    return this.handle.openSessionStream(client);
  }

  /** The live stream `id` dropped: the kernel frees the session once its streams have all dropped and it is quiet. */
  closeSessionStream(id: number): boolean {
    return this.handle.closeSessionStream(id);
  }

  /** The current state of a trait instance, `''` when it has none. */
  stateOf(traitName: string, entityId?: string): string {
    return this.handle.getState(traitName, entityId);
  }

  /**
   * `reference` resolved for the identity `scope.originClientId`'s session bound (the anonymous viewer with none) against the host-answered store (EXEC-RENDER-3): the rows that still
   * match its query and that identity's `@read` in the reference's order, a missing or hidden row omitted, and `total`
   * re-counted (a `total: none` reference is not re-counted: the total is the resolved window). Each read the
   * kernel makes is answered here, as in `evaluate`.
   */
  async resolveRows(reference: RowSetRef, scope: KernelAnswerScope): Promise<RowQueryPage> {
    return this.settleResolve(decodeResolveProgress(this.handle.resolveRows(JSON.stringify(reference), scope.originClientId)), scope);
  }

  /**
   * Every row of `entity` as `user` reads it (no viewer with none): the kernel asks the store `entity` is bound to and narrows the
   * rows by the entity's declared `@read`, `@user` bound to `user`. Each read the kernel makes is answered here, as in `evaluate`.
   */
  async readEntityRows(entity: string, user: UserContext | undefined, scope: KernelAnswerScope): Promise<EntityRow[]> {
    const viewer = user === undefined ? undefined : JSON.stringify(user);
    const page = await this.settleResolve(decodeResolveProgress(this.handle.readEntityRows(entity, viewer)), scope);
    return EntityRowSchema.array().parse(page.rows);
  }

  private async settleResolve(first: ResolveProgressWire, scope: KernelAnswerScope): Promise<RowQueryPage> {
    const handle = this.handle;
    const generation = this.generation;
    let progress = first;
    while (progress.status === 'await') {
      const { flight, requests } = progress;
      const what = `row resolve ${flight}`;
      let replies: IoReplyWire[];
      try {
        if (requests.length === 0) await this.untilDropped(what, new Promise<void>((ready) => { if (!handle.resolveReady(flight, ready)) ready(); }));
        replies = await this.untilDropped(what, Promise.all(
          requests.map(async (pending) => ({ id: pending.id, answer: await answerRequest(this.ports, pending.request, scope) })),
        ));
        if (generation !== this.generation) throw this.dropped(what);
      } catch (error) {
        if (generation === this.generation) handle.abandon(flight);
        throw error;
      }
      progress = decodeResolveProgress(handle.resumeResolve(flight, JSON.stringify(replies)));
    }
    return { rows: progress.rows, total: progress.total };
  }

  /**
   * Run `request` against `orbital`. The kernel orders every start and every resumption (EXEC-CONC-2): while another
   * dispatch is running it answers `queued` and runs the work itself once that dispatch ends or parks; this host only
   * answers what each dispatch asks.
   */
  async evaluate(orbital: string, request: EventRequest, scope: KernelAnswerScope, caller: KernelRequestCaller = { input: false, wire: false }): Promise<EventResponse> {
    const handle = this.handle;
    const streams = scope.onStream !== undefined;
    const generation = this.generation;
    const what = `dispatch ${orbital} ${request.event}`;
    let running = await this.ran(handle.startAs(orbital, JSON.stringify(request), JSON.stringify(caller)), streams, what);
    try {
      while (running.progress.status === 'await') {
        const { flight, requests } = running.progress;
        // Replaced between the kernel's answer and this turn of the loop: nothing is asked of the host.
        if (generation !== this.generation) throw this.dropped(what);
        let replies: IoReplyWire[];
        try {
          replies = await this.untilDropped(what, Promise.all(
            requests.map(async (pending) => ({ id: pending.id, answer: await answerRequest(this.ports, pending.request, { ...scope, flight }) })),
          ));
          if (generation !== this.generation) throw this.dropped(what);
        } catch (error) {
          if (generation === this.generation) handle.abandon(flight);
          throw error;
        }
        running = await this.ran(handle.resume(flight, JSON.stringify(replies)), streams, what);
      }
    } finally {
      this.takeReady();
    }
    if (scope.onStream !== undefined && running.stream !== undefined) {
      const items: KernelStreamItem[] = JSON.parse(running.stream);
      for (const item of items) scope.onStream(item);
      scope.onStream({ type: 'complete', data: running.progress.response, timestamp: Date.now() });
    }
    return running.progress.response;
  }

  /** The kernel's answer to a start or resume, once it has run: at once, or when its process's mailbox ran it. */
  private ran(json: string, streams: boolean, what: string): Running | Promise<Running> {
    const progress = decodeProgress(json);
    if (progress.status !== 'queued') return this.running(progress, streams);
    return new Promise<Running>((ran, failed) => {
      this.turns.set(progress.ticket, { what, streams, ran, failed });
      awaitingTickets.add(this);
      // A flight the kernel started may be what holds the process: its asks are answered now, not after this call.
      this.takeReady();
    });
  }

  private running(progress: Exclude<ServerProgressWire, { status: 'queued' }>, streams: boolean): Running {
    return { progress, stream: streams && progress.status === 'done' ? this.handle.dispatchStream() : undefined };
  }

  /**
   * Hand each answer the kernel holds for work that waited for its process to the dispatch it continues. The kernel ran
   * that work itself, in its order, inside the call that freed the process (P-058 W19b-3); this host only collects.
   */
  private takeReady(): void {
    for (;;) {
      if (this.disposed) return;
      const next = this.nextReady();
      if (next === null) return;
      const turn = this.turns.get(next.ticket);
      if (turn === undefined) {
        // Work the kernel started itself (a keyed self dispatch's target): its asks arrive here, under a ticket no call waits on.
        if (next.outcome !== 'failed' && next.progress.status === 'await') {
          const { flight, requests } = next.progress;
          void this.answerUnstarted(flight, requests).catch((error: Error) => log.error('a kernel-started flight failed', { flight, error: error.message }));
        } else {
          log.error('the kernel ran a ticket nothing waits on', { ticket: next.ticket, ...(next.outcome === 'failed' ? { code: next.code, status: next.status, error: next.error } : { progress: next.progress.status }) });
        }
        continue;
      }
      this.turns.delete(next.ticket);
      if (this.turns.size === 0) awaitingTickets.delete(this);
      if (next.outcome === 'failed') {
        turn.failed(Object.assign(new Error(next.error), { code: next.code, status: next.status }));
        continue;
      }
      try {
        if (next.progress.status === 'queued') throw new Error('kernel wire: the kernel queued work it was running');
        turn.ran(this.running(next.progress, turn.streams));
      } catch (error) {
        turn.failed(error instanceof Error ? error : new Error(String(error)));
      }
    }
  }

  /** The kernel's next ready answer. One it cannot hand over names no ticket, so it fails every waiting dispatch. */
  private nextReady(): NextWire | null {
    try {
      return decodeNext(this.handle.next());
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      log.error('the kernel could not hand over a ready answer', { error: failure.message, waiting: this.turns.size });
      const waiting = [...this.turns.values()];
      this.turns.clear();
      awaitingTickets.delete(this);
      for (const turn of waiting) turn.failed(failure);
      return null;
    }
  }

  /** Answer the asks of a flight no call of this host started; the kernel queues any further ones on `next` again. */
  private async answerUnstarted(flight: number, requests: PendingRequestWire[]): Promise<void> {
    const handle = this.handle;
    const generation = this.generation;
    const what = `kernel-started flight ${flight}`;
    try {
      const replies: IoReplyWire[] = await this.untilDropped(what, Promise.all(
        requests.map(async (pending) => ({ id: pending.id, answer: await this.answerUnstartedAsk(pending.request, flight) })),
      ));
      if (generation !== this.generation) throw this.dropped(what);
      decodeProgress(handle.resume(flight, JSON.stringify(replies)));
    } catch (error) {
      if (generation !== this.generation) {
        log.error('a kernel-started flight was dropped', { flight, error: error instanceof Error ? error.message : String(error) });
        return;
      }
      handle.abandon(flight);
      log.error('a kernel-started flight could not be answered', { flight, error: error instanceof Error ? error.message : String(error) });
    }
    this.takeReady();
    this.ports.clockMoved();
  }

  /** The scope is what the kernel stamped on the ask's call site; the deliveries that need an orbital are unprovided without one. */
  private answerUnstartedAsk(request: IoRequestWire, flight: number): Promise<IoAnswerWire> {
    const site = 'site' in request ? request.site : undefined;
    if (site?.orbital === undefined && request.kind === 'substrate' && (request.op === 'program/dispatch' || request.op === 'program/inputs' || request.op === 'program/resolve-rows')) {
      return Promise.resolve({ kind: 'unprovided' });
    }
    // An ask with no orbital on its site is one no port reads an orbital for (rows, clock, random).
    return answerRequest(this.ports, request, {
      orbital: site?.orbital ?? '',
      ...(site?.asker?.clientId !== undefined ? { originClientId: site.asker.clientId } : {}),
      ...(site?.asker?.locale !== undefined ? { locale: site.asker.locale } : {}),
      flight,
    });
  }
}

/** What `evaluateOrbitalEvent` needs to run a request on the kernel instead of the JS composition. */
/** What the host knows of a request that the request does not say: the kernel's `RequestCaller`. */
export interface KernelRequestCaller {
  input: boolean;
  wire: boolean;
  /** The door's stated `client` option: `true` a client's door, `false` the program's own; unstated, a `wire` request is a client's (G-CROSS-959). */
  client?: boolean;
}

export interface KernelEvaluation {
  engine: KernelEngine;
  /** Declared by the host's route: an input request is refused by the kernel unless it names a declared external input. */
  caller?: KernelRequestCaller;
  /** The orbital the request is addressed to. */
  orbital: string;
  onStream?: (item: EventStreamItem) => void;
}

/** The request as the kernel takes it: the locale the host resolved, and no user the caller named. */
export function kernelRequest(request: EventRequest & { user?: JsonValue }, locale: string | undefined): EventRequest {
  const { user: _hostViewer, ...others } = request;
  return { ...others, ...(locale !== undefined ? { locale } : {}) };
}

export async function evaluateOnKernel(
  kernel: KernelEvaluation,
  request: EventRequest,
  locale: string | undefined,
): Promise<EventResponse> {
  return kernel.engine.evaluate(kernel.orbital, kernelRequest(request, locale), {
    orbital: kernel.orbital,
    ...(request.clientId !== undefined ? { originClientId: request.clientId } : {}),
    ...(locale !== undefined ? { locale } : {}),
    ...(request.entityId !== undefined ? { entityId: request.entityId } : {}),
    ...(kernel.onStream !== undefined ? { onStream: kernel.onStream } : {}),
  }, kernel.caller);
}
