// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { createElement, type ReactNode } from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OrbitalDefinition, OrbitalEntity, OrbitalSchema } from '@almadar/core';
import { useBrowserStore } from '../../src/hooks/circuit/useBrowserStore';
import { KernelEngineContext, kernelEngine } from '../../src/providers/KernelEngineContext';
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

describe.skipIf(!KERNEL_AVAILABLE)('a language switch keeps the open store', () => {
  const late: OrbitalEntity = { ...pick('LatePick'), collection: 'late', instances: [{ id: 'en-1', face: 'serif' }], localeInstances: { ar: [{ id: 'ar-1', face: 'naskh' }] } };
  const site: OrbitalSchema = {
    name: 'site',
    ...TEST_STAMP,
    orbitals: blog,
    lazyPages: [{ path: '/late', name: 'LatePage', orbital: 'Late', orbRef: 'lazy/Late.orb', traits: [], browserStores: { LatePick: 'late' } }],
  };

  async function opened() {
    globalThis.indexedDB = factory;
    const kernel = await loadTestKernel();
    const engine = kernelEngine(async () => kernel, {});
    const seen: string[] = [];
    const hook = renderHook(({ app, locale }: { app: string; locale: string }) => {
      const state = useBrowserStore(app, site, locale);
      seen.push(state.status);
      return state;
    }, {
      initialProps: { app: 'site', locale: 'en' },
      wrapper: ({ children }: { children: ReactNode }) => createElement(KernelEngineContext.Provider, { value: engine }, children),
    });
    await waitFor(() => expect(hook.result.current.status).toBe('ready'));
    return { ...hook, seen };
  }

  it('a_language_switch_reopens_nothing_and_later_rows_are_written_in_the_new_language', async () => {
    const { result, rerender, unmount, seen } = await opened();
    const before = result.current;
    const from = seen.length;
    rerender({ app: 'site', locale: 'ar' });
    expect(seen.slice(from)).not.toContain('opening');
    expect(result.current).toBe(before);
    if (result.current.status !== 'ready') throw new Error(result.current.status);
    await result.current.seed({ name: 'site', ...TEST_STAMP, orbitals: [orbital('Late', late)] });
    expect((await result.current.store.list('LatePick')).map((row) => row.id)).toEqual(['ar-1']);
    unmount();
  });

  it('control: another app opens its own store', async () => {
    const { result, rerender, unmount, seen } = await opened();
    const before = result.current;
    const from = seen.length;
    rerender({ app: 'other', locale: 'en' });
    expect(seen.slice(from)).toContain('opening');
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current).not.toBe(before);
    unmount();
  });
});

/** The real kernel, answering `browserStores` with a store the program's declarations do not show. */
async function kernelNamingAStore() {
  const real = await loadTestKernel();
  class Server extends real.Server {
    override contractQuery(query: string): string {
      return query.includes('browserStores') ? '{"Ghost":"ghost"}' : super.contractQuery(query);
    }
  }
  return { ...real, Server };
}

const unflagged = [orbital('Plain', { name: 'Plain', persistence: 'runtime', fields: [{ name: 'id', type: 'string', required: true }] })];

describe.skipIf(!KERNEL_AVAILABLE)('the kernel alone says which entities are browser-stored', () => {
  it('a store the kernel names is answered for a program that declares none', async () => {
    const stores = KernelEngine.browserStores(await kernelNamingAStore(), { name: 'site', ...TEST_STAMP, orbitals: unflagged });
    expect(stores).toEqual({ Ghost: 'ghost' });
  });

  it('the hook opens what the kernel names', async () => {
    globalThis.indexedDB = factory;
    const kernel = await kernelNamingAStore();
    const engine = kernelEngine(async () => kernel, {});
    const schema: OrbitalSchema = { name: 'site', ...TEST_STAMP, orbitals: unflagged };
    const { result, unmount } = renderHook(() => useBrowserStore('site', schema), {
      wrapper: ({ children }: { children: ReactNode }) => createElement(KernelEngineContext.Provider, { value: engine }, children),
    });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    unmount();
  });

  it('a program with no store never shows the opening state once the kernel is installed', async () => {
    const real = await loadTestKernel();
    const engine = kernelEngine(async () => real, {});
    await engine.loadModule();
    const schema: OrbitalSchema = { name: 'site', ...TEST_STAMP, orbitals: unflagged };
    const seen: string[] = [];
    const { unmount } = renderHook(() => seen.push(useBrowserStore('site', schema).status), {
      wrapper: ({ children }: { children: ReactNode }) => createElement(KernelEngineContext.Provider, { value: engine }, children),
    });
    expect(seen).not.toContain('opening');
    unmount();
  });
});
