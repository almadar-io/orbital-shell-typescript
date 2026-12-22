import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OrbitalDefinition, OrbitalEntity, OrbitalSchema } from '@almadar/core';
import { openBrowserStore as openStore } from '../../src/runtime/evaluation/browser-store-transport';
import { KernelEngine } from '@almadar/shell-runtime/kernel/engine';
import { CHANGE_LOG } from '@almadar/shell-browser/storage';
import { KERNEL_AVAILABLE, loadTestKernel, TEST_STAMP } from '../../src/test-support/kernel-engine';

const pick = (name: string): OrbitalEntity => ({
  name,
  persistence: 'persistent',
  collection: 'picks',
  browser: true,
  fields: [{ name: 'id', type: 'string', required: true }, { name: 'face', type: 'string' }],
});
const orbital = (name: string, entity: OrbitalEntity): OrbitalDefinition => ({ name, entity, traits: [], pages: [] });
const home = [orbital('Home', pick('HomePick'))];
const blog = [orbital('Blog', pick('BlogPick'))];

let factory: IDBFactory;
beforeEach(() => {
  factory = new IDBFactory();
});

async function openBrowserStore(database: string, orbitals: readonly OrbitalDefinition[], idb: IDBFactory) {
  const schema: OrbitalSchema = { name: 'site', ...TEST_STAMP, orbitals: [...orbitals] };
  return openStore(database, schema, await loadTestKernel(), idb);
}

async function seed(database: string, orbitals: readonly OrbitalDefinition[], entity: string, row: { id: string; face: string }): Promise<void> {
  const store = await openBrowserStore(database, orbitals, factory);
  await store?.create(entity, row);
  store?.close();
}

describe.skipIf(!KERNEL_AVAILABLE)('one browser database per app', () => {
  it('two programs of one app share the rows of a collection', async () => {
    await seed('almadar:site:en', home, 'HomePick', { id: 'p1', face: 'serif' });
    const store = await openBrowserStore('almadar:site:en', blog, factory);
    expect((await store?.list('BlogPick'))?.map((r) => r.id)).toEqual(['p1']);
    store?.close();
  });

  it('an_unlisted_entity_throws', async () => {
    const store = await openBrowserStore('almadar:site:en', blog, factory);
    await expect(store?.list('Ghost')).rejects.toThrow('"Ghost"');
    store?.close();
  });

  it("control: an entity and the kernel's store name for it both answer", async () => {
    await seed('almadar:site:en', blog, 'BlogPick', { id: 'p1', face: 'mono' });
    const store = await openBrowserStore('almadar:site:en', blog, factory);
    expect((await store?.list('picks'))?.map((r) => r.id)).toEqual(['p1']);
    expect((await store?.list('BlogPick'))?.map((r) => r.id)).toEqual(['p1']);
    store?.close();
  });
});

describe.skipIf(!KERNEL_AVAILABLE)("the object stores are the kernel's own list", () => {
  it('an entity with its own collection gets that collection as its store, and nothing else', async () => {
    const stores = KernelEngine.browserStores(await loadTestKernel(), { name: 'site', ...TEST_STAMP, orbitals: blog });
    expect(stores).toEqual({ BlogPick: 'picks' });
    const store = await openBrowserStore('almadar:site:en', blog, factory);
    store?.close();
    const names = await new Promise<string[]>((resolve, reject) => {
      const req = factory.open('almadar:site:en');
      req.onsuccess = () => {
        const found = [...req.result.objectStoreNames];
        req.result.close();
        resolve(found);
      };
      req.onerror = () => reject(req.error);
    });
    expect(names.sort()).toEqual([...Object.values(stores), CHANGE_LOG].sort());
  });
});
