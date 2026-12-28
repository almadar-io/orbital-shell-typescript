// The port driver: sinkless inputs and unclaimed outputs.
import { describe, expect, it } from 'vitest';
import { PortDriver, sinklessInput, type PortHost } from '../src/lib/kernel-port';

describe('sinklessInput', () => {
  const host: PortHost = {
    now: () => 0,
    wakeAfter: () => () => undefined,
    wakeAtPicture: () => () => undefined,
    registered: () => Promise.resolve({ kind: 'answered', status: 200, body: '{}' }),
    post: () => Promise.resolve({ kind: 'answered', status: 200, body: '{}' }),
    feeds: false,
    openFeed: () => () => undefined,
    keepIdentity: () => undefined,
    keepLocale: () => undefined,
    keepTrails: () => undefined,
    readLazy: () => Promise.resolve([{ kind: 'unreadable', message: 'none' }]),
  };
  const kernel = { post: () => 0, run: () => undefined, take: () => JSON.stringify([{ kind: 'done', input: 0 }]), dispatchStages: () => undefined, answerFramed: () => 0 };

  it('settles the done of a send with no sink silently', () => {
    const unclaimed: string[] = [];
    const driver = new PortDriver(kernel, host, (text) => JSON.parse(text), { unclaimed: (o) => unclaimed.push(o.kind), drained: () => undefined });
    driver.send({ kind: 'views', frames: false, feed: false });
    driver.send({ kind: 'views', frames: false, feed: false }, sinklessInput);
    expect(unclaimed).toEqual([]);
  });

  it('control: an out for an input never sent through the driver is reported unclaimed', () => {
    const unclaimed: string[] = [];
    const strayKernel = { ...kernel, take: () => JSON.stringify([{ kind: 'done', input: 99 }]) };
    const driver = new PortDriver(strayKernel, host, (text) => JSON.parse(text), { unclaimed: (o) => unclaimed.push(o.kind), drained: () => undefined });
    driver.send({ kind: 'views', frames: false, feed: false });
    expect(unclaimed).toEqual(['done']);
  });
});
