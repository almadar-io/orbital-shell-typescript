import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { createKvWebPort, type KvHostPort } from '@almadar/shell-browser/kv';
import { keepLocale, readKept } from '../src/lib/identity-cache';

let factory: IDBFactory;
const port = (): KvHostPort => createKvWebPort({ app: 'shop', locale: 'en', factory });

beforeEach(() => {
  factory = new IDBFactory();
});

describe('locale cache (G-CROSS-941)', () => {
  it('keeps the locale the kernel hands over and reads it back on the next visit', async () => {
    const identity = port();
    const session = port();
    await keepLocale(session, 'sl');
    expect(await readKept(identity, session)).toEqual({ locale: 'sl' });
  });

  it('an absent locale deletes the kept one', async () => {
    const session = port();
    await keepLocale(session, 'sl');
    await keepLocale(session, undefined);
    expect(await readKept(port(), session)).toEqual({});
  });

  it('control: the locale is read from the session store, not the identity store', async () => {
    const identity = port();
    await keepLocale(identity, 'sl');
    const fresh = createKvWebPort({ app: 'other', locale: 'en', factory });
    expect(await readKept(identity, fresh)).toEqual({});
  });

  it('a failed locale read throws naming the key', async () => {
    const broken: KvHostPort = { answer: async () => ({ error: { kind: 'unsupported', message: 'no IndexedDB' } }), close: () => undefined };
    await expect(readKept(port(), broken)).rejects.toThrow('kv: locale could not be read');
  });

  it('edge: a store that cannot be read says why, never that nothing was kept', async () => {
    const broken: KvHostPort = { answer: async () => ({ error: { kind: 'unsupported', message: 'no IndexedDB' } }), close: () => undefined };
    await expect(readKept(broken, broken)).rejects.toThrow('no IndexedDB');
  });
});
