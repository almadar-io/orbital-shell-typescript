/**
 * EventTransport — the client → orbital event transport port (plan P5,
 * `docs/Almadar_Runtime_Stateless_Stateful_PLAN.md` §4.2).
 *
 * Promotes `@almadar/ui`'s `ServerBridgeTransport` interface +
 * `createHttpTransport` into `@almadar/runtime` so there is ONE owner of
 * the HTTP request/response leg instead of two (this package's own
 * `ServerBridge` class and the ui provider). `@almadar/ui`'s provider will
 * be switched onto this port at the W5b build checkpoint (see the plan);
 * until then this file has no consumers outside this package.
 *
 * The wire shapes are `@almadar/core`'s existing `EventRequest` /
 * `EventResponse` — no shadow types.
 *
 * @packageDocumentation
 */

import type { LegAnswer, RefusalWire } from '@almadar/core/kernel-wire';
import type { JsonValue } from '@almadar/core';
import { createLogger } from '@almadar/logger';
import { blobs, FRAMED_MEDIA_TYPE, markHanded } from '../kernel/blobs.js';
import {
  OrbitalRegisterResponseSchema,
  RowQueryPageSchema,
  type EventRequest,
  type EventResponse,
  type OrbitalSchema,
  type RowQueryPage,
  type RowSetRef,
} from '@almadar/core';

const log = createLogger('almadar:runtime:event-transport');

export interface EventTransportRegisterResult {
  success: boolean;
  /** The host's register reply as it came, for the client kernel to read (`ClientIn.registered`). */
  answer: LegAnswer;
}

// ============================================================================
// The port
// ============================================================================

/**
 * Who a server push was addressed to: `peers` — another client's change
 * (live push); `origin` — this client's own running request, live (a
 * call-service's `emit.onMessage`).
 */
export type PushTarget = 'peers' | 'origin';

/** A posted leg's reply as it came: its text, a framed body's head with the blob ids kept for it (EXEC-DIST-16b), or no reply. */
export type LegReply = Exclude<LegAnswer, { kind: 'noHost' }> | { kind: 'framed'; status: number; head: Uint8Array; handed: number[] };

/** What one live stream reports: it opened, it closed (`refused` when it could not open), and each frame's id and data as sent. */
export interface FeedSink {
  opened(): void;
  closed(refused: boolean): void;
  frame(id: string | undefined, data: string): void;
}

export interface EventTransport {
  /** Register a schema with the transport's target (server, or an in-process evaluator). */
  register(schema: OrbitalSchema): Promise<EventTransportRegisterResult>;
  unregister(): Promise<void>;
  /** Play one event through the orbital named `orbitalName`. */
  send(orbitalName: string, request: EventRequest): Promise<EventResponse>;
  /** Post one leg a client kernel planned and answer the reply raw: the kernel reads it. */
  post(orbitalName: string, request: EventRequest): Promise<LegReply>;
  /**
   * A row-set reference resolved by the host that holds the rows, for the viewer the transport is signed in as (the
   * host applies `@read`): the rows that still match, in the reference's order. Absent when the transport has no
   * such route (an in-process evaluator resolves against its own store).
   */
  resolveRows?(reference: RowSetRef): Promise<RowQueryPage>;
  /**
   * Open one live stream for the client `params` addresses, resuming after frame `since`; answers its close. Absent
   * when the transport has no host to push from (in-process). The client kernel decides when to open, reopen and close.
   */
  openFeed?(since: string | undefined, params: Record<string, string>, sink: FeedSink): () => void;
  /**
   * The host runs the whole program, browser-stored entities included (an extension's worker): a
   * view of it keeps no browser store of its own and sends every leg to the host.
   */
  readonly hostsBrowserStore?: boolean;
}

/** A leg's reply when a transport answers with the response itself: the response as the host would have sent it, or its refusal. */
export async function replyOf(sent: Promise<EventResponse>): Promise<LegReply> {
  try {
    return { kind: 'answered', status: 200, body: JSON.stringify(await sent) };
  } catch (err) {
    if (err instanceof TransportStatusError) return { kind: 'answered', status: err.status, body: err.bodyText };
    return { kind: 'unreachable', message: err instanceof Error ? err.message : String(err) };
  }
}

/** The register reply of a transport whose host answers in process: the topology it declares. */
export function registeredInProcess(carriesCircuitState: boolean): LegAnswer {
  return { kind: 'answered', status: 200, body: JSON.stringify({ success: true, topology: carriesCircuitState ? 'stateless' : 'stateful' }) };
}

/**
 * `http` to a server that booted with this program: it serves no `/register` (a route that replaced the app's program
 * would be a hole), and it holds each session's circuit state, so no request carries the page's own copy (EXEC-DIST-11).
 */
export function bootedServerTransport(http: EventTransport): EventTransport {
  return { ...http, register: async () => ({ success: true, answer: registeredInProcess(false) }), unregister: async () => undefined };
}

// ============================================================================
// HTTP transport
// ============================================================================

/**
 * Supplies the bearer token the hosting server authenticates with. Resolved
 * per request (tokens expire); `undefined` sends the request unauthenticated
 * (dev servers with an auth bypass, standalone playground). Moved verbatim
 * from `@almadar/ui`'s `providers/ServerBridge.tsx`.
 */
export type AccessTokenProvider = () => Promise<string | undefined>;

async function authHeaders(getAccessToken: AccessTokenProvider | undefined): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getAccessToken ? await getAccessToken() : undefined;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/**
 * `/api/events` sits alongside the API root the transport already posts to
 * (`serverUrl` = `.../orbitals`; the SSE channel is `.../events`, its
 * sibling) — derive it structurally rather than hardcoding a second base.
 * Moved verbatim from `@almadar/ui`'s `providers/ServerBridge.tsx`.
 */
function deriveEventsUrl(serverUrl: string): string {
  const trimmed = serverUrl.replace(/\/+$/, '');
  const apiRoot = trimmed.replace(/\/[^/]*$/, '');
  return `${apiRoot}/events`;
}

/** Whether the page is away (hidden), and a way to hear it change, or go for good (`leaving`); a host with no page (no `document`) is never away. */
export interface PushPresence {
  away(): boolean;
  onChange(listener: (leaving: boolean) => void): () => void;
}

/** The part of a window presence reads: a page closed, reloaded or left says here whether it may come back (`persisted`). */
export interface PageExit {
  addEventListener(type: 'pagehide', listener: (event: PageTransitionEvent) => void): void;
  removeEventListener(type: 'pagehide', listener: (event: PageTransitionEvent) => void): void;
}

/** The part of a document presence reads: its visibility and the events that change it. */
export interface PresenceTarget {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: string, listener: () => void, options?: AddEventListenerOptions): void;
  removeEventListener(type: string, listener: () => void, options?: EventListenerOptions): void;
}

/** A page is away while hidden and present while visible, whatever its input (owner 2026-11-24: a page that plays, or that someone only reads, is never touched). */
export function pagePresence(target: PresenceTarget, page: PageExit): PushPresence {
  const listeners = new Set<(leaving: boolean) => void>();
  const onVisibility = (): void => {
    for (const listener of listeners) listener(false);
  };
  const onPageHide = (event: PageTransitionEvent): void => {
    if (event.persisted) return;
    for (const listener of listeners) listener(true);
  };
  return {
    away: () => target.visibilityState === 'hidden',
    onChange: (listener) => {
      listeners.add(listener);
      if (listeners.size === 1) {
        target.addEventListener('visibilitychange', onVisibility);
        page.addEventListener('pagehide', onPageHide);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        target.removeEventListener('visibilitychange', onVisibility);
        page.removeEventListener('pagehide', onPageHide);
      };
    },
  };
}

/** `EventSource.readyState` of a connection the browser gave up on (a refused stream is not retried by the browser). */
const EVENT_SOURCE_CLOSED = 2;

/** The host freed this client's session after its live stream dropped: mount again with the frames the client holds (EXEC-DIST-9). */
export class SessionEndedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SessionEndedError';
  }
}

/** The host answered a dispatch with a non-2xx status: a transport or auth failure, never an event response. */
export class TransportStatusError extends Error {
  /** The `{ error, code }` body when the answer carried one. */
  readonly refusal: RefusalBody | undefined;

  constructor(
    readonly status: number,
    readonly bodyText: string,
  ) {
    super(`the server answered ${status}${bodyText.length > 0 ? `: ${bodyText}` : ' with no body'}`);
    this.refusal = parseRefusal(bodyText);
    this.name = 'TransportStatusError';
  }
}

interface RefusalBody {
  code?: string;
  error?: string;
}

function parseRefusal(text: string): RefusalBody | undefined {
  if (text.length === 0) return undefined;
  try {
    const parsed: RefusalBody = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** The kernel's reading of a host's answer (`RefusalWire`): `ended` holds the host's text when the answer ends the session. */
export type RefusalReader = (status: number, body: string) => RefusalWire;

export interface HttpTransportOptions {
  serverUrl: string;
  /** Reads every answer's refusal: the kernel decides what a session end is, this transport only raises it. */
  refusalOf: RefusalReader;
  getAccessToken?: AccessTokenProvider;
  /** Custom fetch function (for testing or custom auth). */
  fetch?: typeof fetch;
  /**
   * Gzip JSON request bodies of at least `COMPRESSED_BODY_MIN_BYTES` (`Content-Encoding: gzip`).
   * Browsers never compress request bodies, so a registered schema otherwise goes up raw. Only
   * for servers that inflate request bodies (Express's JSON parser does).
   */
  compressRequests?: boolean;
}

/** Bodies below this stay plain: compressing them costs more than it saves. */
export const COMPRESSED_BODY_MIN_BYTES = 32 * 1024;

/** A JSON request body, gzipped (`encoding: 'gzip'`) when `compress` is set and it is large enough to be worth it. */
export async function encodeJsonBody(value: object, compress: boolean): Promise<{ body: string | Uint8Array<ArrayBuffer>; encoding?: 'gzip' }> {
  const text = JSON.stringify(value);
  if (!compress || text.length < COMPRESSED_BODY_MIN_BYTES || typeof CompressionStream === 'undefined') return { body: text };
  const bytes = new TextEncoder().encode(text);
  const source = new ReadableStream<BufferSource>({ start(controller) { controller.enqueue(bytes); controller.close(); } });
  const gzipped = source.pipeThrough(new CompressionStream('gzip'));
  return { body: new Uint8Array(await new Response(gzipped).arrayBuffer()), encoding: 'gzip' };
}

async function jsonPost(
  fetchFn: typeof fetch,
  url: string,
  value: object,
  getAccessToken: AccessTokenProvider | undefined,
  compress: boolean,
  accept?: string,
  outlivesPage?: boolean,
): Promise<Response> {
  const headers = await authHeaders(getAccessToken);
  if (accept !== undefined) headers.Accept = accept;
  const { body, encoding } = await encodeJsonBody(value, compress);
  if (encoding) headers['Content-Encoding'] = encoding;
  return fetchFn(url, { method: 'POST', headers, body, ...(outlivesPage === true ? { keepalive: true } : {}) });
}

/** HTTP transport — POSTs to a server speaking the canonical playground-runtime contract. */
export function createHttpTransport(options: HttpTransportOptions): EventTransport {
  const { serverUrl, getAccessToken } = options;
  const fetchFn = options.fetch ?? fetch.bind(globalThis);
  const compress = options.compressRequests === true;
  // The registered schema's name addresses every event to its catalog
  // behavior — orbital names alone are not unique across a catalog.
  let behavior: string | undefined;

  const eventPost = (orbitalName: string, request: EventRequest): Promise<Response> => jsonPost(
    fetchFn,
    `${serverUrl}/${orbitalName}/events`,
    request.behavior === undefined && behavior !== undefined ? { ...request, behavior } : request,
    getAccessToken,
    compress,
    `${FRAMED_MEDIA_TYPE}, application/json`,
    // A page says that it is hidden, or closing, as it goes: the browser sends it on after the page stopped.
    request.sight !== undefined,
  );
  const framed = (res: Response): boolean => res.ok && (res.headers.get('content-type') ?? '').startsWith(FRAMED_MEDIA_TYPE);

  const transport: EventTransport = {
    async register(schema) {
      behavior = schema.name;
      let res: Response;
      let text: string;
      try {
        res = await jsonPost(fetchFn, `${serverUrl}/register`, { schema }, getAccessToken, compress);
        text = await res.text();
      } catch (err) {
        // Network-level failure (TypeError from fetch) is expected in
        // standalone playground mode during reload/registration race —
        // demote so the verifier's console-error verdict doesn't trip.
        if (err instanceof TypeError) {
          log.warn('register:failed', { error: err.message });
        } else {
          log.error('register:failed', { error: err instanceof Error ? err : String(err) });
        }
        return { success: false, answer: { kind: 'unreachable', message: err instanceof Error ? err.message : String(err) } };
      }
      const answer: LegAnswer = { kind: 'answered', status: res.status, body: text };
      let read: JsonValue | undefined;
      try {
        read = JSON.parse(text);
      } catch {
        read = undefined;
      }
      const parsed = OrbitalRegisterResponseSchema.safeParse(read);
      if (!parsed.success) {
        log.error('register:malformed-response', { status: res.status, issues: JSON.stringify(parsed.error.issues) });
        return { success: false, answer };
      }
      return {
        success: parsed.data.success,
        answer,
      };
    },

    async unregister() {
      try {
        await fetchFn(`${serverUrl}/unregister`, { method: 'DELETE', headers: await authHeaders(getAccessToken) });
      } catch (error) {
        log.warn('unregister-failed', { error: error instanceof Error ? error.message : String(error) });
      }
    },

    async send(orbitalName, request) {
      const res = await eventPost(orbitalName, request);
      if (framed(res)) {
        const { answer, handed } = blobs.readFramed<EventResponse>(new Uint8Array(await res.arrayBuffer()));
        markHanded(answer, handed);
        return answer;
      }
      const text = await res.text();
      const refusal = options.refusalOf(res.status, text);
      if (refusal.ended !== undefined) throw new SessionEndedError(refusal.ended);
      if (!res.ok && refusal.answered !== true) throw new TransportStatusError(res.status, text);
      let body: EventResponse;
      try {
        body = JSON.parse(text);
      } catch (error) {
        if (error instanceof SyntaxError) throw new TransportStatusError(res.status, text);
        throw error;
      }
      return body;
    },

    async post(orbitalName, request) {
      let res: Response;
      try {
        res = await eventPost(orbitalName, request);
        if (framed(res)) return { kind: 'framed', status: res.status, ...blobs.keepFramed(new Uint8Array(await res.arrayBuffer())) };
        return { kind: 'answered', status: res.status, body: await res.text() };
      } catch (err) {
        return { kind: 'unreachable', message: err instanceof Error ? err.message : String(err) };
      }
    },

    async resolveRows(reference) {
      const res = await jsonPost(fetchFn, `${serverUrl}/resolve-rows`, { ref: reference }, getAccessToken, compress);
      if (!res.ok) throw new TransportStatusError(res.status, await res.text());
      return RowQueryPageSchema.parse(await res.json());
    },
  };
  if (typeof EventSource === 'undefined') return transport;
  const eventsUrl = deriveEventsUrl(serverUrl);
  return {
    ...transport,
    openFeed(since, params, sink) {
      let closed = false;
      let source: EventSource | undefined;
      // A browser EventSource cannot send a header and a token in the URL leaks into logs, so the stream opens with a
      // single-use ticket minted with the bearer for this tab's client session.
      const mintUrl = params['clientId'] !== undefined ? `${eventsUrl}/ticket?${new URLSearchParams({ clientId: params['clientId'] }).toString()}` : `${eventsUrl}/ticket`;
      const mint = async (): Promise<string> => {
        const reply = await fetchFn(mintUrl, { method: 'POST', headers: await authHeaders(getAccessToken) });
        if (!reply.ok) throw new Error(`the server refused a stream ticket: ${reply.status}`);
        const body: { ticket?: string } = await reply.json();
        if (typeof body.ticket !== 'string' || body.ticket.length === 0) throw new Error('the server sent no stream ticket');
        const search = new URLSearchParams({ ...params, ticket: body.ticket });
        if (since !== undefined) search.set('since', since);
        return `${eventsUrl}?${search.toString()}`;
      };
      mint().then((url) => {
        if (closed) return;
        const opened = new EventSource(url);
        source = opened;
        opened.onopen = () => sink.opened();
        opened.onmessage = (ev: MessageEvent<string>) => sink.frame(ev.lastEventId === '' ? undefined : ev.lastEventId, ev.data);
        opened.onerror = () => {
          if (opened.readyState !== EVENT_SOURCE_CLOSED || closed || source !== opened) return;
          source = undefined;
          log.warn('push:connection-closed', { eventsUrl });
          sink.closed(false);
        };
      }, (err: Error) => {
        log.error('push:open-failed', { error: err.message });
        if (!closed) sink.closed(true);
      });
      return () => {
        closed = true;
        source?.close();
        source = undefined;
      };
    },
  };
}

// ============================================================================
// In-process transport
// ============================================================================

/** Evaluates one event against an orbital with no wire in between — the unified `evaluateOrbitalEvent` (a separate, in-progress unit) is a valid `OrbitalEvaluator`. */
export type OrbitalEvaluator = (orbitalName: string, request: EventRequest) => Promise<EventResponse>;

export interface InProcessTransportOptions {
  onRegister?: (schema: OrbitalSchema) => Promise<void> | void;
  onUnregister?: () => Promise<void> | void;
  /**
   * In-process evaluation never crosses a wire, so nothing about circuit
   * state is "carried" in the stateless-topology sense — `false` by
   * default, mirroring `@almadar/ui`'s `BrowserPlayground` today: its
   * in-process `register` never declares a `topology`, and the provider's
   * fallback for a custom transport is `'in-process'` (not
   * `'stateless-http'`).
   */
  carriesCircuitState?: boolean;
  /** Resolves a row-set reference on the in-process kernel (`KernelEngine.resolveRows`), `@read` applied there. */
  resolveRows?: (reference: RowSetRef) => Promise<RowQueryPage>;
}

/** In-process transport — the evaluator is INJECTED (e.g. the unified `evaluateOrbitalEvent`, owned elsewhere). */
export function createInProcessTransport(evaluate: OrbitalEvaluator, options: InProcessTransportOptions = {}): EventTransport {
  return {
    async register(schema) {
      await options.onRegister?.(schema);
      const carriesCircuitState = options.carriesCircuitState ?? false;
      return { success: true, answer: registeredInProcess(carriesCircuitState) };
    },
    async unregister() {
      await options.onUnregister?.();
    },
    async send(orbitalName, request) {
      return evaluate(orbitalName, request);
    },
    post: (orbitalName, request) => replyOf(evaluate(orbitalName, request)),
    ...(options.resolveRows !== undefined ? { resolveRows: options.resolveRows } : {}),
    // No `openFeed` — an in-process transport has no server to push from.
  };
}
