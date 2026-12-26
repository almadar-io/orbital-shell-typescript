/**
 * Opens the browser store for a program's `[persistent: x, browser]`
 * entities, one database per app and viewer locale. `none` when the program declares none; the database holds the rows, the kernel reads, queries and decides every write; a failure to open is a state
 * the host shows, never a silent fallback to another store.
 */
import { useEffect, useMemo, useState } from 'react';
import type { OrbitalEntity, OrbitalSchema } from '@almadar/core';
import { orbitalInlineEntities, storesRowsInBrowser } from '@almadar/core';
import { browserStoreName, openBrowserStore } from '../../runtime';
import { seedBrowserStore } from '../../runtime/evaluation/persisted-memory';
import { KernelLoaderMissingError, useKernelEngine } from '../../providers/KernelEngineContext';
import type { BrowserStore } from '../../runtime/evaluation/browser-store-transport';
import type { PersistenceAdapter } from '@almadar/core';

export type BrowserStoreState =
  | { status: 'none' }
  | { status: 'opening' }
  /** `entityTypes`: the entities the kernel names a browser store for. `seed`: a page's program was read; the first visit to a store it brings writes the store's declared rows. */
  | { status: 'ready'; store: PersistenceAdapter; entityTypes: ReadonlySet<string>; seed: (program: OrbitalSchema) => Promise<void> }
  /** `needed`: the program runs entities of the store from its start; otherwise only a page that brings them needs it. */
  | { status: 'failed'; error: Error; needed: boolean };

function browserEntities(schema: OrbitalSchema): OrbitalEntity[] {
  return schema.orbitals.flatMap(orbitalInlineEntities).filter(storesRowsInBrowser);
}

export function useBrowserStore(appName: string, schema: OrbitalSchema, locale?: string): BrowserStoreState {
  const entities = useMemo(() => browserEntities(schema), [schema]);
  const declares = entities.length > 0 || (schema.lazyPages ?? []).some((page) => page.browserStores !== undefined);
  const engine = useKernelEngine();
  const [state, setState] = useState<BrowserStoreState>(() => (declares ? { status: 'opening' } : { status: 'none' }));

  useEffect(() => {
    if (!declares) {
      setState({ status: 'none' });
      return;
    }
    let cancelled = false;
    let opened: BrowserStore | undefined;
    setState({ status: 'opening' });
    const open = async (): Promise<void> => {
      try {
        if (engine === null) throw new KernelLoaderMissingError();
        const kernel = await engine.loadModule();
        const database = await openBrowserStore(browserStoreName(appName, locale), schema, kernel);
        if (database === null) return;
        opened = database;
        await seedBrowserStore(kernel, database, entities, database.stores, locale);
        const seed = (program: OrbitalSchema): Promise<void> => seedBrowserStore(kernel, database, browserEntities(program), database.stores, locale);
        if (!cancelled) setState({ status: 'ready', store: database, entityTypes: new Set(Object.keys(database.stores)), seed });
      } catch (err: unknown) {
        if (!cancelled) setState({ status: 'failed', error: err instanceof Error ? err : new Error(String(err)), needed: entities.length > 0 });
      }
    };
    void open();
    return () => {
      cancelled = true;
      opened?.close();
    };
  }, [appName, locale, entities, declares, schema, engine]);

  return state;
}
