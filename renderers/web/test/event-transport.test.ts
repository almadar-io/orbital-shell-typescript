/**
 * EventTransport (P5, `docs/Almadar_Runtime_Stateless_Stateful_PLAN.md`
 * §4.2) — the promoted HTTP/in-process transport port. Mirrors
 * `@almadar/ui`'s `providers/ServerBridge.tsx` test coverage
 * (`test/server-bridge-auth.test.tsx`) at the transport-port level, without
 * React.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { noSessionEnd } from '../src/test-support/refusal.js';
import type { EventRequest, EventResponse, OrbitalSchema } from '@almadar/core';
import {
  createHttpTransport,
  createInProcessTransport,
  deriveCarriesCircuitState,
  AWAY_CLOSE_DELAY_MS,
  pagePresence,
  TransportStatusError,
  type PresenceTarget,
  type PushPresence,
} from '@almadar/shell-runtime/client/EventTransport';

const schema: OrbitalSchema = { name: 'Probe', orbitals: [] };

function jsonResponse<T>(body: T, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function headerOf(call: [RequestInfo | URL, RequestInit?], name: string): string | null {
  return new Headers(call[1]?.headers).get(name);
}

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  readyState = 1;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  close(): void {
    this.closed = true;
  }
  emit<T>(data: T, lastEventId = ''): void {
    this.onmessage?.({ data: JSON.stringify(data), lastEventId } as MessageEvent);
  }
}

/** A server that hands out `tkt-1`, `tkt-2`, … to every ticket request. */
function ticketFetch() {
  let issued = 0;
  return vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () =>
    new Response(JSON.stringify({ ticket: `tkt-${++issued}` }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  );
}


describe('deriveCarriesCircuitState', () => {
  it('stateful topology carries no circuit state', () => {
    expect(deriveCarriesCircuitState('stateful')).toBe(false);
  });
  it('stateless topology carries circuit state', () => {
    expect(deriveCarriesCircuitState('stateless')).toBe(true);
  });
  it('absent/undeclared topology defaults to stateless (mirrors ServerBridgeProvider today)', () => {
    expect(deriveCarriesCircuitState(undefined)).toBe(true);
  });
});

describe('createHttpTransport', () => {
  let fetchMock: ReturnType<typeof vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>>;

  beforeEach(() => {
    fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => jsonResponse({ success: true }));
  });

  it('register posts the schema and derives carriesCircuitState from the response topology', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true, topology: 'stateless' }));
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });

    const result = await transport.register(schema);

    expect(result).toEqual({ success: true, carriesCircuitState: true });
    const call = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit?];
    expect(String(call[0])).toBe('https://api.test/api/orbitals/register');
    expect(JSON.parse(String(call[1]?.body))).toEqual({ schema });
  });

  it('a stateful topology derives carriesCircuitState: false', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true, topology: 'stateful' }));
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });

    const result = await transport.register(schema);

    expect(result.carriesCircuitState).toBe(false);
  });

  it('an absent topology (older/unmodified server) defaults carriesCircuitState to true', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }));
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });

    const result = await transport.register(schema);

    expect(result.carriesCircuitState).toBe(true);
  });

  it('send POSTs the exact EventRequest to <serverUrl>/<orbital>/events and returns the response verbatim', async () => {
    const response: EventResponse = {
      success: true,
      transitioned: true,
      states: { Cart: 'open' },
      emittedEvents: [{ event: 'ADDED', payload: { qty: 1 } }],
    };
    fetchMock.mockResolvedValueOnce(jsonResponse(response));
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });

    const request: EventRequest = { event: 'ADD_ITEM', payload: { qty: 1 }, traits: [{ trait: 'Cart', from: 'idle' }] };
    const result = await transport.send('ShoppingCart', request);

    expect(result).toEqual(response);
    const call = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit?];
    expect(String(call[0])).toBe('https://api.test/api/orbitals/ShoppingCart/events');
    expect(call[1]?.method).toBe('POST');
    expect(JSON.parse(String(call[1]?.body))).toEqual(request);
  });

  describe('a non-2xx dispatch answer is a transport failure, never an event response', () => {
    const send = (answer: Response) => {
      fetchMock.mockResolvedValueOnce(answer);
      return createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock }).send('Cart', { event: 'PING' });
    };

    it('401 with an empty body', async () => {
      const failure = await send(new Response('', { status: 401 })).catch((err: Error) => err);
      expect(failure).toBeInstanceOf(TransportStatusError);
      expect(failure).toMatchObject({ status: 401, bodyText: '' });
    });

    it('401 with a JSON error body keeps the body text', async () => {
      const failure = await send(jsonResponse({ error: 'unauthorized' }, 401)).catch((err: Error) => err);
      expect(failure).toBeInstanceOf(TransportStatusError);
      expect(failure).toMatchObject({ status: 401, bodyText: '{"error":"unauthorized"}' });
    });

    it('500', async () => {
      const failure = await send(new Response('boom', { status: 500 })).catch((err: Error) => err);
      expect(failure).toMatchObject({ status: 500, bodyText: 'boom' });
    });

    it('403 carries the EventResponse (an input the host refuses) and is parsed, not thrown', async () => {
      const rejected: EventResponse = { success: false, transitioned: false, states: {}, emittedEvents: [], error: 'not-an-external-input' };
      expect(await send(jsonResponse(rejected, 403))).toEqual(rejected);
    });

    it('404 { error, code } throws with the code', async () => {
      const failure = await send(jsonResponse({ error: 'no such orbital', code: 'NOT_FOUND' }, 404)).catch((err: Error) => err);
      expect(failure).toBeInstanceOf(TransportStatusError);
      expect(failure).toMatchObject({ status: 404, refusal: { code: 'NOT_FOUND', error: 'no such orbital' } });
    });

    it('control: 200 returns the response', async () => {
      const ok: EventResponse = { success: true, transitioned: false, states: {}, emittedEvents: [] };
      expect(await send(jsonResponse(ok))).toEqual(ok);
    });
  });

  it('attaches the bearer token on register, unregister and send', async () => {
    const getAccessToken = vi.fn(async () => 'id-token-1');
    const transport = createHttpTransport({
      refusalOf: noSessionEnd,
      serverUrl: 'https://api.test/api/orbitals',
      fetch: fetchMock,
      getAccessToken,
    });

    await transport.register(schema);
    await transport.send('ShoppingCart', { event: 'PING' });
    await transport.unregister();

    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const call of fetchMock.mock.calls as Array<[RequestInfo | URL, RequestInit?]>) {
      expect(headerOf(call, 'Authorization')).toBe('Bearer id-token-1');
    }
  });

  it('sends no Authorization header without a token provider', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });

    await transport.send('ShoppingCart', { event: 'PING' });

    const call = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit?];
    expect(headerOf(call, 'Authorization')).toBeNull();
  });

  it('a network failure on register is caught and reported as a failed, assumed-stateless result', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });

    const result = await transport.register(schema);

    expect(result).toEqual({ success: false, carriesCircuitState: true });
  });
});

describe('createHttpTransport push subscribe', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
    FakeEventSource.instances = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function pageVisibility(initiallyAway = false) {
    let away = initiallyAway;
    const listeners = new Set<() => void>();
    const port: PushPresence = { away: () => away, onChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
    const set = (next: boolean): void => {
      away = next;
      for (const listener of listeners) listener();
    };
    return { port, set, listening: () => listeners.size };
  }

  /** A document stand-in: a real EventTarget whose visibility the test sets. */
  class FakeDocument extends EventTarget implements PresenceTarget {
    visibilityState: DocumentVisibilityState = 'visible';
    show(state: DocumentVisibilityState): void {
      this.visibilityState = state;
      this.dispatchEvent(new Event('visibilitychange'));
    }
  }

  it('G-CROSS-794: a visible page nobody touches keeps its one stream open, however long (owner 2026-11-24: visible means present)', async () => {
    vi.useFakeTimers();
    try {
      const doc = new FakeDocument();
      const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch(), pushPresence: pagePresence(doc) });
      const unsubscribe = transport.subscribe!(vi.fn(), { clientId: 'test-visible-untouched' });
      await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(FakeEventSource.instances[0].closed).toBe(false);
      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it('control: the same page hidden for the close delay closes its stream, and showing it reopens resuming after the last frame', async () => {
    vi.useFakeTimers();
    try {
      const doc = new FakeDocument();
      const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch(), pushPresence: pagePresence(doc) });
      const unsubscribe = transport.subscribe!(vi.fn(), { clientId: 'test-hidden-pause' });
      await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
      FakeEventSource.instances[0].emit({ type: 'bus', event: 'E', payload: {}, source: { trait: 'T' } }, 'boot1-3');
      doc.show('hidden');
      await vi.advanceTimersByTimeAsync(AWAY_CLOSE_DELAY_MS - 1000);
      expect(FakeEventSource.instances[0].closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1000);
      expect(FakeEventSource.instances[0].closed).toBe(true);
      doc.show('visible');
      await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
      expect(new URL(FakeEventSource.instances[1].url).searchParams.get('since')).toBe('boot1-3');
      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it('presence: hidden is away at once, visible is present whatever the input, and only a change is announced', () => {
    vi.useFakeTimers();
    try {
      const doc = new FakeDocument();
      const presence = pagePresence(doc);
      const heard = vi.fn();
      const stop = presence.onChange(heard);
      expect(presence.away()).toBe(false);
      vi.advanceTimersByTime(60 * 60_000);
      expect(presence.away()).toBe(false);
      expect(heard).toHaveBeenCalledTimes(0);
      doc.show('hidden');
      expect(presence.away()).toBe(true);
      expect(heard).toHaveBeenCalledTimes(1);
      doc.show('visible');
      expect(presence.away()).toBe(false);
      expect(heard).toHaveBeenCalledTimes(2);
      stop();
      doc.show('hidden');
      expect(heard).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a page hidden for the delay closes its stream, and showing it reopens with a fresh ticket resuming after the last frame', async () => {
    vi.useFakeTimers();
    try {
      const page = pageVisibility();
      const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch(), pushPresence: page.port });
      const unsubscribe = transport.subscribe!(vi.fn(), { clientId: 'test-hidden-pause' });
      await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
      FakeEventSource.instances[0].emit({ type: 'bus', event: 'E', payload: {}, source: { trait: 'T' } }, 'boot1-7');
      page.set(true);
      await vi.advanceTimersByTimeAsync(AWAY_CLOSE_DELAY_MS - 1);
      expect(FakeEventSource.instances[0].closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(FakeEventSource.instances[0].closed).toBe(true);
      page.set(false);
      await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
      const reopened = new URL(FakeEventSource.instances[1].url);
      expect(reopened.searchParams.get('ticket')).toBe('tkt-2');
      expect(reopened.searchParams.get('since')).toBe('boot1-7');
      unsubscribe();
      expect(page.listening()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('control: a page hidden for less than the delay keeps its one stream', async () => {
    vi.useFakeTimers();
    try {
      const page = pageVisibility();
      const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch(), pushPresence: page.port });
      const unsubscribe = transport.subscribe!(vi.fn(), { clientId: 'test-hidden-brief' });
      await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
      page.set(true);
      await vi.advanceTimersByTimeAsync(AWAY_CLOSE_DELAY_MS / 2);
      page.set(false);
      await vi.advanceTimersByTimeAsync(AWAY_CLOSE_DELAY_MS * 2);
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(FakeEventSource.instances[0].closed).toBe(false);
      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a paused stream that errors is not reopened until the page is visible again', async () => {
    vi.useFakeTimers();
    try {
      const page = pageVisibility();
      const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch(), pushPresence: page.port });
      const unsubscribe = transport.subscribe!(vi.fn(), { clientId: 'test-hidden-error' });
      await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
      const first = FakeEventSource.instances[0];
      page.set(true);
      await vi.advanceTimersByTimeAsync(AWAY_CLOSE_DELAY_MS);
      first.readyState = 2;
      first.onerror?.();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(FakeEventSource.instances).toHaveLength(1);
      page.set(false);
      await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a refused stream ticket is minted again after the reopen delay, so the stream opens once the server answers', async () => {
    vi.useFakeTimers();
    try {
      let calls = 0;
      const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () =>
        ++calls <= 2 ? new Response('', { status: 401 }) : jsonResponse({ ticket: `tkt-${calls}` }),
      );
      const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });
      const unsubscribe = transport.subscribe!(vi.fn(), { clientId: 'test-ticket-refused' });
      await vi.advanceTimersByTimeAsync(0);
      expect(FakeEventSource.instances).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(FakeEventSource.instances).toHaveLength(1);
      expect(new URL(FakeEventSource.instances[0].url).searchParams.get('ticket')).toBe('tkt-3');
      expect(fetchMock).toHaveBeenCalledTimes(3);
      unsubscribe();
    } finally {
      vi.useRealTimers();
    }
  });

  it('control: a refused ticket on a channel that was unsubscribed is not minted again', async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response('', { status: 401 }));
      const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });
      const unsubscribe = transport.subscribe!(vi.fn(), { clientId: 'test-ticket-refused-closed' });
      await vi.advanceTimersByTimeAsync(0);
      unsubscribe();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(FakeEventSource.instances).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens the sibling /events channel with the caller-supplied params and a ticket minted with the access token', async () => {
    const getAccessToken = vi.fn(async () => 'id-token-1');
    const fetchMock = ticketFetch();
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', getAccessToken, fetch: fetchMock });
    const onPush = vi.fn();

    const unsubscribe = transport.subscribe!(onPush, { clientId: 'tab-1' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));

    const url = new URL(FakeEventSource.instances[0].url);
    expect(url.pathname).toBe('/api/events');
    expect(url.searchParams.get('clientId')).toBe('tab-1');
    expect(url.searchParams.get('ticket')).toBe('tkt-1');
    expect(url.searchParams.has('access_token')).toBe(false);
    const mint = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit?];
    expect(String(mint[0])).toBe('https://api.test/api/events/ticket?clientId=tab-1');
    expect(headerOf(mint, 'Authorization')).toBe('Bearer id-token-1');

    unsubscribe();
  });

  it('delivers a bus-type push message to onPush as an EmittedEvent and ignores non-bus messages', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const onPush = vi.fn();

    // Distinct `clientId` per test — `acquirePushChannel` shares one
    // EventSource per exact URL (incl. query string), so two tests using
    // an identical URL would silently reuse a channel a prior test never
    // unsubscribed.
    const unsubscribe = transport.subscribe!(onPush, { clientId: 'test-bus-message' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const source = FakeEventSource.instances[0];

    source.emit({ type: 'reload' });
    source.emit({ type: 'bus', event: 'ITEM_ADDED', payload: { qty: 2 }, source: { trait: 'Cart' } });

    expect(onPush).toHaveBeenCalledTimes(1);
    expect(onPush).toHaveBeenCalledWith({ event: 'ITEM_ADDED', payload: { qty: 2 }, source: { trait: 'Cart' } }, 'peers');
    unsubscribe();
  });

  it('an origin push (a running request\'s live message) is delivered as origin', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const onPush = vi.fn();
    const unsubscribe = transport.subscribe!(onPush, { clientId: 'test-origin-push' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].emit({ type: 'bus', event: 'STEP', payload: { n: 1 }, source: { trait: 'Loop' }, target: 'origin' });
    expect(onPush).toHaveBeenCalledWith({ event: 'STEP', payload: { n: 1 }, source: { trait: 'Loop' } }, 'origin');
    unsubscribe();
  });

  it('a host dispatch (a follow-on call\'s outcome the server ran) reaches subscribeHostDispatches on the same channel', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const onPush = vi.fn();
    const onDispatch = vi.fn();
    const unsubscribeBus = transport.subscribe!(onPush, { clientId: 'test-host-dispatch' });
    const unsubscribeDispatch = transport.subscribeHostDispatches!(onDispatch, { clientId: 'test-host-dispatch' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const request = { event: 'ANSWERED', targetTrait: 'Helper', clientId: 'test-host-dispatch' };
    const response = { success: true, transitioned: true, states: { Helper: 'done' }, emittedEvents: [] };
    FakeEventSource.instances[0].emit({ type: 'dispatch', orbitalName: 'App', request, response });
    expect(onDispatch).toHaveBeenCalledWith('App', request, response);
    expect(onPush).not.toHaveBeenCalled();
    unsubscribeBus();
    unsubscribeDispatch();
  });

  it('control: a bus push never reaches a host-dispatch subscriber', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const onDispatch = vi.fn();
    const unsubscribe = transport.subscribeHostDispatches!(onDispatch, { clientId: 'test-host-dispatch-control' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].emit({ type: 'bus', event: 'STEP', source: { trait: 'Loop' }, target: 'origin' });
    expect(onDispatch).not.toHaveBeenCalled();
    unsubscribe();
  });

  it('a reopened channel asks for the numbered frames after the last one this tab saw', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const first = transport.subscribeHostDispatches!(vi.fn(), { clientId: 'test-resume' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].emit({ type: 'dispatch', orbitalName: 'App', request: { event: 'A' }, response: { success: true, transitioned: false, states: {}, emittedEvents: [] } }, 'boot1-7');
    first();
    const onDispatch = vi.fn();
    const second = transport.subscribeHostDispatches!(onDispatch, { clientId: 'test-resume' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(new URL(FakeEventSource.instances[1].url).searchParams.get('since')).toBe('boot1-7');
    second();
  });

  it('a replayed frame this tab already applied is dropped', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const onDispatch = vi.fn();
    const unsubscribe = transport.subscribeHostDispatches!(onDispatch, { clientId: 'test-dedupe' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const frame = { type: 'dispatch', orbitalName: 'App', request: { event: 'A' }, response: { success: true, transitioned: false, states: {}, emittedEvents: [] } };
    FakeEventSource.instances[0].emit(frame, 'boot1-3');
    FakeEventSource.instances[0].emit(frame, 'boot1-3');
    FakeEventSource.instances[0].emit(frame, 'boot1-2');
    expect(onDispatch).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it('edge: a frame from a restarted server (new boot id) is applied even with a lower number', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const onDispatch = vi.fn();
    const unsubscribe = transport.subscribeHostDispatches!(onDispatch, { clientId: 'test-reboot' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const frame = { type: 'dispatch', orbitalName: 'App', request: { event: 'A' }, response: { success: true, transitioned: false, states: {}, emittedEvents: [] } };
    FakeEventSource.instances[0].emit(frame, 'boot1-9');
    FakeEventSource.instances[0].emit(frame, 'boot2-1');
    expect(onDispatch).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('control: unnumbered frames (peer pushes) are always delivered', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const onPush = vi.fn();
    const unsubscribe = transport.subscribe!(onPush, { clientId: 'test-unnumbered' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].emit({ type: 'bus', event: 'SAVED', source: { trait: 'T' } });
    FakeEventSource.instances[0].emit({ type: 'bus', event: 'SAVED', source: { trait: 'T' } });
    expect(onPush).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('closes the EventSource once the last subscriber unsubscribes', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const unsubscribeA = transport.subscribe!(vi.fn(), { clientId: 'test-close-on-last-unsubscribe' });
    const unsubscribeB = transport.subscribe!(vi.fn(), { clientId: 'test-close-on-last-unsubscribe' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const source = FakeEventSource.instances[0];

    unsubscribeA();
    expect(source.closed).toBe(false);
    unsubscribeB();
    expect(source.closed).toBe(true);
  });
});

describe('createInProcessTransport', () => {
  it('send delegates to the injected evaluator with the orbital name and request', async () => {
    const response: EventResponse = { success: true, transitioned: true, states: {}, emittedEvents: [] };
    const evaluate = vi.fn(async () => response);
    const transport = createInProcessTransport(evaluate);

    const request: EventRequest = { event: 'INIT' };
    const result = await transport.send('Probe', request);

    expect(evaluate).toHaveBeenCalledWith('Probe', request);
    expect(result).toBe(response);
  });

  it('register calls the injected onRegister hook and defaults carriesCircuitState to false', async () => {
    const onRegister = vi.fn();
    const transport = createInProcessTransport(vi.fn(), { onRegister });

    const result = await transport.register(schema);

    expect(onRegister).toHaveBeenCalledWith(schema);
    expect(result).toEqual({ success: true, carriesCircuitState: false });
  });

  it('unregister calls the injected onUnregister hook', async () => {
    const onUnregister = vi.fn();
    const transport = createInProcessTransport(vi.fn(), { onUnregister });

    await transport.unregister();

    expect(onUnregister).toHaveBeenCalledTimes(1);
  });

  it('has no subscribe leg — no server to push from', () => {
    const transport = createInProcessTransport(vi.fn());
    expect(transport.subscribe).toBeUndefined();
  });

  it('carriesCircuitState is overridable', async () => {
    const transport = createInProcessTransport(vi.fn(), { carriesCircuitState: true });
    const result = await transport.register(schema);
    expect(result.carriesCircuitState).toBe(true);
  });
});

describe('createHttpTransport push subscribe, ticket handling', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
    FakeEventSource.instances = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function mintingFetch(tickets: string[], status = 200) {
    return vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () =>
      new Response(JSON.stringify({ ticket: tickets.shift() }), { status, headers: { 'Content-Type': 'application/json' } }),
    );
  }

  it('mints a ticket with the bearer and opens the channel with it, never putting the access token in the URL', async () => {
    const fetchMock = mintingFetch(['tkt-1']);
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', getAccessToken: async () => 'id-token-1', fetch: fetchMock });
    const unsubscribe = transport.subscribe!(vi.fn(), { clientId: 'ticket-open' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const call = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit?];
    expect(String(call[0])).toBe('https://api.test/api/events/ticket?clientId=ticket-open');
    expect(call[1]?.method).toBe('POST');
    expect(headerOf(call, 'Authorization')).toBe('Bearer id-token-1');
    const url = new URL(FakeEventSource.instances[0].url);
    expect(url.searchParams.get('ticket')).toBe('tkt-1');
    expect(url.searchParams.get('clientId')).toBe('ticket-open');
    expect(url.searchParams.has('access_token')).toBe(false);
    unsubscribe();
  });

  it('mints with no clientId query when the subscriber names no client', async () => {
    const fetchMock = mintingFetch(['tkt-1']);
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });
    const unsubscribe = transport.subscribe!(vi.fn(), { scope: 'ticket-no-client' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const call = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit?];
    expect(String(call[0])).toBe('https://api.test/api/events/ticket');
    unsubscribe();
  });

  it('control: a refused ticket opens no stream', async () => {
    const fetchMock = mintingFetch([], 401);
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', getAccessToken: async () => 'bad', fetch: fetchMock });
    const unsubscribe = transport.subscribe!(vi.fn(), { clientId: 'ticket-refused' });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(FakeEventSource.instances).toHaveLength(0);
    unsubscribe();
  });

  it('a stream the server ended is reopened with a fresh ticket, since a ticket is single use', async () => {
    const fetchMock = mintingFetch(['tkt-a', 'tkt-b']);
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', getAccessToken: async () => 't', fetch: fetchMock });
    const unsubscribe = transport.subscribe!(vi.fn(), { clientId: 'ticket-reopen' });
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].readyState = 2;
    FakeEventSource.instances[0].onerror?.();
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(2), { timeout: 3000 });
    expect(new URL(FakeEventSource.instances[1].url).searchParams.get('ticket')).toBe('tkt-b');
    unsubscribe();
  });
});
