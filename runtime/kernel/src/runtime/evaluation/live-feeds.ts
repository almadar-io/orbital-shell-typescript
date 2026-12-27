/**
 * A host's `program/live` feeds: what the kernel releases goes to each open feed as the kernel answers it for
 * that feed's client. The host holds the sinks and nothing else.
 */
import type { JsonValue } from '@almadar/core';
import type { FrameDelta, LiveBroadcastItem } from '@almadar/core/kernel-wire';
import type { KernelEngine, KernelReleased } from '../../kernel/engine.js';

export interface LiveFeedReader {
  message(frame: JsonValue): void;
  failed(error: Error): void;
}

export class LiveFeeds {
  private readonly anonymous = new Set<(item: LiveBroadcastItem) => void>();
  private readonly streams = new Map<number, LiveFeedReader>();

  /** Open the feed of `clientId` (the anonymous viewer with none), resumed after `since`; answers its close. */
  open(engine: () => KernelEngine, clientId: string | undefined, since: string | undefined, reader: LiveFeedReader): () => void {
    if (clientId === undefined) {
      const receive = (item: LiveBroadcastItem): void => {
        let frame: JsonValue | undefined;
        try {
          frame = engine().liveItemForClient(item);
        } catch (error) {
          reader.failed(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        if (frame !== undefined) this.deliver(reader, frame);
      };
      this.anonymous.add(receive);
      return () => { this.anonymous.delete(receive); };
    }
    const opened = engine();
    const stream = opened.openLiveStream(clientId, since);
    this.streams.set(stream, reader);
    this.drain(opened, stream);
    return () => {
      this.streams.delete(stream);
      opened.closeLiveStream(stream);
    };
  }

  /** Release `item` in the kernel's order and send what it released. */
  publish(engine: KernelEngine | null, item: LiveBroadcastItem): void {
    if (engine === null) {
      this.send([item]);
      return;
    }
    this.sendReleased(engine, engine.liveRelease(item));
  }

  /** A response answered straight to its tab moved its session's versions on: the kernel releases the pushes waiting behind them. */
  directAnswered(engine: KernelEngine, frames: FrameDelta): void {
    this.sendReleased(engine, engine.liveDirectAnswered(frames));
  }

  /** Read every open stream: a frame the kernel finished after the call that published it is waiting there. */
  drainAll(engine: KernelEngine): void {
    for (const stream of this.streams.keys()) this.drain(engine, stream);
  }

  private sendReleased(engine: KernelEngine, released: KernelReleased): void {
    this.send(released.items);
    for (const stream of released.streams) this.drain(engine, stream);
  }

  private send(items: LiveBroadcastItem[]): void {
    for (const item of items) {
      for (const receive of this.anonymous) receive(item);
    }
  }

  /** Hand stream `stream`'s reader the frames the kernel has for it. A failed read is that stream's failure alone. */
  private drain(engine: KernelEngine, stream: number): void {
    const reader = this.streams.get(stream);
    if (reader === undefined) return;
    for (;;) {
      let frame: ReturnType<KernelEngine['liveStreamNext']>;
      try {
        frame = engine.liveStreamNext(stream);
      } catch (error) {
        reader.failed(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      if (frame === undefined || !this.deliver(reader, frame)) return;
    }
  }

  /** A reader that throws fails its own feed: the publisher and the other feeds go on. */
  private deliver(reader: LiveFeedReader, frame: JsonValue): boolean {
    try {
      reader.message(frame);
      return true;
    } catch (error) {
      reader.failed(error instanceof Error ? error : new Error(String(error)));
      return false;
    }
  }
}
