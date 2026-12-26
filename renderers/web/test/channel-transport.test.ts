// An EventTransport over a message channel: a view (popup, side panel, iframe, worker client) plays
// events into a program hosted in another context, and receives that host's pushes. The host half
// serves any EventTransport (here an in-process one) on the channel.
import { describe, it, expect } from 'vitest';
import { noSessionEnd } from '../src/test-support/refusal.js';
import type { EventRequest, EventResponse, OrbitalSchema } from '@almadar/core';
import { createChannelTransport, holdUntilServed, serveChannel, type ChannelMessage, type TransportChannel } from '@almadar/shell-runtime/client/channel-transport';
import { createInProcessTransport, type FeedSink } from '@almadar/shell-runtime/client/EventTransport';

function pair(): [TransportChannel, TransportChannel] {
  const a: Array<(m: ChannelMessage) => void> = [];
  const b: Array<(m: ChannelMessage) => void> = [];
  const make = (mine: typeof a, theirs: typeof a): TransportChannel => ({
    post: (m) => queueMicrotask(() => theirs.forEach((l) => l(structuredClone(m)))),
    onMessage: (l) => {
      mine.push(l);
      return () => mine.splice(mine.indexOf(l), 1);
    },
  });
  return [make(a, b), make(b, a)];
}

const schema: OrbitalSchema = { name: 'app', version: '1.0.0', orbitals: [] };

function host(handle: (orbital: string, req: EventRequest) => Promise<EventResponse>) {
  const [viewEnd, hostEnd] = pair();
  serveChannel(hostEnd, createInProcessTransport(handle), { schemaName: 'app' });
  return { view: createChannelTransport(viewEnd, { refusalOf: noSessionEnd }) };
}

const ok = (event: string): EventResponse => ({ success: true, transitioned: true, states: { T: event }, emittedEvents: [] });

function feedRecorder(): { sink: FeedSink; opened: number; frames: string[] } {
  const seen = { opened: 0, frames: [] as string[] };
  return Object.assign(seen, {
    sink: {
      opened: () => { seen.opened += 1; },
      closed: () => undefined,
      frame: (_id: string | undefined, data: string) => { seen.frames.push(data); },
    },
  });
}

describe('channel transport', () => {
  it('register confirms the host holds the program and owns its state', async () => {
    const { view } = host(async () => ok('x'));
    expect(await view.register(schema)).toEqual({
      success: true,
      answer: { kind: 'answered', status: 200, body: JSON.stringify({ success: true, topology: 'stateful' }) },
    });
  });

  it('control: registering a program the host does not hold fails', async () => {
    const { view } = host(async () => ok('x'));
    expect((await view.register({ ...schema, name: 'other' })).success).toBe(false);
  });

  it('send plays the event on the host and returns its response; concurrent sends never cross', async () => {
    const { view } = host(async (_o, req) => ok(req.event));
    const [a, b] = await Promise.all([view.send('O', { event: 'A', payload: {} }), view.send('O', { event: 'B', payload: {} })]);
    expect(a.states).toEqual({ T: 'A' });
    expect(b.states).toEqual({ T: 'B' });
  });

  it('a host failure comes back as a failure response, not a hang', async () => {
    const { view } = host(async () => {
      throw new Error('boom');
    });
    const res = await view.send('O', { event: 'A', payload: {} });
    expect(res.success).toBe(false);
    expect(res.error).toBe('boom');
  });

  it('post answers the host response as the raw leg reply', async () => {
    const { view } = host(async (_o, req) => ok(req.event));
    expect(await view.post('O', { event: 'A', payload: {} })).toEqual({ kind: 'answered', status: 200, body: JSON.stringify(ok('A')) });
  });
});

describe('channel transport: a host that runs the whole program', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0));

  function feeding() {
    const opened: Array<{ since: string | undefined; params: Record<string, string>; sink: FeedSink; closed: boolean }> = [];
    const [viewEnd, hostEnd] = pair();
    serveChannel(hostEnd, {
      ...createInProcessTransport(async () => ok('x')),
      openFeed: (since, params, sink) => {
        const feed = { since, params, sink, closed: false };
        opened.push(feed);
        return () => { feed.closed = true; };
      },
    }, { schemaName: 'app' });
    return { view: createChannelTransport(viewEnd, { refusalOf: noSessionEnd }), opened };
  }

  it('a view\'s feed is opened on the host with the view\'s client id, and its frames come back', async () => {
    const { view, opened } = feeding();
    const feed = feedRecorder();
    view.openFeed?.('boot-3', { clientId: 'panel' }, feed.sink);
    await flush();
    expect(opened).toMatchObject([{ since: 'boot-3', params: { clientId: 'panel' } }]);
    opened[0]?.sink.frame('boot-4', '{"type":"dispatch"}');
    await flush();
    expect(feed.frames).toEqual(['{"type":"dispatch"}']);
  });

  it('control: a closed feed is closed on the host and hears no more', async () => {
    const { view, opened } = feeding();
    const feed = feedRecorder();
    const stop = view.openFeed?.(undefined, { clientId: 'panel' }, feed.sink);
    await flush();
    stop?.();
    await flush();
    expect(opened[0]?.closed).toBe(true);
    opened[0]?.sink.frame(undefined, '{}');
    await flush();
    expect(feed.frames).toEqual([]);
  });

  it('a feed is opened in the view only when the host\'s stream opened', async () => {
    const { view, opened } = feeding();
    const feed = feedRecorder();
    view.openFeed?.(undefined, { clientId: 'panel' }, feed.sink);
    await flush();
    expect(feed.opened).toBe(0);
    opened[0]?.sink.opened();
    await flush();
    expect(feed.opened).toBe(1);
  });

  it('two refusals in a row reach the view with no open between them', async () => {
    const { view, opened } = feeding();
    const heard: string[] = [];
    const sink: FeedSink = { opened: () => { heard.push('opened'); }, closed: () => { heard.push('closed'); }, frame: () => undefined };
    for (const attempt of [0, 1]) {
      view.openFeed?.(undefined, { clientId: 'panel' }, sink);
      await flush();
      opened[attempt]?.sink.closed(true);
      await flush();
    }
    expect(heard).toEqual(['closed', 'closed']);
  });

  it('a view says whether its host keeps the browser store, as its creator declared', () => {
    const [viewEnd] = pair();
    expect(createChannelTransport(viewEnd, { refusalOf: noSessionEnd, hostsBrowserStore: true }).hostsBrowserStore).toBe(true);
    expect(createChannelTransport(viewEnd, { refusalOf: noSessionEnd }).hostsBrowserStore).toBe(false);
  });
});

describe('channel transport: the host goes away', () => {
  function closable() {
    const closeListeners: Array<() => void> = [];
    const posted: ChannelMessage[] = [];
    const channel: TransportChannel = {
      post: (m) => { posted.push(m); },
      onMessage: () => () => undefined,
      onClose: (l) => {
        closeListeners.push(l);
        return () => closeListeners.splice(closeListeners.indexOf(l), 1);
      },
    };
    return { channel, posted, close: () => closeListeners.forEach((l) => l()) };
  }

  it('a send in flight when the channel closes fails, instead of waiting for a reply that cannot come', async () => {
    const { channel, close } = closable();
    const view = createChannelTransport(channel, { refusalOf: noSessionEnd });
    const reply = view.send('O', { event: 'A', payload: {} });
    close();
    expect(await reply).toMatchObject({ success: false, transitioned: false, error: 'The host closed the channel before answering' });
  });

  it('a send after the channel closed fails at once, without posting', async () => {
    const { channel, posted, close } = closable();
    const view = createChannelTransport(channel, { refusalOf: noSessionEnd });
    close();
    expect(await view.send('O', { event: 'B', payload: {} })).toMatchObject({ success: false, error: 'The host closed the channel before answering' });
    expect(posted).toEqual([]);
  });

  it('a send in flight when the view unregisters fails instead of hanging', async () => {
    const { channel } = closable();
    const view = createChannelTransport(channel, { refusalOf: noSessionEnd });
    let settled: EventResponse | undefined;
    void view.send('O', { event: 'A', payload: {} }).then((response) => { settled = response; });
    await view.unregister();
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toMatchObject({ success: false, transitioned: false, error: 'The host closed the channel before answering' });
  });

  it('control: a channel that never reports closing behaves as before', async () => {
    const { view } = host(async (_o, req) => ok(req.event));
    expect((await view.send('O', { event: 'C', payload: {} })).states).toEqual({ T: 'C' });
  });
});

describe('channel transport: a view that leaves, and a feed that fails', () => {
  function served(leaves: boolean) {
    const [viewEnd, hostEnd] = pair();
    let close: () => void = () => undefined;
    const held = holdUntilServed({ ...hostEnd, onClose: (l) => { close = l; return () => undefined; } });
    const feeds: FeedSink[] = [];
    let stopped = 0;
    const view = createChannelTransport(viewEnd, { refusalOf: noSessionEnd });
    const serve = () => serveChannel(held, {
      ...createInProcessTransport(async () => ok('x')),
      openFeed: (_since, _params, sink) => { feeds.push(sink); return () => { stopped += 1; }; },
    }, { schemaName: 'app' });
    const leave = () => { if (leaves) close(); };
    return { view, serve, leave, feeds, stopped: () => stopped };
  }
  const flush = () => new Promise((r) => setTimeout(r, 0));

  it('a view that left before the host served the channel has no feed opened for it', async () => {
    const { view, serve, leave, feeds } = served(true);
    view.openFeed?.(undefined, { clientId: 'panel' }, feedRecorder().sink);
    await flush();
    leave();
    serve();
    await flush();
    expect(feeds).toHaveLength(0);
  });

  it('control: a view still there has its held feed opened', async () => {
    const { view, serve, feeds } = served(false);
    view.openFeed?.(undefined, { clientId: 'panel' }, feedRecorder().sink);
    await flush();
    serve();
    await flush();
    expect(feeds).toHaveLength(1);
  });

  it('a view that leaves a served channel has its feed closed', async () => {
    const { view, serve, leave, stopped } = served(true);
    serve();
    view.openFeed?.(undefined, { clientId: 'panel' }, feedRecorder().sink);
    await flush();
    leave();
    expect(stopped()).toBe(1);
  });

  it('a feed the host refuses or fails reaches the view as closed, and is closed on the host', async () => {
    const { view, serve, feeds, stopped } = served(false);
    serve();
    const closed: boolean[] = [];
    const feed = feedRecorder();
    view.openFeed?.(undefined, { clientId: 'panel' }, { ...feed.sink, closed: (refused) => { closed.push(refused); } });
    await flush();
    expect(closed).toEqual([]);
    feeds[0]?.closed(true);
    await flush();
    expect(closed).toEqual([true]);
    expect(stopped()).toBe(1);
    feeds[0]?.frame(undefined, '{}');
    await flush();
    expect(feed.frames).toEqual([]);
  });
});

describe('channel transport: a host that is still starting', () => {
  it('messages that arrive before the host serves the channel are kept and served once it does, in order', async () => {
    const [viewEnd, hostEnd] = pair();
    const held = holdUntilServed(hostEnd);
    const view = createChannelTransport(viewEnd, { refusalOf: noSessionEnd });
    const registered = view.register(schema);
    const sent = view.send('O', { event: 'EARLY', payload: {} });
    await new Promise((r) => setTimeout(r, 20));
    serveChannel(held, createInProcessTransport(async (_o, req) => ok(req.event)), { schemaName: 'app' });
    expect((await registered).success).toBe(true);
    expect((await sent).states).toEqual({ T: 'EARLY' });
  });

  it('control: once served, later messages pass straight through', async () => {
    const [viewEnd, hostEnd] = pair();
    serveChannel(holdUntilServed(hostEnd), createInProcessTransport(async (_o, req) => ok(req.event)), { schemaName: 'app' });
    expect((await createChannelTransport(viewEnd, { refusalOf: noSessionEnd }).send('O', { event: 'LATE', payload: {} })).states).toEqual({ T: 'LATE' });
  });
});
