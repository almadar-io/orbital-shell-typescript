/**
 * The host half of the kernel path: the I/O the kernel asks for, answered with the runtime's own
 * adapters. Persistence goes through the `PersistenceAdapter` (`@almadar/db`), `call-service` through the
 * injected provider (or the mock / integrations default the JS stage uses), substrate operators through
 * the program host. Nothing here decides an execution step.
 */
import {
  AudioPlaySchema,
  credentialStatusConnected,
  type AudioPlay,
  type BrowserPageFacts,
  type PageFactField,
  isJsonObject,
  kernelEvaluator,
  RowSetRefSchema,
  QueryDeclinedError,
  WriteDeclinedError,
  type EntityRow,
  type EventPayload,
  type EventStreamItem,
  type HostAskCompletion,
  type JsonObject,
  type JsonValue,
  type OnDeviceModelPorts,
  type PersistenceAdapter,
  type ProgramValidationIssue,
  type ServiceHostPorts,
  type ServiceParams,
  type UserContext,
  toPayloadValue,
} from '@almadar/core';
import { untilAborted, type InFlightCalls } from '../effects/in-flight-calls.js';
import type { ServiceCallContext } from '../service/service-provider.js';
import { isProgramEffect, type ProgramEffectName, type ProgramEffectOutcome } from './program-effects.js';

type ProgramEffectResult = Extract<ProgramEffectOutcome, { ok: true }>['result'];
import { embedOnDevice, OnDeviceModelFailure, promptOnDevice } from '../effects/on-device-model.js';
import { base64Standard, systemRandom, type CredentialAdminPort, type SecretPorts } from './secret-ports.js';
import type { EventRequest, FailureKind, OsError } from '@almadar/core/kernel-wire';
import type { CallSiteWire, IoAnswerWire, IoRequestWire, KernelGpuHost, KernelGpuServerClass, KernelModule, Settled, SubstrateFailureWire } from './wire.js';
import type { OsCompletionPort, OsHostPort, OsTlsPort } from './os-port.js';
import { TabHostFailure, type BrowserTabPort, type ExternalInputRequest } from '@almadar/core';

/** The service caller the kernel carried on its ask, as the viewer a service host reads rows for. */
function callerViewer(caller: { principal: string; role?: string } | undefined): UserContext | undefined {
  return caller === undefined ? undefined : { id: caller.principal, ...(caller.role !== undefined ? { role: caller.role } : {}) };
}

function issuePayload(issue: ProgramValidationIssue): EventPayload {
  const payload: EventPayload = { code: issue.code, message: issue.message };
  if (issue.path !== undefined) payload.path = issue.path;
  if (issue.line !== undefined) payload.line = issue.line;
  if (issue.column !== undefined) payload.column = issue.column;
  return payload;
}

/** `call-service`, as the host answers it: the host's handler, mock mode, or the integrations default. */
export type KernelCallService = (
  service: string,
  action: string,
  params: ServiceParams | undefined,
  context: ServiceCallContext | undefined,
) => Promise<EventPayload | null>;

/** A follow-on step's `call-service` outcome, run later as a dispatch of its own on `traitName`. */
/** The request a deferred ask's outcome starts, built by the kernel for the tab that asked (EXEC-QUEUE-10); the host sends it as it is. */
export interface DeferredCallOutcome {
  orbital: string;
  request: EventRequest;
}

/** A deferred keyed ask's outcome as the host reports it to the kernel (`CompletionWire`). */
export type KernelCompletion =
  | { kind: 'os'; site: CallSiteWire; key: string; outcome: Settled<JsonValue, OsError> }
  | { kind: 'message'; site: CallSiteWire; key: string; value: JsonValue }
  | { kind: 'substrate'; site: CallSiteWire; key: string; op: string; args: readonly JsonValue[]; outcome: Settled<JsonValue, SubstrateFailureWire> }
  | { kind: 'call'; site: CallSiteWire; key?: string; outcome: CallOutcomeWire };

export interface SubstrateStreamSource {
  /** `ended` closes a stream that is over; `failed` closes one that could not be read, and its asker hears the failure. */
  subscribe(message: (value: JsonValue) => void, ended: () => void, failed: (error: Error) => void): () => void;
}

/** The `audio/*` asks: the sound or track std-audio-cue resolved, the key of a playing sound (absent stops every sound), or the music fade-out length. */
export type HostAudioAsk =
  | { op: 'audio/play-sound'; play: AudioPlay }
  | { op: 'audio/stop-sound'; key: string | undefined }
  | { op: 'audio/change-music'; play: AudioPlay }
  | { op: 'audio/stop-music'; fadeMs: number };

/** One declared `audio/schedule` command: exactly one of these keys per record, played as written on the audio-clock timeline. */
export type AudioScheduleCommand =
  | { start: { key: string; source: string; at: number; offset: number; duration?: number; rate: number; gain: number } }
  | { stop: { key: string; at: number } }
  | { ramp: { key: string; param: 'gain' | 'rate'; value: number; at: number; endAt: number; curve: 'linear' | 'exponential' } };

/** What `audio/clock` answers: the audio clock and the wall clock (ms), read together. */
export interface AudioClockAnswer {
  audio: number;
  wall: number;
}

const isFiniteNumber = (value: JsonValue | undefined): value is number => typeof value === 'number' && Number.isFinite(value);

/** The commands an `audio/schedule` ask carries, or why it is refused before the host is asked. */
export function parseAudioScheduleCommands(args: readonly JsonValue[]): { commands: AudioScheduleCommand[] } | { error: string } {
  const [list] = args;
  if (args.length !== 1 || !Array.isArray(list)) return { error: 'audio/schedule takes one list of commands' };
  const commands: AudioScheduleCommand[] = [];
  for (const [index, entry] of list.entries()) {
    const where = `audio/schedule command ${index}`;
    if (!isJsonObject(entry)) return { error: `${where} is not a record` };
    const names = Object.keys(entry);
    if (names.length !== 1) return { error: `${where} must have exactly one key: start, stop or ramp` };
    const [name] = names;
    const body = entry[name];
    if (body === undefined || !isJsonObject(body)) return { error: `${where}: ${name} takes a record` };
    const { key } = body;
    if (typeof key !== 'string' || key === '') return { error: `${where}: ${name} needs a key` };
    if (name === 'stop') {
      if (!isFiniteNumber(body.at)) return { error: `${where}: stop needs a numeric at` };
      commands.push({ stop: { key, at: body.at } });
    } else if (name === 'ramp') {
      const { param, value, at, endAt, curve } = body;
      if ((param !== 'gain' && param !== 'rate') || !isFiniteNumber(value) || !isFiniteNumber(at) || !isFiniteNumber(endAt) || (curve !== 'linear' && curve !== 'exponential')) {
        return { error: `${where}: ramp needs param (gain or rate), value, at, endAt and curve (linear or exponential)` };
      }
      commands.push({ ramp: { key, param, value, at, endAt, curve } });
    } else if (name === 'start') {
      const { source, at, offset, duration, rate, gain } = body;
      if (typeof source !== 'string' || source === '' || !isFiniteNumber(at) || !isFiniteNumber(offset) || !isFiniteNumber(rate) || !isFiniteNumber(gain)) {
        return { error: `${where}: start needs source, at, offset, rate and gain` };
      }
      if (duration !== undefined && duration !== null && !isFiniteNumber(duration)) return { error: `${where}: start duration must be a number` };
      commands.push({ start: { key, source, at, offset, ...(typeof duration === 'number' ? { duration } : {}), rate, gain } });
    } else {
      return { error: `${where}: ${name} is not start, stop or ramp` };
    }
  }
  return { commands };
}

/** The one object `auth/sign-in` takes: the method and the credentials it needs. */
export type HostSignInRequest =
  | { method: 'google'; viewer?: false }
  | { method: 'session' }
  | { method: 'persona'; persona: string }
  | { method: 'email'; email: string; password: string }
  | { method: 'emailLink'; email: string; continueUrl: string }
  | { method: 'emailLink'; email: string; link: string };

/** What a sign-in answers: the viewer, or `{ sent: true }` for an email link that was only sent. */
export type HostSignInAnswer = { uid: string; email?: string; displayName?: string; idToken?: string } | { sent: true };

/** The one object `auth/consent` takes: the authorize URL the viewer is sent to. */
export interface HostConsentRequest {
  authorizeUrl: string;
}

/** What a consent answers: the `code` and `state` query params of the final redirect URL, read as they are. */
export interface HostConsentAnswer {
  code: string;
  state: string;
}

/** Why a host ask failed: the kernel's one failure vocabulary. */
export type HostAskFailureKind = FailureKind;

/** A host action's own failure, carrying the kind the completion reports. */
export class HostAskError extends Error {
  constructor(readonly kind: HostAskFailureKind, message: string) {
    super(message);
  }
}

/** What `browser/open-file-picker` asks the OS picker for: several files or one, of the `accept` types (empty is any). */
export interface FilePickerRequest {
  multiple: boolean;
  accept: string;
}

/** One file the viewer picked: its metadata and its bytes as a base64 data URL, which `browser/read-file` reads. */
export interface PickedFile {
  name: string;
  size: number;
  type: string;
  lastModified: number;
  content: string;
}

/** What `browser/geolocation-current` asks the device position for; an absent timeout or maximum age is the platform's default. */
export interface GeolocationRequest {
  enableHighAccuracy: boolean;
  timeout: number | null;
  maximumAge: number | null;
}

/** The device position `browser/geolocation-current` answers. */
export interface GeolocationFix {
  latitude: number;
  longitude: number;
  accuracy: number;
}

/** Which camera a `browser/camera-capture` or `browser/scan-code` opens. */
export type CameraFacing = 'user' | 'environment';

/** What `browser/camera-capture` asks the system camera for. */
export interface CameraCaptureRequest {
  facing: CameraFacing;
}

/** The photo `browser/camera-capture` answers. */
export interface CameraPhoto {
  dataUrl: string;
  mime: string;
  width: number;
  height: number;
}

/** What `browser/scan-code` asks the camera to read: the code formats to look for. */
export interface CodeScanRequest {
  facing: CameraFacing;
  formats: readonly string[];
}

/** The code `browser/scan-code` answers. */
export interface ScannedCode {
  text: string;
  format: string;
}

/** How a `browser/beacon` left: on the browser's beacon queue (no status), or by one keepalive fetch and its status. */
export type BeaconSent = { via: 'queue'; status: null } | { via: 'fetch'; status: number };

/** This device's push subscription, as the platform push service answered it: a browser's Web Push credentials, or an Android (fcm) or iOS (apns) device token. */
export type HostPushSubscription =
  | { kind: 'webpush'; endpoint: string; p256dh: string; auth: string }
  | { kind: 'fcm'; token: string }
  | { kind: 'apns'; token: string };

/** What the client host does for the `audio/*`, `auth/sign-out`, `auth/sign-in` and `auth/consent` asks; a host that has none refuses them by name. */
export interface KernelHostActions {
  audio?: (ask: HostAudioAsk) => void;
  audioSchedule?: (commands: readonly AudioScheduleCommand[]) => Promise<void>;
  audioClock?: () => Promise<AudioClockAnswer>;
  signOut?: () => void | Promise<void>;
  signIn?: (request: HostSignInRequest) => Promise<HostSignInAnswer>;
  consent?: (request: HostConsentRequest) => Promise<HostConsentAnswer>;
  /** The OS file picker `browser/open-file-picker` opens; it throws a `cancelled` HostAskError when the viewer closes it. */
  openFilePicker?: (request: FilePickerRequest) => Promise<readonly PickedFile[]>;
  /** Subscribe this device to push through the platform push service (`browser/push-subscribe`); it throws a `denied` HostAskError when notifications are refused. */
  pushSubscribe?: () => Promise<HostPushSubscription>;
  /** The browser's kv store (IndexedDB) a client kernel's `kv/` host asks are answered from. */
  kv?: (op: KvHostOp, args: readonly JsonValue[]) => Promise<HostAskOutcome>;
  /** The page a client kernel's `browser/page-facts` host asks read, the names already checked by the kernel. */
  pageFacts?: (fields: readonly PageFactField[]) => BrowserPageFacts;
  /** The browser fetch a client kernel's `os/fetch` host asks run (`method, url, request`), its egress already checked by the kernel. */
  osFetch?: (args: readonly JsonValue[]) => Promise<HostAskOutcome>;
  /** The system clipboard's text (`browser/clipboard-read`); it throws a `denied` HostAskError when the permission is refused. */
  clipboardRead?: () => Promise<string>;
  /** Write text to the system clipboard (`browser/clipboard-write`). */
  clipboardWrite?: (text: string) => Promise<void>;
  /** Raw I/O for the generic `host/ask` (EXEC-DIST-13b), by contract name: takes the contract's `HOST_ASK` payload and answers its `HOST_REPLY` fields; the kernel has checked both. A contract with no entry is `unprovided`. */
  contracts?: { [contract: string]: (payload: JsonObject) => Promise<JsonObject> };
  /** The device position (`browser/geolocation-current`); it throws a `denied` HostAskError when the permission is refused. */
  geolocation?: (request: GeolocationRequest) => Promise<GeolocationFix>;
  /** One photo from the system camera (`browser/camera-capture`); a dismissed camera throws a `cancelled` HostAskError, which answers `{ cancelled: true }`. */
  cameraCapture?: (request: CameraCaptureRequest) => Promise<CameraPhoto>;
  /** One code read from a camera photo (`browser/scan-code`); it throws `unavailable` with no detector, `failed` when the photo holds no code; a dismissal throws `cancelled`, which answers `{ cancelled: true }`. */
  scanCode?: (request: CodeScanRequest) => Promise<ScannedCode>;
  /** Post the text to the url without reading a reply (`browser/beacon`), its egress already checked by the kernel. */
  beacon?: (url: string, text: string) => Promise<BeaconSent>;
}

/** The `kv/` operators a client kernel hands its host as host asks. */
export type KvHostOp = 'kv/get' | 'kv/put' | 'kv/delete' | 'kv/scan' | 'kv/batch';
const KV_HOST_OPS: ReadonlySet<string> = new Set<KvHostOp>(['kv/get', 'kv/put', 'kv/delete', 'kv/scan', 'kv/batch']);
const isKvHostOp = (op: string): op is KvHostOp => KV_HOST_OPS.has(op);

/** A host ask's answer: the payload of its success route, the error and kind of its failure route, or the op the host has no action for (the kernel words that refusal from `hosts::unprovided`). */
export type HostAskOutcome = { ok: JsonObject } | { error: string; kind: HostAskFailureKind } | { unprovided: string } | { cancelled: true };

export interface KernelHostPorts {
  hostActions?: KernelHostActions;
  pageFacts?: (fields: readonly PageFactField[]) => BrowserPageFacts;
  persistence: PersistenceAdapter;
  callService: KernelCallService;
  /** The program host, read per call: a host wires it lazily. */
  programEffect: () => ((op: ProgramEffectName, args: readonly JsonValue[], context?: Pick<ServiceCallContext, 'principal' | 'role'>) => Promise<ProgramEffectOutcome>) | undefined;
  inFlightCalls: InFlightCalls;
  /** The running app lent to one `call-service` provider as the caller. */
  servicePorts: (caller: { orbital: string; trait: string }, user: UserContext | undefined, message: (payload: EventPayload) => void) => ServiceHostPorts;
  /** Deliver one live message of a running call (`emit.onMessage`) to the requesting tab only, never in-band. */
  deliverLive: (site: { orbital: string; trait: string; event: string; ranAsRef?: string }, payload: EventPayload, originClientId: string | undefined) => void;
  /**
   * Read per call: the sink a deferred outcome runs through, absent when the call stays in its request. A host that runs
   * outcomes answers every `keyed` ask with one, as the Rust host does (awaited in place it could wait on its own lane).
   */
  deferCallOutcome: (keyed: boolean) => ((call: DeferredCallOutcome) => void) | undefined;
  /** The secret store, CSPRNG and credential administration ports the kernel's secret, random and credential asks use. */
  secretPorts?: SecretPorts;
  /** The on-device model and embedder; absent, a `browser/prompt` or `browser/embed` ask fails `unconfigured`. */
  onDevice?: OnDeviceModelPorts;
  /** The browser's tabs for the `browser/tab-*` effects; absent, a tab ask fails `unavailable`. */
  tabs?: BrowserTabPort;
  /** The `os` effect's host (the native add-on's `OsHost` through `createNativeOsPort`; a wasm kernel has none); absent, every `os` ask answers `unsupported`. */
  os?: OsHostPort;
  /** What the kernel decides about a deferred `os` call (which ops defer, the event an outcome fires); absent, every `os` ask is answered in place. */
  osCompletions?: OsCompletionPort;
  /** The kernel's TLS state for sockets it owns (EXEC-HTTP-7); absent, a deferred outcome reaches its route as the host gave it. */
  osTls?: OsTlsPort;
  /** The kernel's typed parse of a `program/dispatch` event request; absent, that ask is refused. */
  parseEventRequest?: EventRequestParser;
  substrateStream?: (op: string, args: readonly JsonValue[], scope: KernelAnswerScope) => SubstrateStreamSource | undefined;
  /** The request a deferred keyed ask's outcome starts, built by the kernel; absent, every deferrable ask is answered in place. */
  completionRequest?: (completion: KernelCompletion) => DeferredCallOutcome | null;
  /** A keyed ask whose outcome takes no declared route ends in the kernel (EXEC-QUEUE-10); absent, the kernel keeps its record. */
  endKeyedAsk?: (site: CallSiteWire, key: string) => void;
  /** The next wake may be earlier than the host was told: it re-arms its one wake timer at `nextWakeInMs`. A host that keeps no wake timer says so here. */
  clockMoved: () => void;
  /** The host clock in epoch milliseconds, answering the kernel's `clock` ask; absent, the system clock. */
  now?: () => number;
  /** The browser's GPU answerer, installed into the kernel: every `gpu/` ask is then held and answered there. */
  gpu?: KernelGpuPort;
  /** The GPU answerer installed in the kernel (bound by the engine from `gpu`): it answers a held `gpu` ask by ticket, so its bytes never reach this host. */
  heldGpu?: HeldGpuPort;
}

/** The GPU answerer and the module's `Server` that holds `gpu/` asks for it: a kernel installs only an answerer of its own module. */
export interface KernelGpuPort {
  host: KernelGpuHost;
  Server: KernelGpuServerClass;
}

/** The kernel's own GPU answerer (orbital-wasm `Server.answerGpu`), bound to the kernel the host runs. */
export interface HeldGpuPort {
  /** `completed` runs once for a deferred ask: the request its completion starts (naming the held payload), or `null` when the outcome takes no declared route. */
  answer(ticket: number, completed: (completion: DeferredCallOutcome | null) => void): Promise<IoAnswerWire>;
  /** Drop a held completion payload no request will start. */
  drop(heldPayload: number): void;
}

/** What one dispatch brings to its answers. */
export interface KernelAnswerScope {
  /** The orbital the request is addressed to. */
  orbital: string;
  /** The requesting tab. */
  originClientId?: string;
  locale?: string;
  entityId?: string;
  onStream?: (item: EventStreamItem) => void;
  /** The parked dispatch whose asks are being answered: a service it called dispatches back under it, and the kernel refuses a dispatch into the process that dispatch holds. */
  flight?: number;
}

/** A program effect's document (a program, an inspection, a catalog) as the JSON it travels as; the one clone left, for documents that are no wire type. */
function programDocumentJson(document: ProgramEffectResult): JsonValue {
  return typeof document === 'string' ? document : toPayloadValue(document);
}

/** The kernel's typed parse of a `program/dispatch` event request: the request, or the reason it is none. */
export type EventRequestParser = (payload: JsonObject, options: JsonObject) => Settled<EventRequest, string>;

/** The request parser over the kernel module: `EventRequest::from_dispatch`, not copied. */
export function kernelEventRequestParser(kernel: Pick<KernelModule, 'parseEventRequest'>): EventRequestParser {
  return (payload, options) => {
    try {
      return { ok: kernel.parseEventRequest(JSON.stringify(payload), JSON.stringify(options)) };
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  };
}

async function settle<T>(work: () => Promise<T>): Promise<Settled<T, string>> {
  try {
    return { ok: await work() };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
}

function serviceParams(args: JsonValue): ServiceParams | undefined {
  if (args === null) return undefined;
  if (!isJsonObject(args)) throw new Error('call-service: the arguments are not an object');
  return args;
}

function failureMessage<T>(error: T): string {
  return error instanceof Error ? error.message : String(error);
}

async function callService(
  ports: KernelHostPorts,
  request: Extract<IoRequestWire, { kind: 'callService' }>,
  scope: KernelAnswerScope,
): Promise<IoAnswerWire> {
  const { service, method, args, key, caller, site } = request;
  const identity = caller !== undefined ? { principal: caller.principal, ...(caller.role !== undefined ? { role: caller.role } : {}) } : {};
  const orbital = site?.orbital ?? scope.orbital;
  const onMessage = site?.emit.onMessage;
  const message = (payload: EventPayload): void => {
    if (site === undefined || onMessage === undefined) return;
    ports.deliverLive({ orbital, trait: site.trait, event: onMessage, ...(site.ranAsRef !== undefined ? { ranAsRef: site.ranAsRef } : {}) }, payload, scope.originClientId);
  };
  const call = async (signal?: AbortSignal, outsideRequest?: true): Promise<JsonValue> => {
    const lent = site !== undefined ? ports.servicePorts({ orbital, trait: site.trait }, callerViewer(caller), message) : undefined;
    const flight = scope.flight;
    const asker = scope.originClientId;
    const host = lent !== undefined && (flight !== undefined || asker !== undefined)
      ? {
          ...lent,
          dispatchInput: (to: string, sent: Omit<ExternalInputRequest, 'user'>) =>
            lent.dispatchInput(to, { ...sent, ...(flight !== undefined ? { askedUnder: flight } : {}), ...(asker !== undefined ? { clientId: asker } : {}) }),
        }
      : lent;
    const context: ServiceCallContext | undefined =
      caller !== undefined || signal !== undefined || host !== undefined || outsideRequest !== undefined
        ? { ...identity, ...(host !== undefined ? { host } : {}), ...(signal !== undefined ? { signal } : {}), ...(outsideRequest !== undefined ? { outsideRequest } : {}) }
        : undefined;
    const result = await ports.callService(service, method, serviceParams(args), context);
    return result;
  };
  if (key !== undefined && ports.inFlightCalls.inFlight(key)) {
    return { kind: 'service', result: { error: `key ${key} already has a completion pending` } };
  }
  const deferred = site !== undefined && (key !== undefined || site.followOn) ? ports.deferCallOutcome(key !== undefined) : undefined;
  const complete = ports.completionRequest;
  if (site !== undefined && deferred !== undefined && complete !== undefined) {
    startDeferredCall(deferred, site, key, call, { ports, complete });
    return { kind: 'serviceDeferred' };
  }
  const run = async (): Promise<IoAnswerWire> => {
    if (key === undefined) return { kind: 'service', result: { ok: await call() } };
    const outcome = await ports.inFlightCalls.run(key, (signal) => untilAborted(signal, call(signal)));
    return outcome.cancelled ? { kind: 'serviceCancelled' } : { kind: 'service', result: { ok: outcome.value } };
  };
  try {
    return await run();
  } catch (error) {
    return { kind: 'service', result: { error: failureMessage(error) } };
  }
}

/** How a deferred `call-service` settled, as the kernel's `completionRequest` reads it. */
export type CallOutcomeWire = { ok: JsonValue } | { error: string } | { cancelled: true };

/** A keyed or follow-on call: started, not awaited; the request its outcome starts, built by the kernel with the program's key (EXEC-QUEUE-10), goes to the host as a dispatch of its own. */
function startDeferredCall(
  defer: (call: DeferredCallOutcome) => void,
  site: CallSiteWire,
  key: string | undefined,
  call: (signal?: AbortSignal, outsideRequest?: true) => Promise<JsonValue>,
  context: { ports: KernelHostPorts; complete: NonNullable<KernelHostPorts['completionRequest']> },
): void {
  const { ports, complete } = context;
  const deliver = (outcome: CallOutcomeWire): void => {
    const made = complete({ kind: 'call', site, ...(key !== undefined ? { key } : {}), outcome });
    if (made !== null) defer(made);
    else if (key !== undefined) ports.endKeyedAsk?.(site, key);
  };
  const outcome = key === undefined
    ? call(undefined, true).then((value) => ({ cancelled: false as const, value }))
    : ports.inFlightCalls.run(key, (signal) => untilAborted(signal, call(signal, true)));
  void outcome.then(
    (settled) => deliver(settled.cancelled ? { cancelled: true } : { ok: settled.value }),
    (error) => deliver({ error: failureMessage(error) }),
  );
}

async function substrate(
  ports: KernelHostPorts,
  request: Extract<IoRequestWire, { kind: 'substrate' }>,
  scope: KernelAnswerScope,
): Promise<IoAnswerWire> {
  const { key, site } = request;
  const sink = ports.deferCallOutcome(key !== undefined);
  const complete = ports.completionRequest;
  if (key === undefined || site === undefined || sink === undefined || complete === undefined) return substrateInPlace(ports, request, scope);
  const source = site.emit.onMessage !== undefined ? ports.substrateStream?.(request.op, request.args, scope) : undefined;
  if (ports.inFlightCalls.inFlight(key)) return { kind: 'substrate', result: { error: { message: source !== undefined ? `key ${key} already has a stream open` : `key ${key} already has a completion pending`, errors: [] } } };
  const deliver = (made: DeferredCallOutcome | null): void => {
    if (made !== null) sink(made);
  };
  const failed = <T>(error: T): void => deliver(complete({ kind: 'substrate', site, key, op: request.op, args: request.args, outcome: { error: { message: failureMessage(error), errors: [] } } }));
  if (source !== undefined) {
    void ports.inFlightCalls.run(key, (signal) => new Promise<void>((resolve, reject) => {
      let unsubscribe: (() => void) | undefined;
      let ended = false;
      const close = (): void => { ended = true; unsubscribe?.(); signal.removeEventListener('abort', end); };
      const end = (): void => { close(); resolve(); };
      signal.addEventListener('abort', end, { once: true });
      unsubscribe = source.subscribe((value) => {
        if (signal.aborted) return;
        deliver(complete({ kind: 'message', site, key, value }));
      }, end, (error) => { close(); reject(error); });
      if (ended) unsubscribe();
    })).catch(failed);
    return { kind: 'serviceDeferred' };
  }
  // A keyed ask crossed the dispatch boundary (EXEC-CONC-8): the asking dispatch no longer waits on it.
  const { flight: _answered, ...after } = scope;
  const pending = ports.inFlightCalls.run(key, (signal) => untilAborted(signal, substrateInPlace(ports, request, after)));
  void pending.then((outcome) => {
    if (outcome.cancelled || outcome.value.kind !== 'substrate') return;
    deliver(complete({ kind: 'substrate', site, key, op: request.op, args: request.args, outcome: outcome.value.result }));
  }, failed);
  return { kind: 'serviceDeferred' };
}

function optionalKey(op: string, args: readonly JsonValue[]): { key: string | undefined } | { error: string } {
  if (args.length === 0) return { key: undefined };
  const [key] = args;
  if (args.length === 1 && typeof key === 'string' && key !== '') return { key };
  return { error: `${op}: the key must be one non-empty text` };
}

/** A host ask this host provides no action for; the kernel words the refusal (`hosts::unprovided`). */
export interface HostAskUnprovided {
  unprovided: true;
}
const UNPROVIDED_HOST_ASK: HostAskUnprovided = { unprovided: true };

/** `audio/*` and `auth/sign-out`: one ask each, performed by the host's actions; a host without them refuses by name. */
export async function performHostAsk(
  actions: KernelHostActions | undefined,
  op: string,
  args: readonly JsonValue[],
): Promise<Settled<null, string> | HostAskUnprovided> {
  const fail = (message: string): Settled<null, string> => ({ error: message });
  if (op === 'auth/sign-out') {
    if (args.length !== 0) return fail('auth/sign-out takes no arguments');
    if (actions?.signOut === undefined) return UNPROVIDED_HOST_ASK;
    try {
      await actions.signOut();
      return { ok: null };
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  }
  if (op === 'audio/schedule' || op === 'audio/clock' || op === 'browser/read-file' || op === 'browser/open-file-picker' || op === 'browser/push-subscribe') return fail(`${op} is answered by the client host's ask return, not run as an effect`);
  const audio = actions?.audio;
  if (audio === undefined) return UNPROVIDED_HOST_ASK;
  let ask: HostAudioAsk;
  if (op === 'audio/stop-music') {
    const [fadeMs] = args;
    if (args.length !== 1 || typeof fadeMs !== 'number' || !Number.isFinite(fadeMs) || fadeMs < 0) return fail('audio/stop-music takes one fade length in milliseconds');
    ask = { op, fadeMs };
  } else if (op === 'audio/play-sound' || op === 'audio/change-music') {
    const play = args.length === 1 ? AudioPlaySchema.safeParse(args[0]) : undefined;
    if (play === undefined || !play.success) return fail(`${op} takes one resolved AudioPlay { key, source, volume, loop, poolSize, fadeMs }`);
    ask = { op, play: play.data };
  } else if (op === 'audio/stop-sound') {
    const parsed = optionalKey(op, args);
    if ('error' in parsed) return fail(parsed.error);
    ask = { op, key: parsed.key };
  } else {
    return UNPROVIDED_HOST_ASK;
  }
  try {
    audio(ask);
    return { ok: null };
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
}

const SIGN_IN_FIELDS: Readonly<Record<string, readonly string[]>> = {
  google: ['method', 'viewer'],
  email: ['method', 'email', 'password'],
  emailLink: ['method', 'email', 'continueUrl', 'link'],
  session: ['method'],
  persona: ['method', 'persona'],
};

/** The `auth/sign-in` request an ask carries, or why it is refused before the host is asked. */
export function parseSignInRequest(args: readonly JsonValue[]): { request: HostSignInRequest } | { error: string } {
  const [request] = args;
  if (args.length !== 1 || !isJsonObject(request)) return { error: 'auth/sign-in takes one request object' };
  const method = request.method;
  const allowed = typeof method === 'string' ? SIGN_IN_FIELDS[method] : undefined;
  if (typeof method !== 'string' || allowed === undefined) return { error: 'auth/sign-in: method must be google, email, emailLink, session or persona' };
  const text = (field: string): string | undefined => {
    const value = request[field];
    return typeof value === 'string' && value !== '' ? value : undefined;
  };
  for (const field of Object.keys(request)) {
    if (!allowed.includes(field)) return { error: `auth/sign-in: ${field} is not a field of the ${method} method` };
  }
  if (method === 'google') {
    if (request.viewer === undefined || request.viewer === true) return { request: { method } };
    return request.viewer === false ? { request: { method, viewer: false } } : { error: 'auth/sign-in: viewer is true or false' };
  }
  if (method === 'session') return { request: { method } };
  if (method === 'persona') {
    const persona = text('persona');
    return persona !== undefined ? { request: { method, persona } } : { error: "auth/sign-in: persona takes the persona's id" };
  }
  if (method === 'email') {
    const email = text('email');
    const password = text('password');
    return email !== undefined && password !== undefined ? { request: { method, email, password } } : { error: 'auth/sign-in: email takes an email and a password' };
  }
  const email = text('email');
  const continueUrl = text('continueUrl');
  const link = text('link');
  if (email === undefined || (continueUrl === undefined) === (link === undefined)) {
    return { error: 'auth/sign-in: emailLink takes an email and exactly one of continueUrl (send the link) or link (complete the sign-in)' };
  }
  return continueUrl !== undefined ? { request: { method: 'emailLink', email, continueUrl } } : { request: { method: 'emailLink', email, link: link as string } };
}

/** The `auth/consent` request an ask carries, or why it is refused before the host is asked. */
export function parseConsentRequest(args: readonly JsonValue[]): { request: HostConsentRequest } | { error: string } {
  const [request] = args;
  if (args.length !== 1 || !isJsonObject(request)) return { error: 'auth/consent takes one request object' };
  for (const field of Object.keys(request)) {
    if (field !== 'authorizeUrl') return { error: `auth/consent: ${field} is not a field of the request` };
  }
  const authorizeUrl = request.authorizeUrl;
  return typeof authorizeUrl === 'string' && authorizeUrl !== '' ? { request: { authorizeUrl } } : { error: 'auth/consent: authorizeUrl must be one non-empty text' };
}

/** The `code` and `state` query params of a consent's final redirect URL, read as they are; a redirect without both is a denial. */
export function consentFromRedirect(redirectUrl: string): HostConsentAnswer {
  let params: URLSearchParams;
  try {
    params = new URL(redirectUrl).searchParams;
  } catch {
    throw new HostAskError('invalid', 'the consent redirect is not a URL');
  }
  const code = params.get('code');
  const state = params.get('state');
  if (code === null || code === '' || state === null || state === '') throw new HostAskError('denied', 'the consent redirect carried no code and state');
  return { code, state };
}

async function performConsent(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const parsed = parseConsentRequest(args);
  if ('error' in parsed) return { error: parsed.error, kind: 'invalid' };
  if (actions?.consent === undefined) return { unprovided: 'auth/consent' };
  try {
    const { code, state } = await actions.consent(parsed.request);
    return { ok: { code, state } };
  } catch (error) {
    if (error instanceof HostAskError) return { error: error.message, kind: error.kind };
    return { error: error instanceof Error ? error.message : String(error), kind: 'unavailable' };
  }
}

function hostFailure(error: Error | string): { error: string; kind: HostAskFailureKind } {
  if (error instanceof HostAskError) return { error: error.message, kind: error.kind };
  return { error: error instanceof Error ? error.message : error, kind: 'unavailable' };
}

async function performAudioSchedule(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const parsed = parseAudioScheduleCommands(args);
  if ('error' in parsed) return { error: parsed.error, kind: 'invalid' };
  if (actions?.audioSchedule === undefined) return { unprovided: 'audio/schedule' };
  try {
    await actions.audioSchedule(parsed.commands);
    return { ok: {} };
  } catch (error) {
    return hostFailure(error instanceof Error ? error : String(error));
  }
}

function parseFilePickerRequest(args: readonly JsonValue[]): { request: FilePickerRequest } | { error: string } {
  const [options] = args;
  if (args.length > 1) return { error: 'browser/open-file-picker takes at most one options object' };
  if (options === undefined || options === null) return { request: { multiple: false, accept: '' } };
  if (!isJsonObject(options)) return { error: 'browser/open-file-picker: options is an object { multiple?, accept? }' };
  const { multiple, accept } = options;
  if (multiple !== undefined && multiple !== null && typeof multiple !== 'boolean') return { error: 'browser/open-file-picker: multiple is true or false' };
  if (accept !== undefined && accept !== null && typeof accept !== 'string') return { error: 'browser/open-file-picker: accept is one text of types, such as "image/*"' };
  return { request: { multiple: multiple === true, accept: typeof accept === 'string' ? accept : '' } };
}

/** `browser/open-file-picker`: the files the OS picker answered, as `{ result: { files } }`. */
async function performOpenFilePicker(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const parsed = parseFilePickerRequest(args);
  if ('error' in parsed) return { error: parsed.error, kind: 'invalid' };
  if (actions?.openFilePicker === undefined) return { unprovided: 'browser/open-file-picker' };
  try {
    const picked = await actions.openFilePicker(parsed.request);
    const files: JsonValue[] = picked.map(({ name, size, type, lastModified, content }) => ({ name, size, type, lastModified, content }));
    return { ok: { result: { files } } };
  } catch (error) {
    return hostFailure(error instanceof Error ? error : String(error));
  }
}

/** `browser/push-subscribe`: this device's subscription, flat on the success payload. */
async function performPushSubscribe(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  if (args.length !== 0) return { error: 'browser/push-subscribe takes no arguments', kind: 'invalid' };
  if (actions?.pushSubscribe === undefined) return { unprovided: 'browser/push-subscribe' };
  try {
    const subscription = await actions.pushSubscribe();
    return { ok: subscription.kind === 'webpush' ? { kind: 'webpush', endpoint: subscription.endpoint, p256dh: subscription.p256dh, auth: subscription.auth } : { kind: subscription.kind, token: subscription.token } };
  } catch (error) {
    return hostFailure(error instanceof Error ? error : String(error));
  }
}

async function performAudioClock(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  if (args.length !== 0) return { error: 'audio/clock takes no arguments', kind: 'invalid' };
  if (actions?.audioClock === undefined) return { unprovided: 'audio/clock' };
  try {
    const { audio, wall } = await actions.audioClock();
    return { ok: { audio, wall } };
  } catch (error) {
    return hostFailure(error instanceof Error ? error : String(error));
  }
}

/** The answer of one host ask whose completion the host returns: `auth/sign-in` through the host's sign-in, `auth/consent` through its consent, any other op as it is performed (an empty success). */
/**
 * `program/host-ask`: a guest's client ask this viewer relays (EXEC-ENDPOINT-3a). The host answers the inner ask as if this
 * viewer had asked it and writes the outcome as text, which the guest's opener returns into the guest; the kernel checked
 * the ask before handing it here.
 */
async function performRelayedAsk(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const [text] = args;
  if (args.length !== 1 || typeof text !== 'string') return { error: 'program/host-ask takes the ask text a guest wrote', kind: 'invalid' };
  let ask: JsonValue;
  try {
    ask = JSON.parse(text);
  } catch {
    return { error: 'program/host-ask: the ask is not one a guest wrote', kind: 'invalid' };
  }
  if (!isJsonObject(ask) || typeof ask.op !== 'string' || ask.op === 'program/host-ask') return { error: 'program/host-ask: the ask is not one a guest wrote', kind: 'invalid' };
  const outcome = await performHostAnswer(actions, ask.op, Array.isArray(ask.args) ? ask.args : []);
  const answer: JsonObject = 'ok' in outcome ? { ok: outcome.ok } : 'unprovided' in outcome ? { unprovided: outcome.unprovided } : 'cancelled' in outcome ? { cancelled: true } : { error: outcome.error, kind: outcome.kind };
  return { ok: { answer: JSON.stringify(answer) } };
}

/** `browser/clipboard-read` and `browser/clipboard-write`: the clipboard's text, as `{ result: { text } }` (a write echoes what it wrote). */
async function performClipboard(actions: KernelHostActions | undefined, op: 'browser/clipboard-read' | 'browser/clipboard-write', args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const [text] = args;
  if (op === 'browser/clipboard-read' && args.length !== 0) return { error: 'browser/clipboard-read takes no arguments', kind: 'invalid' };
  if (op === 'browser/clipboard-write' && (args.length !== 1 || typeof text !== 'string')) return { error: 'browser/clipboard-write takes the text to write', kind: 'invalid' };
  try {
    if (op === 'browser/clipboard-read') {
      if (actions?.clipboardRead === undefined) return { unprovided: op };
      return { ok: { result: { text: await actions.clipboardRead() } } };
    }
    if (actions?.clipboardWrite === undefined || typeof text !== 'string') return { unprovided: op };
    await actions.clipboardWrite(text);
    return { ok: { result: { text } } };
  } catch (error) {
    return hostFailure(error instanceof Error ? error : String(error));
  }
}

function parseGeolocationRequest(args: readonly JsonValue[]): { request: GeolocationRequest } | { error: string } {
  const [options] = args;
  if (args.length > 1) return { error: 'browser/geolocation-current takes at most one options object' };
  if (options === undefined || options === null) return { request: { enableHighAccuracy: false, timeout: null, maximumAge: null } };
  if (!isJsonObject(options)) return { error: 'browser/geolocation-current: options is an object { enableHighAccuracy?, timeout?, maximumAge? }' };
  const { enableHighAccuracy, timeout, maximumAge } = options;
  if (enableHighAccuracy !== undefined && enableHighAccuracy !== null && typeof enableHighAccuracy !== 'boolean') return { error: 'browser/geolocation-current: enableHighAccuracy is true or false' };
  for (const [name, value] of [['timeout', timeout], ['maximumAge', maximumAge]] as const) {
    if (value !== undefined && value !== null && !(isFiniteNumber(value) && value >= 0)) return { error: `browser/geolocation-current: ${name} is a number of milliseconds` };
  }
  return { request: { enableHighAccuracy: enableHighAccuracy === true, timeout: isFiniteNumber(timeout) ? timeout : null, maximumAge: isFiniteNumber(maximumAge) ? maximumAge : null } };
}

/** `browser/geolocation-current`: the device position, as `{ result: { latitude, longitude, accuracy } }`. */
async function performGeolocation(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const parsed = parseGeolocationRequest(args);
  if ('error' in parsed) return { error: parsed.error, kind: 'invalid' };
  if (actions?.geolocation === undefined) return { unprovided: 'browser/geolocation-current' };
  try {
    const { latitude, longitude, accuracy } = await actions.geolocation(parsed.request);
    return { ok: { result: { latitude, longitude, accuracy } } };
  } catch (error) {
    return hostFailure(error instanceof Error ? error : String(error));
  }
}

function parseFacing(op: string, value: JsonValue | undefined): CameraFacing | { error: string } {
  return value === 'user' || value === 'environment' ? value : { error: `${op}: facing is "user" or "environment"` };
}

/** `browser/camera-capture`: one photo, flat as `{ dataUrl, mime, width, height }`. */
async function performCameraCapture(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const [options] = args;
  if (args.length !== 1 || !isJsonObject(options)) return { error: 'browser/camera-capture takes one options object { facing }', kind: 'invalid' };
  const facing = parseFacing('browser/camera-capture', options.facing);
  if (typeof facing === 'object') return { error: facing.error, kind: 'invalid' };
  if (actions?.cameraCapture === undefined) return { unprovided: 'browser/camera-capture' };
  try {
    const { dataUrl, mime, width, height } = await actions.cameraCapture({ facing });
    return { ok: { dataUrl, mime, width, height } };
  } catch (error) {
    if (error instanceof HostAskError && error.kind === 'cancelled') return { cancelled: true };
    return hostFailure(error instanceof Error ? error : String(error));
  }
}

/** `browser/scan-code`: one code read from the camera, flat as `{ text, format }`. */
async function performScanCode(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const [options] = args;
  if (args.length !== 1 || !isJsonObject(options)) return { error: 'browser/scan-code takes one options object { facing, formats }', kind: 'invalid' };
  const facing = parseFacing('browser/scan-code', options.facing);
  if (typeof facing === 'object') return { error: facing.error, kind: 'invalid' };
  const { formats } = options;
  if (!Array.isArray(formats) || !formats.every((format): format is string => typeof format === 'string')) return { error: 'browser/scan-code: formats is a list of format names', kind: 'invalid' };
  if (actions?.scanCode === undefined) return { unprovided: 'browser/scan-code' };
  try {
    const { text, format } = await actions.scanCode({ facing, formats });
    return { ok: { text, format } };
  } catch (error) {
    if (error instanceof HostAskError && error.kind === 'cancelled') return { cancelled: true };
    return hostFailure(error instanceof Error ? error : String(error));
  }
}

/** `browser/beacon`: how the text left, flat as `{ sent, via, status, key }`, the request's key echoed (null when it names none). */
async function performBeacon(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const [url, request] = args;
  if (args.length !== 2 || typeof url !== 'string' || !isJsonObject(request) || typeof request.text !== 'string') return { error: 'browser/beacon takes an absolute url and a request { text, key? }', kind: 'invalid' };
  const { text, key } = request;
  if (key !== undefined && key !== null && typeof key !== 'string') return { error: 'browser/beacon: the request key is text', kind: 'invalid' };
  if (actions?.beacon === undefined) return { unprovided: 'browser/beacon' };
  try {
    const sent = await actions.beacon(url, text);
    return { ok: { sent: true, via: sent.via, status: sent.status, key: typeof key === 'string' ? key : null } };
  } catch (error) {
    return hostFailure(error instanceof Error ? error : String(error));
  }
}

const PAGE_FACT_FIELDS: readonly PageFactField[] =['hostname', 'referrer', 'screenWidth', 'href'];

function performPageFacts(actions: KernelHostActions | undefined, args: readonly JsonValue[]): HostAskOutcome {
  if (actions?.pageFacts === undefined) return { unprovided: 'browser/page-facts' };
  const words = args[0];
  if (!Array.isArray(words)) return { error: 'browser/page-facts: the fields must be a list', kind: 'invalid' };
  const fields = PAGE_FACT_FIELDS.filter((field) => words.includes(field));
  if (fields.length !== words.length) return { error: 'browser/page-facts: the fields must be hostname, referrer, screenWidth or href, each once', kind: 'invalid' };
  const ordered = words.flatMap((word) => fields.filter((field) => field === word));
  const facts = actions.pageFacts(ordered);
  return { ok: { available: facts.available, hostname: facts.hostname, referrer: facts.referrer, screenWidth: facts.screenWidth, href: facts.href } };
}

/** `host/ask`: the answer by contract name, raw I/O only; the kernel checked the payload before the ask and checks the reply after. */
async function performContractAsk(actions: KernelHostActions | undefined, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const [contract, payload] = args;
  if (typeof contract !== 'string' || payload === undefined || payload === null || !isJsonObject(payload)) return { error: 'host/ask takes a contract name and its payload', kind: 'invalid' };
  const answer = actions?.contracts?.[contract];
  if (answer === undefined) return { unprovided: 'host/ask' };
  try {
    return { ok: await answer(payload) };
  } catch (error) {
    return hostFailure(error instanceof Error ? error : String(error));
  }
}

export async function performHostAnswer(actions: KernelHostActions | undefined, op: string, args: readonly JsonValue[]): Promise<HostAskOutcome> {
  if (op === 'program/host-ask') return performRelayedAsk(actions, args);
  if (op === 'host/ask') return performContractAsk(actions, args);
  if (isKvHostOp(op)) return actions?.kv === undefined ? { unprovided: op } : actions.kv(op, args);
  if (op === 'auth/consent') return performConsent(actions, args);
  if (op === 'audio/schedule') return performAudioSchedule(actions, args);
  if (op === 'audio/clock') return performAudioClock(actions, args);
  if (op === 'browser/read-file') return kernelEvaluator().readPickedFile(args);
  if (op === 'browser/open-file-picker') return performOpenFilePicker(actions, args);
  if (op === 'browser/push-subscribe') return performPushSubscribe(actions, args);
  if (op === 'browser/page-facts') return performPageFacts(actions, args);
  if (op === 'browser/clipboard-read' || op === 'browser/clipboard-write') return performClipboard(actions, op, args);
  if (op === 'browser/geolocation-current') return performGeolocation(actions, args);
  if (op === 'browser/camera-capture') return performCameraCapture(actions, args);
  if (op === 'browser/scan-code') return performScanCode(actions, args);
  if (op === 'browser/beacon') return performBeacon(actions, args);
  if (op === 'os/fetch') return actions?.osFetch === undefined ? { unprovided: 'os/fetch' } : actions.osFetch(args);
  if (op !== 'auth/sign-in') {
    const outcome = await performHostAsk(actions, op, args);
    if ('ok' in outcome) return { ok: {} };
    return 'unprovided' in outcome ? { unprovided: op } : { error: outcome.error, kind: 'unavailable' };
  }
  const parsed = parseSignInRequest(args);
  if ('error' in parsed) return { error: parsed.error, kind: 'invalid' };
  if (actions?.signIn === undefined) return { unprovided: 'auth/sign-in' };
  try {
    const answer = await actions.signIn(parsed.request);
    const fields: JsonObject = {};
    if ('sent' in answer) fields.sent = true;
    else {
      fields.uid = answer.uid;
      if (answer.email !== undefined) fields.email = answer.email;
      if (answer.displayName !== undefined) fields.displayName = answer.displayName;
      if (answer.idToken !== undefined) fields.idToken = answer.idToken;
    }
    return { ok: fields };
  } catch (error) {
    if (error instanceof HostAskError) return { error: error.message, kind: error.kind };
    return { error: error instanceof Error ? error.message : String(error), kind: 'unavailable' };
  }
}

async function hostAction(
  ports: KernelHostPorts,
  request: Extract<IoRequestWire, { kind: 'substrate' }>,
): Promise<IoAnswerWire> {
  const outcome = await performHostAsk(ports.hostActions, request.op, request.args);
  if ('unprovided' in outcome) return UNPROVIDED;
  return 'error' in outcome
    ? unavailableAnswer(outcome.error)
    : { kind: 'substrate', result: { ok: null } };
}

/** A port this host does not provide: the kernel renders the refusal from its one table (`hosts::unprovided`). */
const UNPROVIDED: IoAnswerWire = { kind: 'unprovided' };

/** A failure the kernel found no host to ask for: typed `unavailable`, as a host's own refusal of an ask is (EXEC-STEP-7, EXEC-DIST-13). */
function unavailableAnswer(message: string): IoAnswerWire {
  return { kind: 'substrate', result: { error: { message, errors: [{ kind: 'unavailable', message }] } } };
}

async function substrateInPlace(
  ports: KernelHostPorts,
  request: Extract<IoRequestWire, { kind: 'substrate' }>,
  scope: KernelAnswerScope,
): Promise<IoAnswerWire> {
  if (request.op === 'auth/sign-in' || request.op === 'auth/consent') return UNPROVIDED;
  if (request.op.startsWith('audio/') || request.op === 'auth/sign-out') return hostAction(ports, request);
  if (request.op === 'program/live') return { kind: 'substrate', result: { error: { message: 'program/live streams to its onMessage route: give it a key and an onMessage route', errors: [] } } };
  const handler = ports.programEffect();
  const failure = (message: string, errors: JsonValue[] = []): IoAnswerWire => {
    const detail: SubstrateFailureWire = { message, errors };
    return { kind: 'substrate', result: { error: detail } };
  };
  if (request.op === 'program/dispatch' || request.op === 'program/inputs' || request.op === 'program/resolve-rows') {
    const lent = ports.servicePorts({ orbital: scope.orbital, trait: '' }, undefined, () => {});
    try {
      const delivered = await deliverAgentAsk(request.op, request.args, lent, ports, scope);
      if (delivered.ok) return { kind: 'substrate', result: { ok: delivered.result } };
      return failure(delivered.error, delivered.errors ?? []);
    } catch (error) {
      return failure(error instanceof Error ? error.message : String(error));
    }
  }
  if (handler === undefined || !isProgramEffect(request.op)) return UNPROVIDED;
  try {
    const outcome = await handler(request.op, request.args, undefined);
    if (outcome.ok) return { kind: 'substrate', result: { ok: programDocumentJson(outcome.result) } };
    return failure(outcome.error, (outcome.errors ?? []).map((issue) => issuePayload(issue)));
  } catch (error) {
    return failure(error instanceof Error ? error.message : String(error));
  }
}

type Delivered = { ok: true; result: JsonValue } | { ok: false; error: string; errors?: JsonValue[] };

/** An empty text, record or list in an event request is absent, as the HTTP routes read it. */
function present(value: JsonValue | undefined): value is JsonValue {
  if (value === undefined || value === null || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  if (isJsonObject(value)) return Object.keys(value).length > 0;
  return true;
}

/**
 * The asks the kernel plans for `program/dispatch` and `program/inputs` (EXEC-AGENT-1), delivered raw: a
 * declared input, an event request, or the trace. The kernel checks and shapes; the host only delivers.
 */
async function deliverAgentAsk(op: 'program/dispatch' | 'program/inputs' | 'program/resolve-rows', args: readonly JsonValue[], host: ServiceHostPorts, ports: Pick<KernelHostPorts, 'parseEventRequest'>, scope: KernelAnswerScope): Promise<Delivered> {
  const [first, second, third] = args;
  const { originClientId: clientId, flight } = scope;
  const askedUnder = flight !== undefined ? { askedUnder: flight } : {};
  if (op === 'program/resolve-rows') {
    if (args.length !== 2 || first === undefined || second === undefined) return { ok: false, error: 'program/resolve-rows: the host is asked for a row-set reference and the viewer slot, which is null: a program names no viewer' };
    const reference = RowSetRefSchema.safeParse(first);
    if (!reference.success) {
      const error = `program/resolve-rows: not a row-set reference: ${reference.error.message}`;
      return { ok: false, error, errors: [{ code: 'INVALID_REQUEST', message: error, status: 400 }] };
    }
    if (second !== null) return { ok: false, error: 'program/resolve-rows: rows resolve for the requesting session\'s identity (EXEC-IDENTITY-1); a program names no viewer, so the viewer argument is null' };
    if (host.resolveRows === undefined) return { ok: false, error: 'program/resolve-rows: this host resolves no row sets' };
    const page = await host.resolveRows(reference.data, clientId);
    return { ok: true, result: toPayloadValue(page) };
  }
  if (op === 'program/inputs') {
    const steps = args.length === 1 && isJsonObject(first) ? first['trace'] : undefined;
    if (typeof steps !== 'number') return { ok: false, error: 'program/inputs: the host is asked for { trace } only' };
    if (host.trace === undefined) return { ok: false, error: 'program/inputs: this host keeps no dispatch trace' };
    return { ok: true, result: host.trace(steps) };
  }
  if (typeof first !== 'string' || second === undefined || !isJsonObject(second)) return { ok: false, error: 'program/dispatch: the host is asked for a qualified address and a payload record' };
  const payload = second;
  if (isJsonObject(third)) {
    if (host.dispatchRequest === undefined) return { ok: false, error: 'program/dispatch: this host does not serve event requests' };
    for (const flag of ['wire', 'stream', 'framed', 'input', 'client']) {
      const stated = third[flag];
      if (stated !== undefined && stated !== null && typeof stated !== 'boolean') {
        const error = `program/dispatch: the ${flag} option is a boolean`;
        return { ok: false, error, errors: [{ code: 'INVALID_REQUEST', message: error, status: 400 }] };
      }
    }
    const stream = third['stream'] === true;
    if (stream && host.supportsDispatchStream !== true) return { ok: false, error: 'program/dispatch: this host does not answer stream items' };
    const parse = ports.parseEventRequest;
    if (parse === undefined) return { ok: false, error: 'program/dispatch: this host has no kernel to parse an event request' };
    const parsed = parse(payload, third);
    if ('error' in parsed) return { ok: false, error: parsed.error, errors: [{ code: 'INVALID_REQUEST', message: parsed.error, status: 400 }] };
    const orbital = third['orbital'];
    if (typeof orbital !== 'string' || orbital === '') {
      const error = 'program/dispatch: an event request names its orbital';
      return { ok: false, error, errors: [{ code: 'INVALID_REQUEST', message: error, status: 400 }] };
    }
    const client = typeof third['client'] === 'boolean' ? third['client'] : undefined;
    const answered = await host.dispatchRequest(orbital, { ...parsed.ok, ...askedUnder }, third['input'] === true, stream, third['wire'] === true, client);
    if (!answered.ok) return { ok: false, error: answered.error, errors: [{ code: answered.code, message: answered.error, status: answered.status }] };
    if (!stream) return { ok: true, result: answered.response };
    if (answered.streamItems === undefined) return { ok: false, error: 'program/dispatch: this host does not answer stream items' };
    return { ok: true, result: { ...answered.response, items: answered.streamItems } };
  }
  const event = first.lastIndexOf('.');
  const trait = first.lastIndexOf('.', event - 1);
  if (event < 0 || trait < 0) return { ok: false, error: `program/dispatch: '${first}' is not a qualified address` };
  const response = await host.dispatchInput(first.slice(0, trait), { targetTrait: first.slice(trait + 1, event), event: first.slice(event + 1), payload, ...askedUnder, ...(clientId !== undefined ? { clientId } : {}) });
  return { ok: true, result: response };
}

const SECRET_PORTS_UNAVAILABLE = 'SECRET_PORTS_UNAVAILABLE: this host was given no secret ports';

/** `prompt` / `embed`: the host's on-device model or embedder; keyed, a `cancel-call` aborts the ask and a late reply is dropped. */
async function onDeviceModel(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'prompt' | 'embed' }>, scope: KernelAnswerScope): Promise<IoAnswerWire> {
  const { key } = request;
  const ask = async (signal?: AbortSignal): Promise<IoAnswerWire> =>
    request.kind === 'prompt'
      ? { kind: 'prompt', result: { ok: await promptOnDevice(ports.onDevice, request.text, request.schema, key ?? null, signal) } }
      : { kind: 'embed', result: { ok: await embedOnDevice(ports.onDevice, request.texts, key ?? null, signal) } };
  if (key !== undefined && ports.inFlightCalls.inFlight(key)) {
    const error = { kind: 'failed' as const, message: `key ${key} already has a completion pending` };
    return request.kind === 'prompt' ? { kind: 'prompt', result: { error } } : { kind: 'embed', result: { error } };
  }
  const run = async (): Promise<IoAnswerWire> => {
    if (key === undefined) return ask();
    const outcome = await ports.inFlightCalls.run(key, (signal) => untilAborted(signal, ask(signal)));
    return outcome.cancelled ? { kind: 'serviceCancelled' } : outcome.value;
  };
  try {
    return await run();
  } catch (error) {
    const failure = error instanceof OnDeviceModelFailure ? { kind: error.kind, message: error.message } : { kind: 'failed' as const, message: failureMessage(error) };
    return request.kind === 'prompt' ? { kind: 'prompt', result: { error: failure } } : { kind: 'embed', result: { error: failure } };
  }
}

/**
 * `tab`: one raw ask of a `browser/tab-*` effect handed to the host's tab port, which performs it and holds no
 * decision. Keyed, a `cancel-call` aborts the ask and a late reply is dropped. A watch's elements are dispatched to the
 * declared input its ask names, as the session's identity the kernel holds.
 */
async function tab(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'tab' }>, scope: KernelAnswerScope): Promise<IoAnswerWire> {
  const { ask, key } = request;
  const port = ports.tabs;
  if (port === undefined) return UNPROVIDED;
  if (key !== undefined && ports.inFlightCalls.inFlight(key)) {
    return { kind: 'tab', result: { error: { kind: 'failed', message: `key ${key} already has a completion pending` } } };
  }
  const deliver = (payload: EventPayload): void => {
    if (ask.kind !== 'watch') return;
    const target = ask.deliver;
    const lent = ports.servicePorts({ orbital: target.orbital, trait: target.trait }, undefined, () => {});
    const clientId = scope.originClientId;
    void lent.dispatchInput(target.orbital, { targetTrait: target.trait, event: target.event, payload, ...(clientId !== undefined ? { clientId } : {}) });
  };
  const perform = async (signal?: AbortSignal): Promise<IoAnswerWire> => {
    try {
      return { kind: 'tab', result: { ok: await port.perform(ask, { ...(signal !== undefined ? { signal } : {}), deliver }) } };
    } catch (error) {
      if (error instanceof TabHostFailure) return { kind: 'tab', result: { error: { kind: error.kind, message: error.message } } };
      return { kind: 'tab', result: { error: { kind: 'failed', message: failureMessage(error) } } };
    }
  };
  const run = async (): Promise<IoAnswerWire> => {
    if (key === undefined) return perform();
    const outcome = await ports.inFlightCalls.run(key, (signal) => untilAborted(signal, perform(signal)));
    return outcome.cancelled ? { kind: 'serviceCancelled' } : outcome.value;
  };
  return run();
}

/** `pageFacts`: the requested facts read from the page this host runs in; no window or document is `available: false`. */
async function pageFacts(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'pageFacts' }>): Promise<IoAnswerWire> {
  return { kind: 'pageFacts', result: await settle(async () => ports.pageFacts?.(request.fields) ?? { available: false, hostname: '', referrer: '', screenWidth: null, href: '' }) };
}

/**
 * A deferred raw `os` outcome that belongs to a TLS operation the kernel parked (EXEC-HTTP-7) is finished in the kernel:
 * it decrypts or encrypts the raw outcome and, while it needs more raw bytes, asks the host's `os` port for them. Any
 * other key's outcome is returned as it stands.
 */
export function finishTls(ports: KernelHostPorts, os: OsHostPort, key: string, raw: Settled<JsonValue, OsError>): Promise<Settled<JsonValue, OsError>> {
  return new Promise((resolve) => completeTls(ports, os, key, raw, resolve));
}

/**
 * The same loop, handing the outcome to `finish` in the calling turn whenever the kernel needs no further raw ask
 * (nothing parked, or done at once); only a parked operation's follow-up ask makes it wait (EXEC-QUEUE-10/13).
 */
export function completeTls(ports: KernelHostPorts, os: OsHostPort, key: string, raw: Settled<JsonValue, OsError>, finish: (outcome: Settled<JsonValue, OsError>) => void): void {
  const tls = ports.osTls;
  if (tls === undefined) { finish(raw); return; }
  const step = (outcome: Settled<JsonValue, OsError>, parked: boolean): void => {
    const next = tls.complete(key, outcome);
    if (next === null) { finish(parked ? { error: { kind: 'tls', message: 'the TLS operation vanished' } } : outcome); return; }
    if ('done' in next) { finish(next.done); return; }
    void os.answer(next.ask.op, next.ask.args).then((answered) => step(answered, true));
  };
  step(raw, false);
}

/**
 * `os`: the raw ask handed to the host's `os` port; the grants and every answer shape are the port's. A keyed ask of a
 * completion-deferring op under a declared route is started and answered `serviceDeferred` when the host can run its
 * outcome as a dispatch of its own (EXEC-QUEUE-10); its completion event is the kernel's.
 */
const CANONICAL_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const SEGMENT_ENCODERS: Readonly<Record<string, (value: string) => string>> = {
  base64: (value) => base64Standard(new TextEncoder().encode(value)),
  uri: (value) => encodeURIComponent(value),
  form: (value) => encodeURIComponent(value).replace(/[!'()~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+'),
};

/**
 * An `os/send` whose data operand is a list of `{ bytes, credential, encode?, scope? }` segments becomes one bytes operand here, at
 * the boundary: each segment is its standard base64 `bytes` followed by the value of the credential it names (passed through
 * its `encode`; an empty name is bytes alone). A segment's `scope` is `app` (default) or `user`: a user segment reads the
 * credential of `principal`, the viewer the kernel carried on the ask, and is denied with none. The credential's value is read from the host's secret store and exists only in
 * this call, never in program data, the journal or the answer. Mirrors `resolve_credential_segments` in orbital-core.
 */
async function withCredentialSegments(ports: KernelHostPorts, op: string, args: JsonValue[], principal: string | undefined): Promise<{ args: JsonValue[] } | { error: OsError }> {
  const segments = args[1];
  if (op !== 'os/send' || !Array.isArray(segments)) return { args };
  const parts: Uint8Array[] = [];
  for (const [at, segment] of segments.entries()) {
    const invalid = (what: string): { error: OsError } => ({ error: { kind: 'invalid', message: `${op}: segment ${at + 1} ${what}` } });
    if (!isJsonObject(segment)) return invalid('is not a { bytes, credential } object');
    const text = segment['bytes'];
    const name = segment['credential'];
    if (typeof text !== 'string' || typeof name !== 'string') return invalid('needs a bytes text and a credential name');
    if (!CANONICAL_BASE64.test(text)) return invalid('bytes are not standard base64');
    parts.push(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)));
    const requested = segment['encode'];
    const encoder = requested === undefined ? undefined : typeof requested === 'string' && Object.hasOwn(SEGMENT_ENCODERS, requested) ? SEGMENT_ENCODERS[requested] : null;
    if (encoder === null) return invalid(`encode must be one of ${Object.keys(SEGMENT_ENCODERS).join(', ')}`);
    const requestedScope = segment['scope'];
    if (requestedScope !== undefined && requestedScope !== 'app' && requestedScope !== 'user') return invalid('scope must be one of app, user');
    if (name === '') continue;
    if (requestedScope === 'user' && principal === undefined) return { error: { kind: 'denied', message: `${op}: segment ${at + 1} needs a signed-in viewer` } };
    const store = ports.secretPorts?.secrets;
    if (store === undefined) return { error: { kind: 'denied', message: `${op}: no credential source is configured` } };
    let held: string | undefined | null;
    try {
      held = await store.get(name, requestedScope === 'user' ? principal : undefined);
    } catch (error) {
      return { error: { kind: 'io', message: `${op}: credential ${name}: ${error instanceof Error ? error.message : String(error)}` } };
    }
    if (held === undefined || held === null) return { error: { kind: 'denied', message: `${op}: credential ${name} is not held` } };
    parts.push(new TextEncoder().encode(encoder === undefined ? held : encoder(held)));
  }
  const bytes = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return { args: [args[0] ?? null, base64Standard(bytes), ...args.slice(2)] };
}

async function osAnswer(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'os' }>): Promise<IoAnswerWire> {
  const { os } = ports;
  if (os === undefined) return UNPROVIDED;
  const { op, key, site, orbital: asking } = request;
  const completions = ports.osCompletions;
  const sink = ports.deferCallOutcome(key !== undefined);
  const complete = ports.completionRequest;
  const streaming = key !== undefined && site !== undefined && completions !== undefined && sink !== undefined && complete !== undefined && os.stream !== undefined && completions.streams(op);
  const deferring = !streaming && key !== undefined && site !== undefined && completions !== undefined && sink !== undefined && complete !== undefined && os.defer !== undefined && completions.defers(op);
  const lease = (streaming || deferring) && key !== undefined ? ports.inFlightCalls.reserve(key) : undefined;
  if ((streaming || deferring) && lease === undefined) {
    return { kind: 'os', result: { error: { kind: 'invalid', message: `${op}: key ${key} already has ${streaming ? 'a stream open' : 'a completion pending'}` } } };
  }
  const segmented = await withCredentialSegments(ports, op, request.args, request.principal);
  if ('error' in segmented) {
    lease?.release();
    return { kind: 'os', result: segmented };
  }
  if (lease?.signal.aborted === true) {
    lease.release();
    return { kind: 'serviceCancelled' };
  }
  const { args } = segmented;
  if (lease !== undefined && streaming && key !== undefined && site !== undefined && sink !== undefined && complete !== undefined && os.stream !== undefined) {
    const stop = (): void => { os.cancel?.(key); lease.release(); };
    lease.signal.addEventListener('abort', stop, { once: true });
    const deliver = (made: DeferredCallOutcome | null): boolean => {
      if (made === null || lease.signal.aborted) return false;
      sink(made);
      return true;
    };
    const started = await os.stream(op, args, key, site, (value) => deliver(complete({ kind: 'message', site, key, value })), (error) => {
      lease.release();
      lease.signal.removeEventListener('abort', stop);
      if (!deliver(complete({ kind: 'os', site, key, outcome: { error } })) && !lease.signal.aborted) ports.endKeyedAsk?.(site, key);
    }, (final) => {
      lease.release();
      lease.signal.removeEventListener('abort', stop);
      if (final === null || !deliver(complete({ kind: 'os', site, key, outcome: final }))) {
        if (!lease.signal.aborted) ports.endKeyedAsk?.(site, key);
      }
    }, asking);
    if ('error' in started) { lease.release(); lease.signal.removeEventListener('abort', stop); }
    return { kind: 'os', result: started };
  }
  if (lease !== undefined && deferring && key !== undefined && site !== undefined && sink !== undefined && complete !== undefined && os.defer !== undefined) {
    const cancel = (): void => { os.cancel?.(key); lease.release(); };
    lease.signal.addEventListener('abort', cancel, { once: true });
    const finish = (outcome: Settled<JsonValue, OsError>): void => {
      lease.release();
      lease.signal.removeEventListener('abort', cancel);
      if (lease.signal.aborted) return;
      const made = complete({ kind: 'os', site, key, outcome });
      if (made !== null) sink(made);
      else ports.endKeyedAsk?.(site, key);
    };
    const started = os.defer(op, args, key, site, (raw) => {
      completeTls(ports, os, key, raw, finish);
    }, asking);
    if ('error' in started) { lease.release(); lease.signal.removeEventListener('abort', cancel); }
    return 'error' in started ? { kind: 'os', result: started } : { kind: 'serviceDeferred' };
  }
  return { kind: 'os', result: await os.answer(op, args, asking) };
}

/**
 * `gpu`: an ask the kernel holds for the GPU answerer installed in it. The host passes the ticket back and never sees the
 * arguments or the answer. A deferred completion runs as a dispatch of its own through the follow-on sink, naming the
 * payload the kernel holds; a cancelled key's completion is dropped.
 */
async function heldGpuAnswer(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'gpu' }>): Promise<IoAnswerWire> {
  const held = ports.heldGpu;
  if (held === undefined) return { kind: 'os', result: { error: { kind: 'unsupported', message: `${request.op}: this host installed no gpu answerer` } } };
  const { key } = request;
  const lease = key === undefined ? undefined : ports.inFlightCalls.reserve(key);
  if (key !== undefined && lease === undefined) {
    return { kind: 'os', result: { error: { kind: 'invalid', message: `${request.op}: key ${key} already has a completion pending` } } };
  }
  const answer = await held.answer(request.ticket, (completion) => {
    const aborted = lease?.signal.aborted === true;
    lease?.release();
    if (completion === null) return;
    const sink = ports.deferCallOutcome(true);
    if (aborted || sink === undefined) {
      if (completion.request.heldPayload !== undefined) held.drop(completion.request.heldPayload);
      return;
    }
    sink(completion);
  });
  if (answer.kind !== 'serviceDeferred') lease?.release();
  return answer;
}

async function secret(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'secret' }>): Promise<IoAnswerWire> {
  const store = ports.secretPorts?.secrets;
  if (store === undefined) return { kind: 'secret', result: { error: SECRET_PORTS_UNAVAILABLE } };
  return { kind: 'secret', result: await settle(async () => (await store.get(request.name, request.principal)) ?? null) };
}

async function secretSet(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'secretSet' }>): Promise<IoAnswerWire> {
  const store = ports.secretPorts?.secrets;
  if (store === undefined) return { kind: 'secretSet', result: { error: SECRET_PORTS_UNAVAILABLE } };
  return { kind: 'secretSet', result: await settle(async () => {
    await store.set(request.name, request.value, request.ttlMs, request.principal);
    return null;
  }) };
}

async function secretRotate(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'secretRotate' }>): Promise<IoAnswerWire> {
  const store = ports.secretPorts?.secrets;
  if (store === undefined) return { kind: 'secretRotate', result: { error: SECRET_PORTS_UNAVAILABLE } };
  const rotate = store.rotate;
  if (rotate === undefined) return { kind: 'secretRotate', result: { error: 'this host keeps no rotatable credentials' } };
  return { kind: 'secretRotate', result: await settle(async () => {
    await rotate.call(store, request.name, request.value, request.principal);
    return null;
  }) };
}

/** `random`: CSPRNG bytes (the ports' source, else the platform's), as standard base64. */
function random(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'random' }>): IoAnswerWire {
  const source = ports.secretPorts?.random ?? systemRandom;
  try {
    return { kind: 'random', result: { ok: base64Standard(source(request.bytes)) } };
  } catch (error) {
    return { kind: 'random', result: { error: failureMessage(error) } };
  }
}

async function credentialStatus(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'credentialStatus' }>): Promise<IoAnswerWire> {
  const store = ports.secretPorts?.secrets;
  if (store === undefined) return { kind: 'credentialStatus', result: { error: SECRET_PORTS_UNAVAILABLE } };
  return { kind: 'credentialStatus', result: await settle(async () => {
    const connected = credentialStatusConnected(await store.get(request.name, request.principal), request.principal);
    const label = connected ? await store.label?.(request.name, request.principal) : undefined;
    return { connected, ...(label !== undefined ? { label } : {}) };
  }) };
}

async function credentialForget(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'credentialForget' }>): Promise<IoAnswerWire> {
  const store = ports.secretPorts?.secrets;
  if (store === undefined) return { kind: 'credentialForget', result: { error: SECRET_PORTS_UNAVAILABLE } };
  return { kind: 'credentialForget', result: await settle(async () => {
    await store.forget(request.name, request.principal);
    return null;
  }) };
}

async function credentialConnect(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'credentialConnect' }>): Promise<IoAnswerWire> {
  const connect = ports.secretPorts?.connect;
  if (connect === undefined) return UNPROVIDED;
  try {
    const result = await connect(request.grant);
    return 'unprovided' in result ? UNPROVIDED : { kind: 'credentialConnect', result };
  } catch (error) {
    return { kind: 'credentialConnect', result: { error: { kind: 'unavailable', message: failureMessage(error) } } };
  }
}

async function credentialEnvTails(ports: KernelHostPorts, request: Extract<IoRequestWire, { kind: 'credentialEnvTails' }>): Promise<IoAnswerWire> {
  const env = ports.secretPorts?.env;
  if (env === undefined) return { kind: 'credentialEnvTails', result: { ok: { kind: 'unsupported' } } };
  return { kind: 'credentialEnvTails', result: await settle(async () => ({ kind: 'held' as const, tails: env(request.names) })) };
}

async function credentialAdmin<T>(ports: KernelHostPorts, work: (port: CredentialAdminPort) => Promise<T>): Promise<Settled<T, string>> {
  const port = ports.secretPorts?.credentials;
  if (port === undefined) return { error: SECRET_PORTS_UNAVAILABLE };
  return settle(() => work(port));
}

function rowData(value: JsonValue): EntityRow {
  if (!isJsonObject(value)) throw new Error('persist: the row is not an object');
  return value;
}

/** A pushed-down query: the adapter runs it where the data lives; a decline leaves nothing read. */
async function queryRows(persistence: PersistenceAdapter, request: Extract<IoRequestWire, { kind: 'queryRows' }>): Promise<IoAnswerWire> {
  const { collection, query, project } = request;
  try {
    if (project === 'ids') {
      if (!persistence.queryIds) return { kind: 'queryUnsupported', reason: 'no-ids-capability' };
      return { kind: 'idPage', result: { ok: await persistence.queryIds(collection, query) } };
    }
    if (!persistence.queryPage) return { kind: 'queryUnsupported', reason: 'no-query-capability' };
    return { kind: 'page', result: { ok: await persistence.queryPage(collection, query) } };
  } catch (error) {
    if (error instanceof QueryDeclinedError) return { kind: 'queryUnsupported', reason: error.reason };
    return { kind: project === 'ids' ? 'idPage' : 'page', result: { error: failureMessage(error) } };
  }
}

/** The store the kernel named for `entityType` in a write ask (P-058 W19b-4): the adapter keys rows by it. */
function storeNamed(collections: { [key in string]: string }, entityType: string): string {
  const store = collections[entityType];
  if (store === undefined) throw new Error(`the row ask names no store for ${entityType}`);
  return store;
}

/** A compare-and-commit of rows the kernel decided (EXEC-STORE-5): the store applies them together or reports a conflict. */
async function commitRows(persistence: PersistenceAdapter, request: Extract<IoRequestWire, { kind: 'commitRows' }>): Promise<IoAnswerWire> {
  if (!persistence.commitRows) return { kind: 'committed', result: { error: 'this store does not commit rows' } };
  try {
    const rows = request.rows.map((row) => ({ ...row, entityType: storeNamed(request.collections, row.entityType) }));
    return { kind: 'committed', result: { ok: await persistence.commitRows(rows) } };
  } catch (error) {
    return { kind: 'committed', result: { error: failureMessage(error) } };
  }
}

export async function writeRows(persistence: PersistenceAdapter, request: Extract<IoRequestWire, { kind: 'writeRows' }>): Promise<IoAnswerWire> {
  try {
    if (!persistence.writeBatch) return { kind: 'writeUnsupported', reason: 'no-write-capability' };
    const batch = { ...request.batch, ops: request.batch.ops.map((op) => ({ ...op, entityType: storeNamed(request.collections, op.entityType) })) };
    return { kind: 'wrote', result: { ok: await persistence.writeBatch(batch) } };
  } catch (error) {
    if (error instanceof WriteDeclinedError) return { kind: 'writeUnsupported', reason: error.reason };
    return { kind: 'wrote', result: { error: failureMessage(error) } };
  }
}

/** Tell the kernel what the adapter pushes down for each entity type, once, before the first dispatch. */
export function declareCapabilities(persistence: PersistenceAdapter, declare: (entityType: string, queryJson: string, writeJson: string) => void, entityTypes: readonly string[]): void {
  for (const entityType of entityTypes) {
    const query = persistence.queryPage ? persistence.queryCapabilities?.(entityType) : undefined;
    const write = persistence.writeWhere || persistence.writeBatch || persistence.commitRows ? persistence.writeCapabilities?.(entityType) : undefined;
    if (query === undefined && write === undefined) continue;
    declare(entityType, JSON.stringify(query ?? null), JSON.stringify(write ?? null));
  }
}

/** Answer one request of the kernel; a thrown adapter error becomes the request's declared failure. */
export async function answerRequest(ports: KernelHostPorts, request: IoRequestWire, scope: KernelAnswerScope): Promise<IoAnswerWire> {
  const { persistence } = ports;
  switch (request.kind) {
    case 'readRow':
      return {
        kind: 'row',
        result: await settle(async () => {
          const row = await persistence.getById(request.collection, request.id);
          return row;
        }),
      };
    case 'listRows':
      return {
        kind: 'rows',
        result: await settle(async () => await persistence.list(request.collection, request.limit)),
      };
    case 'queryRows':
      return queryRows(persistence, request);
    case 'writeRows':
      return writeRows(persistence, request);
    case 'commitRows':
      return commitRows(persistence, request);
    case 'createRow':
      return {
        kind: 'row',
        result: await settle(async () => {
          const data = rowData(request.data);
          const { id } = await persistence.create(request.collection, data);
          const written = await persistence.getById(request.collection, id);
          if (written === null) throw new Error(`created ${request.collection}:${id} but the store does not return it`);
          return written;
        }),
      };
    case 'writeRow':
      return {
        kind: 'row',
        result: await settle(async () => {
          const data = rowData(request.data);
          const existing = await persistence.getById(request.collection, request.id);
          if (existing === null) await persistence.create(request.collection, { ...data, id: request.id });
          else await persistence.update(request.collection, request.id, { ...data, id: request.id });
          const written = await persistence.getById(request.collection, request.id);
          if (written === null) throw new Error(`wrote ${request.collection}:${request.id} but the store does not return it`);
          return written;
        }),
      };
    case 'deleteRow':
      return {
        kind: 'deleted',
        result: await settle(async () => {
          await persistence.delete(request.collection, request.id);
          return null;
        }),
      };
    case 'callService':
      return callService(ports, request, scope);
    case 'cancelCall':
      ports.inFlightCalls.cancel(request.key);
      ports.os?.cancel?.(request.key);
      return { kind: 'cancelled', result: { ok: null } };
    case 'substrate':
      return substrate(ports, request, scope);
    case 'pageFacts':
      return pageFacts(ports, request);
    case 'prompt':
    case 'embed':
      return onDeviceModel(ports, request, scope);
    case 'tab':
      return tab(ports, request, scope);
    case 'secret':
      return secret(ports, request);
    case 'secretSet':
      return secretSet(ports, request);
    case 'secretRotate':
      return secretRotate(ports, request);
    case 'random':
      return random(ports, request);
    case 'os':
      return osAnswer(ports, request);
    case 'gpu':
      return heldGpuAnswer(ports, request);
    case 'clock':
      return { kind: 'clock', result: { ok: (ports.now ?? Date.now)() } };
    case 'sealed':
      return { kind: 'sealed', result: { error: `${request.op}: a sealed operator is answered by the kernel, never by a host` } };
    case 'deliver':
      return { kind: 'deliver', result: { error: { kind: 'down', id: request.envelope.id } } };
    case 'guest':
      return UNPROVIDED;
    case 'credentialStatus':
      return credentialStatus(ports, request);
    case 'credentialForget':
      return credentialForget(ports, request);
    case 'credentialConnect':
      return credentialConnect(ports, request);
    case 'credentialStoreList':
      return { kind: request.kind, result: await credentialAdmin(ports, (port) => port.list()) };
    case 'credentialEnvTails':
      return credentialEnvTails(ports, request);
    case 'credentialStoreRead':
      return { kind: request.kind, result: await credentialAdmin(ports, (port) => port.read(request.name)) };
    case 'credentialStoreWrite':
      return { kind: request.kind, result: await credentialAdmin(ports, async (port) => { await port.write(request.service, request.name, request.value); return null; }) };
    case 'credentialStoreRemove':
      return { kind: request.kind, result: await credentialAdmin(ports, (port) => port.remove(request.name)) };
    case 'credentialStoreRotate':
      return { kind: request.kind, result: await credentialAdmin(ports, (port) => port.rotate()) };
    case 'credentialModeRead':
      return { kind: request.kind, result: await credentialAdmin(ports, (port) => port.mode()) };
    case 'credentialModeWrite':
      return { kind: request.kind, result: await credentialAdmin(ports, (port) => port.setMode(request.mode)) };
  }
}
