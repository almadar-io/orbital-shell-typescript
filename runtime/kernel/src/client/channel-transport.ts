/**
 * An EventTransport over a message channel, for a program hosted in another browser context (an
 * extension's service worker, a web worker, an iframe). The view half plays events and receives
 * pushes; the host half serves any EventTransport on the channel and pushes to its views. The
 * channel is two functions, so any postMessage-style port fits behind it.
 */
import type { EventRequest, EventResponse, OrbitalSchema } from '@almadar/core';
import { SESSION_ENDED } from '@almadar/core/kernel-wire';
import { createLogger } from '@almadar/logger';
import { SessionEndedError, TransportStatusError } from './EventTransport.js';
import type { EventTransport, LegReply, RefusalReader } from './EventTransport.js';

/** A refusal the host's transport threw, carried across the channel with its status and code. */
export interface ChannelRefusal {
  status: number;
  code?: string;
  error: string;
}

export type ChannelMessage =
  | { almadarChannel: 'register'; id: number; schemaName: string }
  | { almadarChannel: 'registered'; id: number; held: boolean }
  | { almadarChannel: 'send'; id: number; orbitalName: string; request: EventRequest }
  | { almadarChannel: 'reply'; id: number; response: EventResponse; refusal?: ChannelRefusal }
  | { almadarChannel: 'open-feed'; id: number; since?: string; params: Record<string, string> }
  | { almadarChannel: 'feed-opened'; id: number }
  | { almadarChannel: 'frame'; id: number; eventId?: string; data: string }
  | { almadarChannel: 'feed-closed'; id: number; refused: boolean }
  | { almadarChannel: 'close-feed'; id: number };

export interface TransportChannel {
  post(message: ChannelMessage): void;
  onMessage(listener: (message: ChannelMessage) => void): () => void;
  /** The other end went away for good (a stopped extension worker's port); absent for channels that cannot close. */
  onClose?(listener: () => void): () => void;
}

const CLOSED = 'The host closed the channel before answering';

const log = createLogger('almadar:runtime:channel-transport');

export interface ChannelTransportOptions {
  /** The kernel's reading of a refusal the host's transport threw; the view only raises what it reads. */
  refusalOf: RefusalReader;
  /** The host on the other end keeps the program's browser-stored entities (see `EventTransport.hostsBrowserStore`). */
  hostsBrowserStore?: boolean;
}

/** The view half: an EventTransport whose program lives on the other end of the channel. */
export function createChannelTransport(channel: TransportChannel, options: ChannelTransportOptions): EventTransport {
  let next = 1;
  const pending = new Map<number, (message: ChannelMessage) => void>();
  channel.onMessage((message) => {
    if (message.almadarChannel !== 'registered' && message.almadarChannel !== 'reply') return;
    const settle = pending.get(message.id);
    if (!settle) return;
    pending.delete(message.id);
    settle(message);
  });

  let closed = false;
  const closedReply = (id: number): ChannelMessage => ({
    almadarChannel: 'reply',
    id,
    response: { success: false, transitioned: false, states: {}, emittedEvents: [], error: CLOSED },
  });
  const settlePending = (): void => {
    for (const [id, settle] of pending) settle(closedReply(id));
    pending.clear();
  };
  channel.onClose?.(() => {
    closed = true;
    settlePending();
  });

  const request = (build: (id: number) => ChannelMessage) =>
    new Promise<ChannelMessage>((resolve) => {
      const id = next++;
      if (closed) {
        resolve(closedReply(id));
        return;
      }
      pending.set(id, resolve);
      channel.post(build(id));
    });

  return {
    hostsBrowserStore: options.hostsBrowserStore === true,
    async register(schema: OrbitalSchema) {
      const reply = await request((id) => ({ almadarChannel: 'register', id, schemaName: schema.name }));
      const held = reply.almadarChannel === 'registered' && reply.held;
      // The worker holds the program's circuit state, so it declares the stateful topology.
      return { success: held, answer: { kind: 'answered', status: 200, body: JSON.stringify({ success: held, topology: 'stateful' }) } };
    },
    async unregister() {
      settlePending();
    },
    async send(orbitalName, req) {
      const reply = await request((id) => ({ almadarChannel: 'send', id, orbitalName, request: req }));
      if (reply.almadarChannel !== 'reply') {
        return { success: false, transitioned: false, states: {}, emittedEvents: [], error: 'The host answered out of protocol' };
      }
      if (reply.refusal !== undefined) throw rebuildRefusal(reply.refusal, options.refusalOf);
      return reply.response;
    },
    async post(orbitalName, req): Promise<LegReply> {
      const reply = await request((id) => ({ almadarChannel: 'send', id, orbitalName, request: req }));
      if (reply.almadarChannel !== 'reply') {
        return { kind: 'answered', status: 200, body: JSON.stringify({ success: false, transitioned: false, states: {}, emittedEvents: [], error: 'The host answered out of protocol' }) };
      }
      if (reply.refusal !== undefined) return { kind: 'answered', status: reply.refusal.status, body: refusalBody(reply.refusal) };
      return { kind: 'answered', status: 200, body: JSON.stringify(reply.response) };
    },
    openFeed(since, params, sink) {
      const id = next++;
      const stop = channel.onMessage((message) => {
        if (message.almadarChannel === 'frame') {
          if (message.id === id) sink.frame(message.eventId, message.data);
        } else if (message.almadarChannel === 'feed-opened') {
          if (message.id === id) sink.opened();
        } else if (message.almadarChannel === 'feed-closed') {
          if (message.id !== id) return;
          stop();
          sink.closed(message.refused);
        }
      });
      if (!closed) channel.post({ almadarChannel: 'open-feed', id, params, ...(since !== undefined ? { since } : {}) });
      return () => {
        stop();
        if (!closed) channel.post({ almadarChannel: 'close-feed', id });
      };
    },
  };
}

function refusalBody(refusal: ChannelRefusal): string {
  return JSON.stringify({ error: refusal.error, ...(refusal.code !== undefined ? { code: refusal.code } : {}) });
}

function rebuildRefusal(refusal: ChannelRefusal, refusalOf: RefusalReader): Error {
  const read = refusalOf(refusal.status, refusalBody(refusal));
  if (read.ended !== undefined) return new SessionEndedError(read.ended);
  return new TransportStatusError(refusal.status, refusalBody(refusal));
}

function refusalOf(err: Error): ChannelRefusal | undefined {
  if (err instanceof SessionEndedError) return { status: SESSION_ENDED.status, code: SESSION_ENDED.code, error: err.message };
  if (err instanceof TransportStatusError) {
    return { status: err.status, ...(err.refusal?.code !== undefined ? { code: err.refusal.code } : {}), error: err.refusal?.error ?? err.bodyText };
  }
  return undefined;
}

export interface ServedChannel {
  stop(): void;
}

/** The host half: serve `transport` on `channel` for the program named `schemaName`. */
export function serveChannel(channel: TransportChannel, transport: EventTransport, options: { schemaName: string }): ServedChannel {
  const feeds = new Map<number, () => void>();
  let gone = false;
  const closeFeed = (id: number): void => {
    feeds.get(id)?.();
    feeds.delete(id);
  };
  const closeFeeds = (): void => {
    for (const id of [...feeds.keys()]) closeFeed(id);
  };
  // Heard before the messages: a view that left while the host was starting opens nothing.
  const unwatch = channel.onClose?.(() => {
    gone = true;
    closeFeeds();
  });
  const reply = (message: ChannelMessage): void => {
    if (!gone) channel.post(message);
  };
  const stop = channel.onMessage((message) => {
    if (message.almadarChannel === 'open-feed') {
      if (gone) return;
      const { id } = message;
      let ended = false;
      const close = transport.openFeed?.(message.since, message.params, {
        opened: () => reply({ almadarChannel: 'feed-opened', id }),
        closed: (refused) => {
          ended = true;
          closeFeed(id);
          try {
            reply({ almadarChannel: 'feed-closed', id, refused });
          } catch (error) {
            log.error('feed-closed:post-failed', { id, error: error instanceof Error ? error.message : String(error) });
          }
        },
        frame: (eventId, data) => channel.post({ almadarChannel: 'frame', id, data, ...(eventId !== undefined ? { eventId } : {}) }),
      });
      if (close === undefined) return;
      if (ended) close();
      else feeds.set(id, close);
      return;
    }
    if (message.almadarChannel === 'close-feed') {
      closeFeed(message.id);
      return;
    }
    if (message.almadarChannel === 'register') {
      reply({ almadarChannel: 'registered', id: message.id, held: message.schemaName === options.schemaName });
      return;
    }
    if (message.almadarChannel !== 'send') return;
    transport.send(message.orbitalName, message.request).then(
      (response) => reply({ almadarChannel: 'reply', id: message.id, response }),
      (err: Error) => {
        const refusal = refusalOf(err);
        reply({
          almadarChannel: 'reply',
          id: message.id,
          response: { success: false, transitioned: false, states: {}, emittedEvents: [], error: err.message },
          ...(refusal !== undefined ? { refusal } : {}),
        });
      },
    );
  });
  return {
    stop: () => {
      closeFeeds();
      unwatch?.();
      stop();
    },
  };
}

/**
 * A channel that listens from the moment it is wrapped and keeps what arrives until something
 * subscribes, then hands it over in order: a host that is still starting (an extension worker
 * waking up) serves the channel late without losing the view's first messages.
 */
export function holdUntilServed(channel: TransportChannel): TransportChannel {
  let held: ChannelMessage[] | undefined = [];
  const listeners: Array<(message: ChannelMessage) => void> = [];
  channel.onMessage((message) => {
    if (held !== undefined) held.push(message);
    else listeners.forEach((l) => l(message));
  });
  // A close is heard from the start too, and told to whoever subscribes after it.
  let closed = false;
  const closing = new Set<() => void>();
  channel.onClose?.(() => {
    closed = true;
    closing.forEach((l) => l());
  });
  return {
    post: (message) => channel.post(message),
    onMessage(listener) {
      listeners.push(listener);
      if (held !== undefined) {
        const early = held;
        held = undefined;
        early.forEach((m) => listeners.forEach((l) => l(m)));
      }
      return () => {
        const i = listeners.indexOf(listener);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    ...(channel.onClose !== undefined
      ? {
          onClose(listener: () => void) {
            if (closed) listener();
            else closing.add(listener);
            return () => { closing.delete(listener); };
          },
        }
      : {}),
  };
}
