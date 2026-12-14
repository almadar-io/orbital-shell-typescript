/**
 * Opens the browser store for a program's `[persistent: x, browser]`
 * entities, one database per app and viewer locale. `none` when the program declares none; the kernel's native memory store holds and queries the rows, the database persists them; a failure to open is a state
 * the host shows, never a silent fallback to another store.
 */
import { useEffect, useMemo, useState } from 'react';
import type { OrbitalSchema } from '@almadar/core';
import { orbitalInlineEntities, storesRowsInBrowser } from '@almadar/core';
import { browserStoreName, openBrowserStore } from '../../runtime';
import { persistedMemory } from '../../runtime/evaluation/persisted-memory';
import { KernelLoaderMissingError, useKernelEngine } from '../../providers/KernelEngineContext';
import type { BrowserStore } from '../../runtime/evaluation/browser-store-transport';
import type { PersistenceAdapter } from '@almadar/core';

export type BrowserStoreState =
  | { status: 'none' }
  | { status: 'opening' }
  | { status: 'ready'; store: PersistenceAdapter }
  | { status: 'failed'; error: Error };

export function useBrowserStore(appName: string, schema: OrbitalSchema, locale?: string,
  /** The name this program's rows were filed under before it shared its app's database; they are moved once. */
  formerAppName?: string,
): BrowserStoreState {
  const entities = useMemo(() => schema.orbitals.flatMap(orbitalInlineEntities).filter(storesRowsInBrowser), [schema]);
  const engine = useKernelEngine();
  const [state, setState] = useState<BrowserStoreState>(() => (entities.length === 0 ? { status: 'none' } : { status: 'opening' }));

  useEffect(() => {
    if (entities.length === 0) {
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
        const database = await openBrowserStore(browserStoreName(appName, locale), schema, kernel, undefined, formerAppName !== undefined ? browserStoreName(formerAppName, locale) : undefined);
        if (database === null) return;
        opened = database;
        const store = await persistedMemory(kernel, database, entities, database.stores, locale);
        if (!cancelled) setState({ status: 'ready', store });
      } catch (err: unknown) {
        if (!cancelled) setState({ status: 'failed', error: err instanceof Error ? err : new Error(String(err)) });
      }
    };
    void open();
    return () => {
      cancelled = true;
      opened?.close();
    };
  }, [appName, formerAppName, locale, entities, schema, engine]);

  return state;
}
