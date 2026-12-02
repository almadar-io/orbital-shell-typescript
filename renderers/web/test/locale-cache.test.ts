import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { createKvWebPort, type KvHostPort } from '@almadar/shell-browser/kv';
import { localeKeeper, seedCachedLocale, type LocaleKernel } from '../src/lib/identity-cache';

let factory: IDBFactory;
const port = (): KvHostPort => createKvWebPort({ app: 'shop', locale: 'en', factory });

function kernel(held: string | undefined): LocaleKernel & { seeded: string[]; held: string | undefined } {
  const k = {
    seeded: [] as string[],
    held,
    seedLocale(code: string): boolean { if (k.held !== undefined) return false; k.seeded.push(code); k.held = code; return true; },
    sessionLocale(): string | undefined { return k.held; },
  };
  return k;
}

beforeEach(() => {
  factory = new IDBFactory();
});

describe('locale cache (G-CROSS-941)', () => {
  it('keeps the locale a fold bound and seeds the next visit with it before its first paint', async () => {
    const store = port();
    const first = kernel('sl');
    await localeKeeper(first, store)();
    const next = kernel(undefined);
    await seedCachedLocale(next, store);
    expect(next.seeded).toEqual(['sl']);
  });

  it('a session that holds no locale any more deletes the kept one', async () => {
    const store = port();
    const k = kernel('sl');
    const keep = localeKeeper(k, store);
    await keep();
    k.held = undefined;
    await keep();
    const next = kernel(undefined);
    await seedCachedLocale(next, store);
    expect(next.seeded).toEqual([]);
  });

  it('control: a first visit with nothing kept seeds nothing, and an unchanged locale is not written again', async () => {
    const store = port();
    const k = kernel(undefined);
    await seedCachedLocale(k, store);
    expect(k.seeded).toEqual([]);
    k.held = 'sl';
    const keep = localeKeeper(k, store);
    expect(await keep()).toBe(true);
    expect(await keep()).toBe(false);
  });

  it('edge: a kv failure never blocks the boot', async () => {
    const broken: KvHostPort = { answer: async () => ({ error: { kind: 'unsupported', message: 'no IndexedDB' } }), close: () => undefined };
    const k = kernel(undefined);
    await seedCachedLocale(k, broken);
    expect(k.seeded).toEqual([]);
  });
});
