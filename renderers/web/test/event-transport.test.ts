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
  registeredInProcess,
  pagePresence,
  TransportStatusError,
  type FeedSink,
  type PageExit,
  type PresenceTarget,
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
  onopen: (() => void) | null = null;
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

describe('createHttpTransport', () => {
  let fetchMock: ReturnType<typeof vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>>;

  beforeEach(() => {
    fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => jsonResponse({ success: true }));
  });

  it('register posts the schema and hands back the reply as it came', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true, topology: 'stateless' }));
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });

    const result = await transport.register(schema);

    expect(result).toEqual({ success: true, answer: { kind: 'answered', status: 200, body: JSON.stringify({ success: true, topology: 'stateless' }) } });
    const call = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit?];
    expect(String(call[0])).toBe('https://api.test/api/orbitals/register');
    expect(JSON.parse(String(call[1]?.body))).toEqual({ schema });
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
      fetchMock.mockResolvedValueOnce(jsonResponse(rejected, 403));
      const transport = createHttpTransport({ refusalOf: () => ({ answered: true }), serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });
      expect(await transport.send('Cart', { event: 'PING' })).toEqual(rejected);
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

  it('post answers the host reply raw, refusals included, and never throws on a status', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });
    fetchMock.mockResolvedValueOnce(new Response('{"success":true}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    expect(await transport.post('Shop', { event: 'BUY' })).toEqual({ kind: 'answered', status: 200, body: '{"success":true}' });
    fetchMock.mockResolvedValueOnce(new Response('{"error":"gone","code":"SESSION_ENDED"}', { status: 410 }));
    expect(await transport.post('Shop', { event: 'BUY' })).toEqual({ kind: 'answered', status: 410, body: '{"error":"gone","code":"SESSION_ENDED"}' });
    const call = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit?];
    expect(String(call[0])).toBe('https://api.test/api/orbitals/Shop/events');
  });

  it('control: a post that never reaches the host is unreachable', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    expect(await transport.post('Shop', { event: 'BUY' })).toEqual({ kind: 'unreachable', message: 'Failed to fetch' });
  });

  it('a network failure on register is caught and reported as a failed, assumed-stateless result', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });

    const result = await transport.register(schema);

    expect(result).toEqual({ success: false, answer: { kind: 'unreachable', message: 'Failed to fetch' } });
  });
});

describe('createHttpTransport openFeed', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', FakeEventSource);
    FakeEventSource.instances = [];
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function recorder() {
    const seen = { opened: 0, closed: [] as boolean[], frames: [] as Array<{ id: string | undefined; data: string }> };
    const sink: FeedSink = {
      opened: () => { seen.opened += 1; },
      closed: (refused) => { seen.closed.push(refused); },
      frame: (id, data) => { seen.frames.push({ id, data }); },
    };
    return { seen, sink };
  }

  /** A document stand-in: a real EventTarget whose visibility the test sets. */
  class FakeDocument extends EventTarget implements PresenceTarget {
    visibilityState: DocumentVisibilityState = 'visible';
    show(state: DocumentVisibilityState): void {
      this.visibilityState = state;
      this.dispatchEvent(new Event('visibilitychange'));
    }
  }

  /** A window stand-in: hears `pagehide`, persisted or not. */
  class FakeWindow implements PageExit {
    private readonly heard = new Set<(event: PageTransitionEvent) => void>();
    addEventListener(_type: 'pagehide', listener: (event: PageTransitionEvent) => void): void {
      this.heard.add(listener);
    }
    removeEventListener(_type: 'pagehide', listener: (event: PageTransitionEvent) => void): void {
      this.heard.delete(listener);
    }
    hide(persisted: boolean): void {
      for (const listener of this.heard) listener(Object.assign(new Event('pagehide'), { persisted }));
    }
  }

  it('presence: hidden is away at once, visible is present whatever the input, and only a change is announced', () => {
    vi.useFakeTimers();
    try {
      const doc = new FakeDocument();
      const presence = pagePresence(doc, new FakeWindow());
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

  it('presence: a pagehide the page cannot come back from says leaving; the kernel decides what a later word means', () => {
    const doc = new FakeDocument();
    const page = new FakeWindow();
    const presence = pagePresence(doc, page);
    const heard = vi.fn();
    const stop = presence.onChange(heard);
    page.hide(false);
    doc.show('hidden');
    expect(heard.mock.calls).toEqual([[true], [false]]);
    stop();
    page.hide(false);
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it('control: a pagehide the page may come back from says nothing, and visibility is still announced', () => {
    const doc = new FakeDocument();
    const page = new FakeWindow();
    const heard = vi.fn();
    pagePresence(doc, page).onChange(heard);
    page.hide(true);
    expect(heard).toHaveBeenCalledTimes(0);
    doc.show('hidden');
    doc.show('visible');
    expect(heard.mock.calls).toEqual([[false], [false]]);
  });

  it('a request that says what the page is outlives the page; any other does not', async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => jsonResponse({ success: true }));
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });
    await transport.post('Main', { event: '', clientId: 'c', sight: 'hidden' });
    await transport.post('Main', { event: '', clientId: 'c', sight: 'closing' });
    await transport.post('Main', { event: 'OPEN', clientId: 'c' });
    expect(fetchMock.mock.calls.map((call) => call[1]?.keepalive)).toEqual([true, true, undefined]);
  });

  it('mints a ticket with the bearer for the client and opens the stream with it, never putting the access token in the URL', async () => {
    const fetchMock = ticketFetch();
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', getAccessToken: async () => 'id-token-1', fetch: fetchMock });
    const { sink } = recorder();
    const close = transport.openFeed!(undefined, { clientId: 'feed-open' }, sink);
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const call = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit?];
    expect(String(call[0])).toBe('https://api.test/api/events/ticket?clientId=feed-open');
    expect(call[1]?.method).toBe('POST');
    expect(headerOf(call, 'Authorization')).toBe('Bearer id-token-1');
    const url = new URL(FakeEventSource.instances[0].url);
    expect(url.pathname).toBe('/api/events');
    expect(url.searchParams.get('ticket')).toBe('tkt-1');
    expect(url.searchParams.get('clientId')).toBe('feed-open');
    expect(url.searchParams.has('since')).toBe(false);
    expect(url.searchParams.has('access_token')).toBe(false);
    close();
  });

  it('mints with no clientId query when the kernel names no client', async () => {
    const fetchMock = ticketFetch();
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: fetchMock });
    const close = transport.openFeed!(undefined, {}, recorder().sink);
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const call = fetchMock.mock.calls[0] as [RequestInfo | URL, RequestInit?];
    expect(String(call[0])).toBe('https://api.test/api/events/ticket');
    close();
  });

  it('resumes after the frame the kernel names', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const close = transport.openFeed!('boot1-3', { clientId: 'feed-since' }, recorder().sink);
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    expect(new URL(FakeEventSource.instances[0].url).searchParams.get('since')).toBe('boot1-3');
    close();
  });

  it('hands every frame to the kernel raw, with its event id, numbered or not', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const { seen, sink } = recorder();
    const close = transport.openFeed!(undefined, {}, sink);
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const bus = { type: 'bus', event: 'E', payload: { n: 1 }, source: { trait: 'T' } };
    FakeEventSource.instances[0].emit(bus, 'boot1-4');
    FakeEventSource.instances[0].emit({ type: 'other' });
    expect(seen.frames).toEqual([{ id: 'boot1-4', data: JSON.stringify(bus) }, { id: undefined, data: JSON.stringify({ type: 'other' }) }]);
    close();
  });

  it('a stream the server ended reports closed, not refused, and is not reopened by the transport', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const { seen, sink } = recorder();
    const close = transport.openFeed!(undefined, {}, sink);
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].readyState = 2;
    FakeEventSource.instances[0].onerror?.();
    expect(seen.closed).toEqual([false]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(FakeEventSource.instances).toHaveLength(1);
    close();
  });

  it('control: an error while the stream is still connecting reports nothing (the browser retries it)', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const { seen, sink } = recorder();
    const close = transport.openFeed!(undefined, {}, sink);
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    FakeEventSource.instances[0].readyState = 0;
    FakeEventSource.instances[0].onerror?.();
    expect(seen.closed).toEqual([]);
    close();
  });

  it('a refused ticket opens no stream and reports refused', async () => {
    const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>(async () => new Response('{}', { status: 401 }));
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', getAccessToken: async () => 'bad', fetch: fetchMock });
    const { seen, sink } = recorder();
    const close = transport.openFeed!(undefined, {}, sink);
    await vi.waitFor(() => expect(seen.closed).toEqual([true]));
    expect(FakeEventSource.instances).toHaveLength(0);
    close();
  });

  it('closing before the ticket lands opens no stream', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const close = transport.openFeed!(undefined, {}, recorder().sink);
    close();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('the stream reports opened only once its EventSource opens', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const { seen, sink } = recorder();
    const close = transport.openFeed!(undefined, {}, sink);
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    expect(seen.opened).toBe(0);
    FakeEventSource.instances[0].onopen?.();
    expect(seen.opened).toBe(1);
    close();
  });

  it('closing an open stream closes its EventSource', async () => {
    const transport = createHttpTransport({ refusalOf: noSessionEnd, serverUrl: 'https://api.test/api/orbitals', fetch: ticketFetch() });
    const close = transport.openFeed!(undefined, {}, recorder().sink);
    await vi.waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    close();
    expect(FakeEventSource.instances[0].closed).toBe(true);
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

  it('register calls the injected onRegister hook and answers stateful by default', async () => {
    const onRegister = vi.fn();
    const transport = createInProcessTransport(vi.fn(), { onRegister });

    const result = await transport.register(schema);

    expect(onRegister).toHaveBeenCalledWith(schema);
    expect(result).toEqual({ success: true, answer: { kind: 'answered', status: 200, body: JSON.stringify({ success: true, topology: 'stateful' }) } });
  });

  it('unregister calls the injected onUnregister hook', async () => {
    const onUnregister = vi.fn();
    const transport = createInProcessTransport(vi.fn(), { onUnregister });

    await transport.unregister();

    expect(onUnregister).toHaveBeenCalledTimes(1);
  });

  it('has no live stream — no server to push from', () => {
    const transport = createInProcessTransport(vi.fn());
    expect(transport.openFeed).toBeUndefined();
  });

  it('post answers the evaluator response as the raw leg reply, and a refusal as its status', async () => {
    const response: EventResponse = { success: true, transitioned: true, states: {}, emittedEvents: [] };
    expect(await createInProcessTransport(async () => response).post('O', { event: 'A' })).toEqual({ kind: 'answered', status: 200, body: JSON.stringify(response) });
    const refusing = createInProcessTransport(async () => { throw new TransportStatusError(403, '{"error":"no"}'); });
    expect(await refusing.post('O', { event: 'A' })).toEqual({ kind: 'answered', status: 403, body: '{"error":"no"}' });
    const broken = createInProcessTransport(async () => { throw new Error('down'); });
    expect(await broken.post('O', { event: 'A' })).toEqual({ kind: 'unreachable', message: 'down' });
  });

  it('carriesCircuitState: true answers a stateless topology', async () => {
    const transport = createInProcessTransport(vi.fn(), { carriesCircuitState: true });
    const result = await transport.register(schema);
    expect(result.answer).toEqual(registeredInProcess(true));
  });
});
