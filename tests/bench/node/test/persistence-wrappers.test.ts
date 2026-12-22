import { describe, expect, it } from 'vitest';
import type { EntityRow, PersistenceAdapter } from '@almadar/core';
import { captureFallbackNotices, CountingPersistence, LatencyPersistence, PlainPersistence } from '../src/persistence-wrappers.js';

/** An adapter that declares the optional members, with no store behind them. */
function capableAdapter(): PersistenceAdapter {
  const unused = async (): Promise<never> => { throw new Error('not called'); };
  const unusedSync = (): never => { throw new Error('not called'); };
  return {
    create: async (_t: string, data: EntityRow) => ({ id: String(data.id) }),
    update: async () => {},
    delete: async () => {},
    getById: async () => null,
    list: async () => [],
    queryPage: unused,
    queryCapabilities: unusedSync,
    writeWhere: unused,
    writeCapabilities: unusedSync,
  };
}

describe('persistence wrappers', () => {
  it('LatencyPersistence forwards the optional members the inner adapter declares', () => {
    const wrapped = new LatencyPersistence(capableAdapter(), 0);
    expect(typeof wrapped.writeWhere).toBe('function');
    expect(typeof wrapped.writeCapabilities).toBe('function');
    expect(typeof wrapped.queryPage).toBe('function');
  });

  it('control: PlainPersistence declares none of them, and LatencyPersistence over it forwards none', () => {
    const plain = new PlainPersistence(capableAdapter());
    expect(Object.keys(plain)).not.toContain('writeWhere');
    const wrapped = new LatencyPersistence(plain, 0);
    expect(wrapped.writeWhere).toBeUndefined();
    expect(wrapped.queryPage).toBeUndefined();
  });

  it('every wrapper hands the limit of a bounded read to the inner adapter', { timeout: 10_000 }, async () => {
    const asked: Array<number | undefined> = [];
    const inner: PersistenceAdapter = { ...capableAdapter(), list: async (_t: string, limit?: number) => { asked.push(limit); return []; } };
    for (const wrapped of [new LatencyPersistence(inner, 0), new CountingPersistence(inner), new PlainPersistence(inner)]) await wrapped.list('Task', 2);
    expect(asked).toEqual([2, 2, 2]);
  });

  it('control: a read with no limit reaches the inner adapter with none', { timeout: 10_000 }, async () => {
    const asked: Array<number | undefined> = [];
    const inner: PersistenceAdapter = { ...capableAdapter(), list: async (_t: string, limit?: number) => { asked.push(limit); return []; } };
    for (const wrapped of [new LatencyPersistence(inner, 0), new CountingPersistence(inner), new PlainPersistence(inner)]) await wrapped.list('Task');
    expect(asked).toEqual([undefined, undefined, undefined]);
  });

  it('counts fallback notices by kind and reason, console and JSON forms, and passes other output through', async () => {
    const { notices } = await captureFallbackNotices(async () => {
      console.warn('[almadar:runtime:pushdown]', 'kernel.write.pushdown-fallback', { reason: 'no-write-capability' });
      console.log(JSON.stringify({ message: 'kernel.fetch.pushdown-fallback', data: { reason: 'not-expressible' } }));
      console.warn('[x]', 'something else', {});
    });
    expect(notices).toEqual({ 'kernel.write.pushdown-fallback:no-write-capability': 1, 'kernel.fetch.pushdown-fallback:not-expressible': 1 });
  });
});
