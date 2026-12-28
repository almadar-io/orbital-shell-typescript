import { isJsonObject, kernelEvaluator, type EventPayload, type HostAskCompletion, type JsonObject, type JsonValue } from '@almadar/core';
import { createLogger } from '@almadar/logger';
import { HostAskError, performHostAnswer, type HostAskFailureKind, type HostConsentAnswer, type HostConsentRequest, type HostSignInAnswer, type HostSignInRequest, type HostAskOutcome, type KernelHostActions } from '@almadar/shell-runtime/kernel/host';

import { readAudioClock, scheduleAudio } from '../providers/audio-scheduler';
import { browserConsentEnv, consentByPopup } from './consent-popup';
import { pickFiles } from './file-picker';
import { captureCamera, scanCamera } from './camera';
import { cameraContracts } from './camera-recorder';
import { currentPosition, readClipboard, sendBeacon, writeClipboard } from './device-asks';
import { openAudioIn } from './audio-in';
import { answerAudioAsk } from './audio-out';
import { openVideoDecode, type VideoDecodeStream } from './video-decode';
import type { KvHostPort } from '@almadar/shell-browser/kv';
import { readPageFacts } from '@almadar/shell-browser/page-facts';
import { createFetchOsHost } from '@almadar/shell-runtime/kernel/os-fetch-port';
import { OS_ERROR_FAILURE } from '@almadar/core/kernel-wire';

const log = createLogger('almadar:ui:host-actions');

let signOutHost: (() => void | Promise<void>) | undefined;
let signInHost: ((request: HostSignInRequest) => Promise<HostSignInAnswer>) | undefined;
let consentHost: ((request: HostConsentRequest) => Promise<HostConsentAnswer>) | undefined;
let pushHost: KernelHostActions['pushSubscribe'];

/** A kv port's answer as a host ask's outcome: its success payload, or its error with the failure kind the completion reports. */
export function kvHostAction(port: KvHostPort): NonNullable<KernelHostActions['kv']> {
  return async (op, args) => {
    const settled = await port.answer(op, [...args]);
    if ('error' in settled) return { error: settled.error.message, kind: OS_ERROR_FAILURE[settled.error.kind] };
    return isJsonObject(settled.ok) ? { ok: settled.ok } : { error: `${op} answered a non-record`, kind: 'invalid' };
  };
}

/** Install the push subscription `browser/push-subscribe` runs (the shell's, which knows its server's address); the returned function removes it. */
export function registerHostPushSubscribe(host: NonNullable<KernelHostActions['pushSubscribe']>): () => void {
  pushHost = host;
  return () => {
    if (pushHost === host) pushHost = undefined;
  };
}

/** Install the sign-out `auth/sign-out` runs (the host's auth provider); the returned function removes it. */
export function registerHostSignOut(host: () => void | Promise<void>): () => void {
  signOutHost = host;
  return () => {
    if (signOutHost === host) signOutHost = undefined;
  };
}

/** Install the sign-in `auth/sign-in` runs (the host's auth provider); the returned function removes it. */
export function registerHostSignIn(host: (request: HostSignInRequest) => Promise<HostSignInAnswer>): () => void {
  signInHost = host;
  return () => {
    if (signInHost === host) signInHost = undefined;
  };
}

/** Install the consent `auth/consent` runs in place of the popup (a shell with its own authorize window, such as an extension); the returned function removes it. */
export function registerHostConsent(host: (request: HostConsentRequest) => Promise<HostConsentAnswer>): () => void {
  consentHost = host;
  return () => {
    if (consentHost === host) consentHost = undefined;
  };
}

/** What the web shell answers host asks with: its own audio, and the sign-in and sign-out installed above, read per ask. */
const browserFetch = createFetchOsHost((input, init) => fetch(input, init));

/** A client kernel's `os/fetch` host ask run by the browser's fetch: its answer, or its error with the failure kind. */
async function fetchHostAction(args: readonly JsonValue[]): Promise<HostAskOutcome> {
  const settled = await browserFetch.answer('os/fetch', [...args]);
  if ('error' in settled) return { error: settled.error.message, kind: OS_ERROR_FAILURE[settled.error.kind] };
  return isJsonObject(settled.ok) ? { ok: settled.ok } : { error: 'os/fetch answered a non-record', kind: 'invalid' };
}

/** The generic `host/ask` contracts the web answers (EXEC-DIST-13b), by name. */
const webContracts: NonNullable<KernelHostActions['contracts']> = {
  ClipboardWrite: async (payload) => {
    const text = payload['text'];
    if (typeof text !== 'string') throw new HostAskError('invalid', 'ClipboardWrite takes text');
    await writeClipboard(text);
    return { written: true };
  },
  OpenExternalUrl: async (payload) => {
    const url = payload['url'];
    if (typeof url !== 'string') throw new HostAskError('invalid', 'OpenExternalUrl takes a url');
    if (typeof window === 'undefined') throw new HostAskError('unavailable', 'this host has no window');
    const opened = window.open(url, '_blank');
    if (opened) opened.opener = null;
    return { opened: opened !== null };
  },
  ...cameraContracts,
};

export const webHostActions: KernelHostActions = {
  audio: answerAudioAsk,
  pageFacts: readPageFacts,
  osFetch: fetchHostAction,
  get signOut() {
    return signOutHost;
  },
  get signIn() {
    return signInHost;
  },
  audioSchedule: scheduleAudio,
  audioClock: readAudioClock,
  openFilePicker: pickFiles,
  clipboardRead: readClipboard,
  clipboardWrite: writeClipboard,
  contracts: webContracts,
  geolocation: currentPosition,
  cameraCapture: captureCamera,
  scanCode: scanCamera,
  beacon: sendBeacon,
  get pushSubscribe() {
    return pushHost;
  },
  get consent() {
    return consentHost ?? popupConsent();
  },
};

function popupConsent(): KernelHostActions['consent'] {
  return typeof window === 'undefined' ? undefined : consentByPopup(browserConsentEnv(window));
}

/** What a host app hands a preview it embeds (EXEC-DIST-13d). */
export interface EmbeddedPreview {
  signOut?: () => void | Promise<void>;
}

/** An embedded preview holds only what it was handed, none of what its opener installed (EXEC-DIST-13d). */
function askerActions(asker: HostAsker): KernelHostActions {
  if (asker.embedded === null || asker.embedded === undefined) return { ...webHostActions, kv: asker.kv };
  return { ...webHostActions, kv: asker.kv, signOut: asker.embedded.signOut, signIn: undefined, pushSubscribe: undefined, consent: popupConsent() };
}

/** Dispatches one event to a trait: the return of a host ask. */
export type HostAskDispatch = (trait: string, event: string, payload: EventPayload, entityId?: string) => Promise<void>;

/** Tells the client kernel a host ask finished (`ClientIn::HostAsked`): the op and whether the host answered `ok`. What it means is the kernel's call. */
export type HostAskReport = (op: string, succeeded: boolean) => void;

/** A trace stream over the asking kernel's own steps (EXEC-DIST-14); the returned function ends it. */
export type HostTraceSource = (traits: readonly string[], onItem: (item: JsonObject) => void, options: TraceStreamOptions) => () => void;

/** What a trace stream asked to carry beyond its plain items: each dispatch's cost (EXEC-COST-1), its seeds as replay steps (EXEC-DIST-14). */
export interface TraceStreamOptions {
  cost: boolean;
  steps: boolean;
}

/** The streams one kernel's host asks opened, by the key the asking trait gave them; `cancel-call` of a key ends it. A microphone or decoder holds its key from the ask on, before it is open. */
export interface HostStreams {
  trace: Map<string, () => void>;
  audio: Map<string, { stop?: () => void }>;
  video: Map<string, { decoder?: VideoDecodeStream }>;
}

export function hostStreams(): HostStreams {
  return { trace: new Map(), audio: new Map(), video: new Map() };
}

/** What a host ask reaches that belongs to the asking kernel alone. */
export interface HostAsker {
  kv: KernelHostActions['kv'];
  streams: HostStreams;
  /** The preview the asking kernel paints in, when a host app embeds it (`OrbPreviewProps.isolated`). */
  embedded?: EmbeddedPreview | null;
}

function streamTrace(args: readonly JsonValue[], completion: HostAskCompletion, dispatch: HostAskDispatch | undefined, source: HostTraceSource | undefined, streams: HostStreams): void {
  const { key, onMessage, failure, trait } = completion;
  if (key === undefined || onMessage === undefined) return;
  const refuse = (error: string): void => {
    log.error('trace stream refused', { trait, key, error });
    if (failure !== undefined && dispatch !== undefined) void dispatch(trait, failure, { error, key }, completion.entityId);
  };
  const options = args[0];
  const named = options !== undefined && options !== null && isJsonObject(options) ? options['traits'] : undefined;
  const traits = Array.isArray(named) ? named.flatMap((t) => (typeof t === 'string' ? [t] : [])) : [];
  if (traits.length === 0) return refuse('program/live trace: name the traits it observes in `traits`');
  const cost = options !== undefined && options !== null && isJsonObject(options) ? options['cost'] : undefined;
  if (cost !== undefined && cost !== null && typeof cost !== 'boolean') return refuse('program/live trace: cost must be a boolean when supplied');
  const steps = options !== undefined && options !== null && isJsonObject(options) ? options['steps'] : undefined;
  if (steps !== undefined && steps !== null && typeof steps !== 'boolean') return refuse('program/live trace: steps must be a boolean when supplied');
  if (source === undefined || dispatch === undefined) return refuse('program/live trace: this host has no kernel trace to stream');
  if (streams.trace.has(key)) return refuse(`key ${key} already has a stream open`);
  streams.trace.set(key, source(traits, (item) => {
    void dispatch(trait, onMessage, { value: item, key }, completion.entityId).catch((error: Error) => log.error('trace item return failed', { trait, key, error: error.message }));
  }, { cost: cost === true, steps: steps === true }));
}

function streamAudioIn(args: readonly JsonValue[], completion: HostAskCompletion, dispatch: HostAskDispatch | undefined, streams: HostStreams): void {
  const { key, onMessage, trait } = completion;
  const answer = (outcome: { ok: JsonObject } | { error: string; kind: HostAskFailureKind }): void => {
    const returned = kernelEvaluator().hostAskRoute(completion, outcome);
    if (returned !== null && dispatch !== undefined) void dispatch(returned.trait, returned.event, returned.payload, returned.entityId).catch((error: Error) => log.error('audio-in answer failed', { trait, key, error: error.message }));
  };
  if (key === undefined || onMessage === undefined || dispatch === undefined) return answer({ error: 'os/audio-in streams only with a key, an onMessage route and a dispatch', kind: 'invalid' });
  if (streams.audio.has(key)) return answer({ error: `key ${key} already has a microphone open`, kind: 'invalid' });
  const options = args[0];
  const sampleRate = options !== undefined && options !== null && isJsonObject(options) ? options['sampleRate'] : undefined;
  const channels = options !== undefined && options !== null && isJsonObject(options) ? options['channels'] : undefined;
  if (typeof sampleRate !== 'number' || typeof channels !== 'number') return answer({ error: 'os/audio-in needs numeric sampleRate and channels', kind: 'invalid' });
  const device = options !== undefined && options !== null && isJsonObject(options) ? options['device'] : undefined;
  if (device !== undefined && typeof device !== 'string') return answer({ error: 'os/audio-in: device is the name of a microphone', kind: 'invalid' });
  const held: { stop?: () => void } = {};
  streams.audio.set(key, held);
  openAudioIn({ sampleRate, channels, ...(device === undefined ? {} : { device }) }, (data) => {
    void dispatch(trait, onMessage, { data, key }, completion.entityId).catch((error: Error) => log.error('audio-in frame failed', { trait, key, error: error.message }));
  }, () => {
    if (streams.audio.get(key) !== held) return;
    streams.audio.delete(key);
    held.stop?.();
    answer({ error: `${device ?? 'the microphone'} was disconnected`, kind: 'unavailable' });
  }).then(
    (stream) => {
      // Cancelled while opening: the call is over, so the device closes and nothing is answered.
      if (streams.audio.get(key) !== held) return stream.stop();
      held.stop = stream.stop;
      answer({ ok: { rate: stream.rate, channels: stream.channels } });
    },
    (error: Error) => {
      if (streams.audio.get(key) !== held) return;
      streams.audio.delete(key);
      answer({ error: error.message, kind: error instanceof HostAskError ? error.kind : 'unavailable' });
    },
  );
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> | undefined {
  try {
    const binary = atob(text);
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return undefined;
  }
}

function returnOutcome(completion: HostAskCompletion | undefined, dispatch: HostAskDispatch | undefined, outcome: { ok: JsonObject } | { error: string; kind: HostAskFailureKind }): void {
  if (completion === undefined) return;
  const returned = kernelEvaluator().hostAskRoute(completion, outcome);
  if (returned !== null && dispatch !== undefined) void dispatch(returned.trait, returned.event, returned.payload, returned.entityId).catch((error: Error) => log.error('host-ask answer failed', { trait: returned.trait, error: error.message }));
}

function streamVideoDecode(args: readonly JsonValue[], completion: HostAskCompletion, dispatch: HostAskDispatch | undefined, streams: HostStreams): void {
  const { key, onMessage, trait } = completion;
  if (key === undefined || onMessage === undefined || dispatch === undefined) return returnOutcome(completion, dispatch, { error: 'os/video-decode streams only with a key, an onMessage route and a dispatch', kind: 'invalid' });
  if (streams.video.has(key)) return returnOutcome(completion, dispatch, { error: `key ${key} already has a video decoder open`, kind: 'invalid' });
  const config = args[0];
  const description = config !== undefined && config !== null && isJsonObject(config) && typeof config['description'] === 'string' ? fromBase64(config['description']) : undefined;
  if (config === undefined || config === null || !isJsonObject(config) || typeof config['codec'] !== 'string' || description === undefined || typeof config['codedWidth'] !== 'number' || typeof config['codedHeight'] !== 'number') {
    return returnOutcome(completion, dispatch, { error: 'os/video-decode: config is { codec, description, codedWidth, codedHeight }', kind: 'invalid' });
  }
  const held: { decoder?: VideoDecodeStream } = {};
  streams.video.set(key, held);
  openVideoDecode(
    { codec: config['codec'], description, codedWidth: config['codedWidth'], codedHeight: config['codedHeight'] },
    (frame) => { void dispatch(trait, onMessage, { ...frame, key }, completion.entityId).catch((error: Error) => log.error('video frame failed', { trait, key, error: error.message })); },
    (message) => log.error('video decoder error', { trait, key, message }),
  ).then(
    (stream) => {
      if (streams.video.get(key) !== held) return stream.close();
      held.decoder = stream;
      returnOutcome(completion, dispatch, { ok: { width: stream.width, height: stream.height } });
    },
    (error: Error) => {
      if (streams.video.get(key) !== held) return;
      streams.video.delete(key);
      returnOutcome(completion, dispatch, { error: error.message, kind: error instanceof HostAskError ? error.kind : 'unavailable' });
    },
  );
}

function feedVideo(args: readonly JsonValue[], completion: HostAskCompletion | undefined, dispatch: HostAskDispatch | undefined, streams: HostStreams): void {
  const [decoder, sample] = args;
  const stream = typeof decoder === 'string' ? streams.video.get(decoder)?.decoder : undefined;
  if (stream === undefined) return returnOutcome(completion, dispatch, { error: 'os/video-feed: no video decoder is open under that key', kind: 'invalid' });
  const data = sample !== undefined && sample !== null && isJsonObject(sample) && typeof sample['data'] === 'string' ? fromBase64(sample['data']) : undefined;
  if (sample === undefined || sample === null || !isJsonObject(sample) || data === undefined || typeof sample['timestamp'] !== 'number' || typeof sample['key'] !== 'boolean') {
    return returnOutcome(completion, dispatch, { error: 'os/video-feed: the sample is { data, timestamp, key }', kind: 'invalid' });
  }
  stream.feed({ data, timestamp: sample['timestamp'], key: sample['key'] });
  returnOutcome(completion, dispatch, { ok: {} });
}

function cancelKeys(keys: readonly string[], streams: HostStreams): void {
  for (const key of keys) {
    streams.trace.get(key)?.();
    streams.trace.delete(key);
    streams.audio.get(key)?.stop?.();
    streams.audio.delete(key);
    streams.video.get(key)?.decoder?.close();
    streams.video.delete(key);
  }
}

/** Ends every stream a kernel opened: its instance is discarded, so nothing can name their keys again. */
export function closeHostStreams(streams: HostStreams): void {
  cancelKeys([...streams.trace.keys(), ...streams.audio.keys(), ...streams.video.keys()], streams);
}

function cancelStreams(args: readonly JsonValue[], streams: HostStreams): void {
  const named = args[0];
  cancelKeys(typeof named === 'string' ? [named] : Array.isArray(named) ? named.flatMap((k) => (typeof k === 'string' ? [k] : [])) : [], streams);
}

/**
 * Answers one `host-ask` client effect the kernel handed back (`auth/sign-out`, `auth/sign-in`, `auth/consent`, `audio/*`). An ask
 * that declared `emit` routes returns its answer by dispatching the route's event to the asking trait; a refusal of
 * an ask with no route is logged by name. A `program/live` trace ask streams the asking kernel's own steps to its
 * `onMessage` route until a host-asked `cancel-call` names its key (EXEC-DIST-14).
 */
export async function answerHostAsk(op: string, args: readonly JsonValue[], completion: HostAskCompletion | undefined, dispatch: HostAskDispatch | undefined, asker: HostAsker, trace?: HostTraceSource, report?: HostAskReport): Promise<void> {
  const { streams } = asker;
  if (op === 'cancel-call') return cancelStreams(args, streams);
  if (op === 'program/live' && completion?.onMessage !== undefined) return streamTrace(args, completion, dispatch, trace, streams);
  if (op === 'os/audio-in' && completion !== undefined) return streamAudioIn(args, completion, dispatch, streams);
  if (op === 'os/video-decode' && completion !== undefined) return streamVideoDecode(args, completion, dispatch, streams);
  if (op === 'os/video-feed') return feedVideo(args, completion, dispatch, streams);
  const outcome = await performHostAnswer(askerActions(asker), op, args);
  if ('error' in outcome) log.error('host-ask refused', { op, error: outcome.error, kind: outcome.kind });
  report?.(op, 'ok' in outcome);
  if (completion === undefined) return;
  const returned = kernelEvaluator().hostAskRoute(completion, outcome);
  if (returned === null) return;
  if (dispatch === undefined) {
    log.error('host-ask has no dispatch to return its answer to', { op, trait: returned.trait, event: returned.event });
    return;
  }
  await dispatch(returned.trait, returned.event, returned.payload, returned.entityId);
}
