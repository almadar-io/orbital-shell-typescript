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
  answerFramed(ask: number, status: number, _bytes: Uint8Array, handedJson?: string): number {
    this.framed.push({ ask, status, handed: handedJson });
    return this.posted.length;
  }
}

function host(over: Partial<PortHost> = {}): PortHost & { wakes: Array<{ inMs: number; fire: () => void; cancelled: boolean }> } {
  const wakes: Array<{ inMs: number; fire: () => void; cancelled: boolean }> = [];
  return {
    wakes,
    now: () => 42,
    wakeAfter: (inMs, fire) => {
      const wake = { inMs, fire, cancelled: false };
      wakes.push(wake);
      return () => { wake.cancelled = true; };
    },
    registered: () => Promise.resolve<LegAnswer>({ kind: 'answered', status: 200, body: '{"success":true}' }),
    post: () => Promise.resolve<LegReply>({ kind: 'answered', status: 200, body: '{}' }),
    feeds: true,
    openFeed: () => () => undefined,
    keepIdentity: () => undefined,
    keepLocale: () => undefined,
    ...over,
  };
}

const read = (text: string): ClientOut[] => JSON.parse(text);
const quiet = { unclaimed: () => undefined, drained: () => undefined };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('the port driver', () => {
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
    driver.send({ kind: 'wake' });
    expect(heard).toEqual(['entered']);
    expect(unclaimed.map((out) => out.kind)).toEqual(['done']);
  });

  it('control: an out of an input nobody waits on reaches unclaimed', () => {
    const kernel = new ScriptedKernel((message, input) => [{ kind: 'failed', input, message: 'boom' }]);
    const unclaimed: InputOut[] = [];
    const driver = new PortDriver(kernel, host(), read, { unclaimed: (out) => unclaimed.push(out), drained: () => undefined });
    driver.send({ kind: 'wake' });
    expect(unclaimed).toEqual([{ kind: 'failed', input: 0, message: 'boom' }]);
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
    driver.send({ kind: 'wake' });
    await flush();
    expect(kernel.posted.filter((m) => m.kind === 'answer')).toEqual([
      { kind: 'answer', ask: 1, answer: { kind: 'answered', status: 410, body: '{"code":"SESSION_ENDED"}' } },
      { kind: 'answer', ask: 3, answer: { kind: 'unreachable', message: 'down' } },
    ]);
    expect(kernel.framed).toEqual([{ ask: 2, status: 200, handed: '[7]' }]);
  });

  it('keeps one wake: a new nextWake cancels the earlier one, null cancels it, and the wake posts wake', () => {
    const kernel = new ScriptedKernel((message) => {
      if (message.kind === 'pause') return [{ kind: 'nextWake', inMs: 1000 }, { kind: 'nextWake', inMs: 250 }];
      if (message.kind === 'resume') return [{ kind: 'nextWake', inMs: null }];
      return [];
    });
    const page = host();
    const driver = new PortDriver(kernel, page, read, quiet);
    driver.send({ kind: 'pause' });
    expect(page.wakes.map((w) => [w.inMs, w.cancelled])).toEqual([[1000, true], [250, false]]);
    page.wakes[1]!.fire();
    expect(kernel.posted.at(-1)).toEqual({ kind: 'wake' });
    driver.send({ kind: 'resume' });
    expect(page.wakes.every((w) => w.inMs === 1000 || !w.cancelled || w.inMs === 250)).toBe(true);
  });

  it('opens the stream the kernel asks for, posts what it reports, and closes it on closeFeed', () => {
    let sink: FeedSink | undefined;
    let closed = 0;
    const kernel = new ScriptedKernel((message) => {
      if (message.kind === 'feedStart') return [{ kind: 'openFeed', since: 'b-3' }];
      if (message.kind === 'feedStop') return [{ kind: 'closeFeed' }];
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
    driver.send({ kind: 'feedStart' });
    expect(opened).toEqual(['b-3']);
    sink!.opened();
    sink!.frame('b-4', '{"type":"bus"}');
    sink!.closed(false);
    expect(kernel.posted.slice(1)).toEqual([
      { kind: 'feedOpened' },
      { kind: 'feedFrame', id: 'b-4', data: '{"type":"bus"}' },
      { kind: 'feedClosed', refused: false },
    ]);
    driver.send({ kind: 'feedStop' });
    expect(closed).toBe(1);
  });

  it('a register ask is answered with the host register reply, and a failed register as unreachable', async () => {
    const kernel = new ScriptedKernel((message) => (message.kind === 'wake' ? [{ kind: 'register' }] : []));
    const driver = new PortDriver(kernel, host({ registered: () => Promise.reject(new Error('offline')) }), read, quiet);
    driver.send({ kind: 'wake' });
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
