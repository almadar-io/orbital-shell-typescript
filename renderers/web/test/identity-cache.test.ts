import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import { createKvWebPort, type KvHostPort } from '@almadar/shell-browser/kv';
import { keepIdentity, readKept } from '../src/lib/identity-cache';

let factory: IDBFactory;
const port = (): KvHostPort => createKvWebPort({ app: 'shop', locale: 'en', factory });
const ada = { user: { id: 'u1', name: 'Ada' } };

beforeEach(() => {
  factory = new IDBFactory();
});

describe('identity cache', () => {
  it('keeps the identity the kernel hands over and reads it back on the next visit', async () => {
    const store = port();
    await keepIdentity(store, ada);
    expect(await readKept(store, store)).toEqual({ identity: ada });
  });

  it('an absent identity deletes the kept one, so the next visit reads nothing', async () => {
    const store = port();
    await keepIdentity(store, ada);
    await keepIdentity(store, undefined);
    expect(await readKept(store, store)).toEqual({});
  });

  it('control: a first visit with nothing kept reads nothing', async () => {
    expect(await readKept(port(), port())).toEqual({});
  });

  it('a failed read throws naming the key, never "nothing kept"', async () => {
    const broken: KvHostPort = { answer: async () => ({ error: { kind: 'unsupported', message: 'no IndexedDB' } }), close: () => undefined };
    await expect(readKept(broken, broken)).rejects.toThrow('kv: last could not be read');
  });

  it('a stored value of the wrong type throws naming the key', async () => {
    const store = port();
    await store.answer('kv/put', ['identity', 'last', 7]);
    await expect(readKept(store, port())).rejects.toThrow('kv: last holds no readable text');
  });

  it('edge: a store that cannot be read says why, never that nothing was kept', async () => {
    const broken: KvHostPort = { answer: async () => ({ error: { kind: 'unsupported', message: 'no IndexedDB' } }), close: () => undefined };
    await expect(readKept(broken, broken)).rejects.toThrow('no IndexedDB');
  });
});
