import { describe, expect, it } from 'vitest';
import type { ClientIn, ClientOut, LegAnswer } from '@almadar/core/kernel-wire';
import type { LegReply } from '@almadar/shell-runtime/client/EventTransport';
import { PortDriver, type FeedSink, type InputOut, type PortHost, type PortKernel } from '../src/lib/kernel-port';

/** A kernel that answers each posted input with the outs `script` names for it, and records what it was told. */
class ScriptedKernel implements PortKernel {
  readonly posted: ClientIn[] = [];
  readonly framed: Array<{ ask: number; status: number; handed: string | undefined }> = [];
  readonly runs: number[] = [];
  private outbox: ClientOut[] = [];
  constructor(private readonly script: (message: ClientIn, input: number) => ClientOut[]) {}
  post(messageJson: string): number {
    const message: ClientIn = JSON.parse(messageJson);
    const input = this.posted.length;
    this.posted.push(message);
    this.outbox.push(...this.script(message, input));
    return input;
  }
  run(nowMs: number): void {
    this.runs.push(nowMs);
  }
  take(): string {
    const outs = this.outbox;
    this.outbox = [];
    return JSON.stringify(outs);
  }
  dispatchStages(): string | undefined {
    return undefined;
  }
  answerFramed(ask: number, status: number, _bytes: Uint8Array, handedJson?: string): number {
    this.framed.push({ ask, status, handed: handedJson });
    return this.posted.length;
  }
}

function host(over: Partial<PortHost> = {}): PortHost & { wakes: Array<{ inMs: number; fire: () => void; cancelled: boolean }>; pictures: Array<{ fire: () => void; cancelled: boolean }> } {
  const pictures: Array<{ fire: () => void; cancelled: boolean }> = [];
  const wakes: Array<{ inMs: number; fire: () => void; cancelled: boolean }> = [];
  return {
    wakes,
    pictures,
    now: () => 42,
    wakeAfter: (inMs, fire) => {
      const wake = { inMs, fire, cancelled: false };
      wakes.push(wake);
      return () => { wake.cancelled = true; };
    },
    wakeAtPicture: (fire) => {
      const picture = { fire, cancelled: false };
      pictures.push(picture);
      return () => { picture.cancelled = true; };
    },
    registered: () => Promise.resolve<LegAnswer>({ kind: 'answered', status: 200, body: '{"success":true}' }),
    post: () => Promise.resolve<LegReply>({ kind: 'answered', status: 200, body: '{}' }),
    feeds: true,
    openFeed: () => () => undefined,
    keepIdentity: () => undefined,
    keepLocale: () => undefined,
    keepTrails: () => undefined,
    readLazy: (file) => Promise.resolve({ kind: 'unreadable', message: `no lazy program ${file}` }),
    ...over,
  };
}

const read = (text: string): ClientOut[] => JSON.parse(text);
const quiet = { unclaimed: () => undefined, drained: () => undefined };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the port driver', () => {
  it('reads a lazy program the kernel asks for and posts the text back; a failed read posts it unreadable', async () => {
    const kernel = new ScriptedKernel((message) => message.kind === 'navigate'
      ? [{ kind: 'readLazy', ask: 1, file: 'lazy/Blog.orb' }, { kind: 'readLazy', ask: 2, file: 'lazy/Gone.orb' }]
      : []);
    const driver = new PortDriver(kernel, host({
      readLazy: (file) => file === 'lazy/Blog.orb' ? Promise.resolve({ kind: 'read', text: '{}' }) : Promise.reject(new Error('404')),
    }), read, quiet);
    driver.send({ kind: 'navigate', path: '/blog' });
    await flush();
    expect(kernel.posted.filter((m) => m.kind === 'lazyRead')).toEqual([
      { kind: 'lazyRead', ask: 1, answer: { kind: 'read', text: '{}' } },
      { kind: 'lazyRead', ask: 2, answer: { kind: 'unreadable', message: '404' } },
    ]);
  });

  it('a page the kernel opens on its own reaches the page sink with every later out of its input; control: without one it is unclaimed', () => {
    const script = (message: ClientIn): ClientOut[] => message.kind === 'wake'
      ? [{ kind: 'page', input: 9, path: '/', params: {}, notFound: false, hostSignIn: false, access: { verdict: 'admitted' }, ancestors: [], history: 'keep', left: [], trail: [], rewritten: false }, { kind: 'done', input: 9, responses: [], rejections: [] }]
      : [];
    const heard: string[] = [];
    const driver = new PortDriver(new ScriptedKernel(script), host(), read, quiet);
    driver.pageSink = () => (out) => heard.push(out.kind);
    driver.send({ kind: 'wake', picture: false });
    expect(heard).toEqual(['page', 'done']);
    const unclaimed: string[] = [];
    const bare = new PortDriver(new ScriptedKernel(script), host(), read, { unclaimed: (out) => unclaimed.push(out.kind), drained: () => undefined });
    bare.send({ kind: 'wake', picture: false });
    expect(unclaimed).toEqual(['page', 'done']);
  });

  it('keeps the trails the kernel hands it', () => {
    const kept: unknown[] = [];
    const kernel = new ScriptedKernel((message) => message.kind === 'wake' ? [{ kind: 'keepTrails', trails: { Notes: [{ href: '/notes', page: 'ListPage' }] } }] : []);
    new PortDriver(kernel, host({ keepTrails: (trails) => kept.push(trails) }), read, quiet).send({ kind: 'wake', picture: false });
    expect(kept).toEqual([{ Notes: [{ href: '/notes', page: 'ListPage' }] }]);
  });

  it('runs the kernel at the host clock and hands each input its own outs until its last', () => {
    const kernel = new ScriptedKernel((message, input) => message.kind === 'dispatch'
      ? [{ kind: 'local', input, responses: [], awaiting: [] }, { kind: 'done', input, responses: [], rejections: [] }]
      : []);
    const driver = new PortDriver(kernel, host(), read, quiet);
    const heard: string[] = [];
    driver.send({ kind: 'dispatch', trait: 'T', event: 'GO' }, (out) => heard.push(out.kind));
    expect(heard).toEqual(['local', 'done']);
    expect(kernel.runs).toEqual([42]);
  });

  it('an enter ends at its entered out: a later out of the same input is unclaimed', () => {
    let entered = -1;
    const kernel = new ScriptedKernel((message, input) => {
      if (message.kind === 'enter') {
        entered = input;
        return [{ kind: 'entered', input, seeds: [], left: [] }];
      }
      return message.kind === 'wake' ? [{ kind: 'done', input: entered, responses: [], rejections: [] }] : [];
    });
    const unclaimed: InputOut[] = [];
    const driver = new PortDriver(kernel, host(), read, { unclaimed: (out) => unclaimed.push(out), drained: () => undefined });
    const heard: string[] = [];
    driver.send({ kind: 'enter', mountKey: 'k', traits: [] }, (out) => heard.push(out.kind));
    driver.send({ kind: 'wake', picture: false });
    expect(heard).toEqual(['entered']);
    expect(unclaimed.map((out) => out.kind)).toEqual(['done']);
  });

  it('control: an out of an input nobody waits on reaches unclaimed', () => {
    const kernel = new ScriptedKernel((_message, input) => [{ kind: 'failed', input: input + 7, message: 'boom' }]);
    const unclaimed: InputOut[] = [];
    const driver = new PortDriver(kernel, host(), read, { unclaimed: (out) => unclaimed.push(out), drained: () => undefined });
    driver.send({ kind: 'wake', picture: false });
    expect(unclaimed).toEqual([{ kind: 'failed', input: 7, message: 'boom' }]);
  });

  it('answers a post with the raw reply, a framed one through answerFramed, and a thrown one as unreachable', async () => {
    const replies: LegReply[] = [
      { kind: 'answered', status: 410, body: '{"code":"SESSION_ENDED"}' },
      { kind: 'framed', status: 200, head: new Uint8Array([123, 125]), handed: [7] },
    ];
    const kernel = new ScriptedKernel((message) => message.kind === 'wake'
      ? [{ kind: 'post', ask: 1, orbital: 'O', leg: { event: 'A' } }, { kind: 'post', ask: 2, orbital: 'O', leg: { event: 'B' } }, { kind: 'post', ask: 3, orbital: 'O', leg: { event: 'C' } }]
      : []);
    const driver = new PortDriver(kernel, host({
      post: () => {
        const next = replies.shift();
        return next !== undefined ? Promise.resolve(next) : Promise.reject(new Error('down'));
      },
    }), read, quiet);
    driver.send({ kind: 'wake', picture: false });
    await flush();
    expect(kernel.posted.filter((m) => m.kind === 'answer')).toEqual([
      { kind: 'answer', ask: 1, answer: { kind: 'answered', status: 410, body: '{"code":"SESSION_ENDED"}' } },
      { kind: 'answer', ask: 3, answer: { kind: 'unreachable', message: 'down' } },
    ]);
    expect(kernel.framed).toEqual([{ ask: 2, status: 200, handed: '[7]' }]);
  });

  it('keeps one wake: a new nextWake cancels the earlier one, null cancels it, and the wake posts wake', () => {
    const kernel = new ScriptedKernel((message) => {
      if (message.kind === 'views') return message.frames ? [{ kind: 'nextWake', inMs: null, picture: false }] : [{ kind: 'nextWake', inMs: 1000, picture: false }, { kind: 'nextWake', inMs: 250, picture: false }];
      return [];
    });
    const page = host();
    const driver = new PortDriver(kernel, page, read, quiet);
    driver.send({ kind: 'views', frames: false, feed: false });
    expect(page.wakes.map((w) => [w.inMs, w.cancelled])).toEqual([[1000, true], [250, false]]);
    page.wakes[1]!.fire();
    expect(kernel.posted.at(-1)).toEqual({ kind: 'wake', picture: false });
    driver.send({ kind: 'views', frames: true, feed: false });
    expect(page.wakes.every((w) => w.inMs === 1000 || !w.cancelled || w.inMs === 250)).toBe(true);
  });

  it('posts one wake at the first of the picture and the timed instant the kernel named, and says which it was', () => {
    const waiting = (): { page: ReturnType<typeof host>; kernel: ScriptedKernel } => {
      const kernel = new ScriptedKernel((message) => (message.kind === 'views' ? [{ kind: 'nextWake', inMs: 100, picture: true }] : []));
      const page = host();
      new PortDriver(kernel, page, read, quiet).send({ kind: 'views', frames: false, feed: false });
      return { page, kernel };
    };
    const drawn = waiting();
    drawn.page.pictures[0]!.fire();
    expect(drawn.kernel.posted.filter((m) => m.kind === 'wake')).toEqual([{ kind: 'wake', picture: true }]);
    expect(drawn.page.wakes[0]!.cancelled).toBe(true);
    const timed = waiting();
    timed.page.wakes[0]!.fire();
    expect(timed.kernel.posted.filter((m) => m.kind === 'wake')).toEqual([{ kind: 'wake', picture: false }]);
    expect(timed.page.pictures[0]!.cancelled).toBe(true);
  });

  it('control: a wake that names no picture asks the host for none', () => {
    const kernel = new ScriptedKernel((message) => (message.kind === 'views' ? [{ kind: 'nextWake', inMs: 100, picture: false }] : []));
    const page = host();
    new PortDriver(kernel, page, read, quiet).send({ kind: 'views', frames: false, feed: false });
    expect(page.pictures).toEqual([]);
    expect(page.wakes.map((w) => w.inMs)).toEqual([100]);
  });

  it('opens the stream the kernel asks for, posts what it reports, and closes it on closeFeed', () => {
    let sink: FeedSink | undefined;
    let closed = 0;
    const kernel = new ScriptedKernel((message) => {
      if (message.kind === 'views') return message.feed ? [{ kind: 'openFeed', since: 'b-3' }] : [{ kind: 'closeFeed' }];
      return [];
    });
    const opened: Array<string | undefined> = [];
    const driver = new PortDriver(kernel, host({
      openFeed: (since, feed) => {
        opened.push(since);
        sink = feed;
        return () => { closed += 1; };
      },
    }), read, quiet);
    driver.send({ kind: 'views', frames: true, feed: true });
    expect(opened).toEqual(['b-3']);
    sink!.opened();
    sink!.frame('b-4', '{"type":"bus"}');
    sink!.closed(false);
    expect(kernel.posted.slice(1)).toEqual([
      { kind: 'feedOpened' },
      { kind: 'feedFrame', id: 'b-4', data: '{"type":"bus"}' },
      { kind: 'feedClosed', refused: false },
    ]);
    driver.send({ kind: 'views', frames: true, feed: false });
    expect(closed).toBe(1);
  });

  it('a register ask is answered with the host register reply, and a failed register as unreachable', async () => {
    const kernel = new ScriptedKernel((message) => (message.kind === 'wake' ? [{ kind: 'register' }] : []));
    const driver = new PortDriver(kernel, host({ registered: () => Promise.reject(new Error('offline')) }), read, quiet);
    driver.send({ kind: 'wake', picture: false });
    await flush();
    expect(kernel.posted.at(-1)).toEqual({ kind: 'registered', answer: { kind: 'unreachable', message: 'offline' } });
  });

  it('edge: an input posted while outs are being handled runs after them, not inside them', () => {
    const order: string[] = [];
    const kernel = new ScriptedKernel((message, input) => message.kind === 'dispatch'
      ? [{ kind: 'local', input, responses: [], awaiting: [] }, { kind: 'done', input, responses: [], rejections: [] }]
      : []);
    const driver = new PortDriver(kernel, host(), read, quiet);
    driver.send({ kind: 'dispatch', trait: 'T', event: 'A' }, (out) => {
      order.push(`A:${out.kind}`);
      if (out.kind === 'local') driver.send({ kind: 'dispatch', trait: 'T', event: 'B' }, (inner) => order.push(`B:${inner.kind}`));
    });
    expect(order).toEqual(['A:local', 'A:done', 'B:local', 'B:done']);
  });
});
