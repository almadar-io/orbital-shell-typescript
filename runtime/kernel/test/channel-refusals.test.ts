import { describe, expect, it } from 'vitest';
import { createChannelTransport, serveChannel, type ChannelMessage, type TransportChannel } from '../src/client/channel-transport.js';
import { isJsonObject, type JsonValue } from '@almadar/core';
import { SESSION_ENDED } from '@almadar/core/kernel-wire';
import { SessionEndedError, TransportStatusError, createHttpTransport, registeredInProcess, type EventTransport, type RefusalReader } from '../src/client/EventTransport.js';

const refusalOf: RefusalReader = (status, body) => {
  try {
    const parsed: JsonValue = JSON.parse(body);
    if (status === 403 && isJsonObject(parsed) && 'success' in parsed) return { answered: true };
    if (!isJsonObject(parsed) || parsed['code'] !== SESSION_ENDED.code) return {};
    const ended = parsed['error'];
    return typeof ended === 'string' ? { ended } : {};
  } catch {
    return {};
  }
};

function pair(): { view: TransportChannel; host: TransportChannel } {
  const viewListeners: Array<(m: ChannelMessage) => void> = [];
  const hostListeners: Array<(m: ChannelMessage) => void> = [];
  const wire = (to: Array<(m: ChannelMessage) => void>) => (message: ChannelMessage) => {
    queueMicrotask(() => to.forEach((l) => l(message)));
  };
  const on = (from: Array<(m: ChannelMessage) => void>) => (listener: (m: ChannelMessage) => void) => {
    from.push(listener);
    return () => undefined;
  };
  return {
    view: { post: wire(hostListeners), onMessage: on(viewListeners) },
    host: { post: wire(viewListeners), onMessage: on(hostListeners) },
  };
}

function hostedBy(send: EventTransport['send']): EventTransport {
  const { view, host } = pair();
  const transport: EventTransport = {
    register: async () => ({ success: true, answer: registeredInProcess(false) }),
    unregister: async () => undefined,
    send,
  };
  serveChannel(host, transport, { schemaName: 'App' });
  return createChannelTransport(view, { refusalOf });
}

const request = { event: 'GO' } as Parameters<EventTransport['send']>[1];

describe('a refusal crossing the channel', () => {
  it('rebuilds SessionEndedError on the view', async () => {
    const view = hostedBy(async () => {
      throw new SessionEndedError('gone');
    });
    await expect(view.send('Main', request)).rejects.toBeInstanceOf(SessionEndedError);
  });

  it('rebuilds the status of a transport refusal', async () => {
    const view = hostedBy(async () => {
      throw new TransportStatusError(401, JSON.stringify({ error: 'no', code: 'UNAUTHENTICATED' }));
    });
    const failure = await view.send('Main', request).catch((e: Error) => e);
    expect(failure).toBeInstanceOf(TransportStatusError);
    expect((failure as TransportStatusError).status).toBe(401);
    expect((failure as TransportStatusError).refusal?.code).toBe('UNAUTHENTICATED');
  });

  it('control: a plain error stays a failed response', async () => {
    const view = hostedBy(async () => {
      throw new Error('boom');
    });
    const response = await view.send('Main', request);
    expect(response.success).toBe(false);
    expect(response.error).toBe('boom');
  });
});

describe('the http transport', () => {
  const http = (status: number, body: string) =>
    createHttpTransport({ serverUrl: 'http://host', refusalOf, fetch: async () => new Response(body, { status }) });

  it('keeps the error body of a refused resolveRows', async () => {
    const failure = await http(500, '{"error":"bad","code":"X"}').resolveRows?.({ kind: 'rows' } as Parameters<NonNullable<EventTransport['resolveRows']>>[0]).catch((e: Error) => e);
    expect(failure).toBeInstanceOf(TransportStatusError);
    expect((failure as TransportStatusError).refusal?.code).toBe('X');
  });

  it('reports a 403 that is not JSON as a status error', async () => {
    const failure = await http(403, '<html>forbidden</html>').send('Main', request).catch((e: Error) => e);
    expect(failure).toBeInstanceOf(TransportStatusError);
    expect((failure as TransportStatusError).status).toBe(403);
  });

  it('control: a 403 carrying an event response is returned', async () => {
    const response = await http(403, '{"success":false}').send('Main', request);
    expect(response.success).toBe(false);
  });
});
