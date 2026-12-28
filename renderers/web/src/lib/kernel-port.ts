/**
 * The web host of a client kernel's port (P-058 W12): it posts in, takes out and answers each out with raw I/O. The
 * order of the work, the session revival, the retries, the rollbacks, the live stream's reopen and replay checks and
 * every deadline are the kernel's; this module keeps only which caller waits on which input.
 *
 * @packageDocumentation
 */
import type { EventRequest } from '@almadar/core';
import type { ClientIn, ClientOut, FrameIdentity, HopBatch, LazyAnswer, LegAnswer, RefusedLazyFile, TrailEntry } from '@almadar/core/kernel-wire';
import type { LegReply } from '@almadar/shell-runtime/client/EventTransport';
import { createLogger } from '@almadar/logger';
import { perfEnabled, perfDispatchStages } from '../runtime/ui/perf';

const log = createLogger('almadar:ui:kernel-port');

/** The port calls of a `Kernel` (client role). */
export interface PortKernel {
  post(messageJson: string): number;
  run(nowMs: number): void;
  take(): string;
  dispatchStages(): string | undefined;
  answerFramed(ask: number, status: number, bytes: Uint8Array, handedJson?: string): number;
}

/**
 * A wasm32 panic aborts as a trap that cannot be caught, and every later call into that instance throws. The first
 * trap is reported to `onTrap`, once, so the page shows it as its failure; each call still throws.
 */
export function trapGuarded(kernel: PortKernel, onTrap: (error: Error) => void): PortKernel {
  let trapped = false;
  const guard = <T>(call: () => T): T => {
    try {
      return call();
    } catch (error) {
      if (!trapped && error instanceof WebAssembly.RuntimeError) {
        trapped = true;
        log.error('kernel-trapped', { error: error.message });
        onTrap(error);
      }
      throw error;
    }
  };
  return {
    post: (messageJson) => guard(() => kernel.post(messageJson)),
    run: (nowMs) => guard(() => kernel.run(nowMs)),
    take: () => guard(() => kernel.take()),
    dispatchStages: () => guard(() => kernel.dispatchStages()),
    answerFramed: (ask, status, bytes, handedJson) => guard(() => kernel.answerFramed(ask, status, bytes, handedJson)),
  };
}

/** What a live stream the port asked for tells it. */
export interface FeedSink {
  opened(): void;
  closed(refused: boolean): void;
  frame(id: string | undefined, data: string): void;
}

/** The raw I/O the port's outs ask of the page. */
export interface PortHost {
  /** The host's monotonic clock, in milliseconds. */
  now(): number;
  /** Call `fire` once, `inMs` from now; answers the cancel. */
  wakeAfter(inMs: number, fire: () => void): () => void;
  /** Call `fire` once, as the host draws its next picture; answers the cancel. */
  wakeAtPicture(fire: () => void): () => void;
  /** The program's register answer. */
  registered(): Promise<LegAnswer>;
  /** Post `leg` to `orbital` and answer the reply raw. */
  post(orbital: string, leg: EventRequest): Promise<LegReply>;
  /** The page has a live stream to open: a host without one never asks the kernel to start it. */
  readonly feeds: boolean;
  /** Mint a ticket and open the live stream, resuming after `since`; answers the close. */
  openFeed(since: string | undefined, sink: FeedSink): () => void;
  keepIdentity(identity: FrameIdentity | undefined): void;
  keepLocale(locale: string | undefined): void;
  keepTrails(trails: Record<string, TrailEntry[]>): void;
  /** Read the lazy programs `files` name, as text: one answer per file, in their order. */
  readLazy(files: readonly string[]): Promise<LazyAnswer[]>;
}

/** `answers` with each file a kernel did not take answered unreadable, for that file alone. */
export function refusedUnread(files: readonly string[], answers: readonly LazyAnswer[], refused: readonly RefusedLazyFile[]): LazyAnswer[] {
  return answers.map((answer, at): LazyAnswer => {
    const left = refused.find(({ file }) => file === files[at]);
    return left === undefined ? answer : { kind: 'unreadable', message: left.reason };
  });
}

/** Read every one of `files` with `read` at once: one that cannot be read answers unreadable and keeps no other out. */
export function readEach(files: readonly string[], read: (file: string) => Promise<LazyAnswer>): Promise<LazyAnswer[]> {
  return Promise.all(files.map((file) => read(file).catch((error: Error): LazyAnswer => ({ kind: 'unreadable', message: error.message }))));
}

/** An out that belongs to one input. */
export type InputOut = Extract<ClientOut, { input: number }>;

export type InputSink = (out: InputOut) => void;

/** The sink of a fire-and-forget input: its folds and `done` settle silently, a failure still logs. */
export const sinklessInput: InputSink = (out) => {
  if (out.kind === 'failed') log.error('port-input-failed', { input: out.input, ...(out.orbital !== undefined ? { orbital: out.orbital } : {}), message: out.message });
};

function belongsToInput(out: ClientOut): out is InputOut {
  return 'input' in out;
}

export class PortDriver {
  private readonly sinks = new Map<number, InputSink>();
  private draining = false;
  private again = false;
  private cancelWake: (() => void) | undefined;
  private closeStream: (() => void) | undefined;
  /** Makes the sink of each `wake` the port asked for. */
  wakeSink: (() => InputSink) | undefined;
  /** Makes the sink of each live frame posted. */
  feedSink: (() => InputSink) | undefined;
  /** Makes the sink of a page the kernel opens on its own (the open page entering again). */
  pageSink: (() => InputSink) | undefined;
  /** Hears the traits whose output the page reports (`shown`). */
  watchSink: ((traits: readonly string[]) => void) | undefined;
  /** Hears the kernel take its notice away. */
  noticeClearedSink: (() => void) | undefined;
  /** Hears each batch of hops the kernel traced. */
  tracedSink: ((batch: HopBatch) => void) | undefined;

  constructor(
    private readonly kernel: PortKernel,
    /** The host of the newest client over this kernel: a page that replaces another keeps its kernel and answers here. */
    public host: PortHost,
    private readonly read: (outsJson: string) => ClientOut[],
    private readonly hooks: { unclaimed(out: InputOut): void; drained(): void },
  ) {}

  /** Post `message`; `sink` (default `sinklessInput`) hears every out of the input it becomes, until its last (`done`, `failed`, or `entered` for an enter). */
  send(message: ClientIn, sink: InputSink = sinklessInput): number {
    const input = this.kernel.post(JSON.stringify(message));
    this.sinks.set(input, sink);
    this.drain();
    return input;
  }

  private drain(): void {
    if (this.draining) {
      this.again = true;
      return;
    }
    this.draining = true;
    try {
      do {
        this.again = false;
        this.kernel.run(this.host.now());
        const outs = this.read(this.kernel.take());
        if (perfEnabled()) perfDispatchStages(this.kernel.dispatchStages());
        for (const out of outs) this.handle(out);
        this.hooks.drained();
      } while (this.again);
    } finally {
      this.draining = false;
    }
  }

  private answer(ask: number, reply: LegReply): void {
    if (reply.kind === 'framed') {
      this.kernel.answerFramed(ask, reply.status, reply.head, JSON.stringify(reply.handed));
      this.drain();
      return;
    }
    this.send({ kind: 'answer', ask, answer: reply });
  }

  /** Post one wake at the first the kernel named: the instant `inMs` from now, or the next picture. */
  private armWake(inMs: number | null, picture: boolean): () => void {
    const cancels: Array<() => void> = [];
    const cancel = (): void => cancels.forEach((stop) => stop());
    const fire = (atPicture: boolean) => (): void => {
      cancel();
      this.cancelWake = undefined;
      this.send({ kind: 'wake', picture: atPicture }, this.wakeSink?.());
    };
    if (inMs !== null) cancels.push(this.host.wakeAfter(inMs, fire(false)));
    if (picture) cancels.push(this.host.wakeAtPicture(fire(true)));
    return cancel;
  }

  private handle(out: ClientOut): void {
    switch (out.kind) {
      case 'register':
        this.host.registered().then(
          (answer) => this.send({ kind: 'registered', answer }),
          (error: Error) => this.send({ kind: 'registered', answer: { kind: 'unreachable', message: error.message } }),
        );
        return;
      case 'post':
        this.host.post(out.orbital, out.leg).then(
          (reply) => this.answer(out.ask, reply),
          (error: Error) => this.answer(out.ask, { kind: 'unreachable', message: error.message }),
        );
        return;
      case 'nextWake':
        this.cancelWake?.();
        this.cancelWake = this.armWake(out.inMs, out.picture);
        return;
      case 'openFeed':
        this.closeStream?.();
        this.closeStream = this.host.openFeed(out.since, {
          opened: () => this.send({ kind: 'feedOpened' }),
          closed: (refused) => this.send({ kind: 'feedClosed', refused }),
          frame: (id, data) => this.send({ kind: 'feedFrame', ...(id !== undefined ? { id } : {}), data }, this.feedSink?.()),
        });
        return;
      case 'closeFeed':
        this.closeStream?.();
        this.closeStream = undefined;
        return;
      case 'keepIdentity':
        this.host.keepIdentity(out.identity);
        return;
      case 'keepLocale':
        this.host.keepLocale(out.locale);
        return;
      case 'keepTrails':
        this.host.keepTrails(out.trails);
        return;
      case 'noticeCleared':
        this.noticeClearedSink?.();
        return;
      case 'watch':
        this.watchSink?.(out.traits);
        return;
      case 'traced':
        this.tracedSink?.(out.batch);
        return;
      case 'readLazy':
        this.host.readLazy(out.files).then(
          (answers) => this.send({ kind: 'lazyRead', ask: out.ask, answers }),
          (error: Error) => this.send({ kind: 'lazyRead', ask: out.ask, answers: out.files.map((): LazyAnswer => ({ kind: 'unreadable', message: error.message })) }),
        );
        return;
    }
    if (!belongsToInput(out)) {
      log.error('port-out-unknown', { out: JSON.stringify(out) });
      return;
    }
    if (out.kind === 'page' && !this.sinks.has(out.input) && this.pageSink !== undefined) this.sinks.set(out.input, this.pageSink());
    const sink = this.sinks.get(out.input);
    if (out.kind === 'done' || out.kind === 'failed' || out.kind === 'entered') this.sinks.delete(out.input);
    if (sink !== undefined) sink(out);
    else this.hooks.unclaimed(out);
  }
}
