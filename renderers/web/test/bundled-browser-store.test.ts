/**
 * `openBundledBrowserStore` hands the resolved program to the kernel, which validates it on register: the host never
 * parses it (G-ORBITAL-SHELL-TYPESCRIPT-088, a 37 MB program ran a zod parse out of a 4 GB heap).
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { type OrbitalDefinition, type OrbitalEntity, type OrbitalSchema } from '@almadar/core';
import { openBrowserStore as openStore, openBundledBrowserStore } from '../src/runtime/index.js';
import { KERNEL_AVAILABLE, loadTestKernel, TEST_STAMP } from '../src/test-support/kernel-engine.js';

const unparsable: OrbitalSchema = JSON.parse('{"name":5,"orbitals":[]}');

describe.skipIf(!KERNEL_AVAILABLE)('openBundledBrowserStore', () => {
  it('opens the program as given, without a parse of its own', async () => {
    const kernel = await loadTestKernel();
    await expect(openBundledBrowserStore(unparsable, kernel)).rejects.toThrow('declares no browser-stored entity');
  });
});

const stored = (name: string, collection?: string): OrbitalEntity => ({
  name,
  persistence: 'persistent',
  browser: true,
  ...(collection !== undefined ? { collection } : {}),
  fields: [{ name: 'id', type: 'string', required: true }],
});
const orbital = (name: string, entity: OrbitalEntity): OrbitalDefinition => ({ name, entity, traits: [], pages: [] });
async function openBrowserStore(name: string, orbitals: OrbitalDefinition[]) {
  return openStore(name, { name: 'bundled', ...TEST_STAMP, orbitals }, await loadTestKernel());
}
const dbName = () => `bs-${Math.random()}`;

function storeNames(name: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => {
      const names = [...req.result.objectStoreNames].sort();
      req.result.close();
      resolve(names);
    };
    req.onerror = () => reject(req.error);
  });
}

describe.skipIf(!KERNEL_AVAILABLE)('openBrowserStore files rows by collection', () => {
  it('entities bound to one collection share its rows across pages and reopens', async () => {
    const name = dbName();
    const home = await openBrowserStore(name, [orbital('Home', stored('HomeOsamaTypePick', 'osama_type_picks'))]);
    await home?.create('HomeOsamaTypePick', { id: 'pick', face: 'serif' });
    home?.close();
    const blog = await openBrowserStore(name, [orbital('Blog', stored('BlogOsamaTypePick', 'osama_type_picks'))]);
    expect(await blog?.list('BlogOsamaTypePick')).toMatchObject([{ id: 'pick', face: 'serif' }]);
    blog?.close();
  });

  it('control: entities on different collections keep separate rows', async () => {
    const name = dbName();
    const store = await openBrowserStore(name, [orbital('A', stored('Pick', 'picks_a')), orbital('B', stored('Other', 'picks_b'))]);
    await store?.create('Pick', { id: 'one' });
    expect(await store?.list('Other')).toEqual([]);
    store?.close();
  });

  it('control: an entity with no collection files its rows under its own name', async () => {
    const name = dbName();
    const store = await openBrowserStore(name, [orbital('A', stored('Loose'))]);
    await store?.create('Loose', { id: 'one' });
    store?.close();
    expect(await storeNames(name)).toContain('Loose');
  });
});
