/**
 * Opens the browser store for a program's `[persistent: x, browser]`
 * entities, one database per app. `none` when the kernel names no store; the database holds the rows, the kernel reads, queries and decides every write; a failure to open is a state
 * the host shows, never a silent fallback to another store.
 */
import { useEffect, useRef, useState } from 'react';
import type { OrbitalSchema } from '@almadar/core';
import { KernelEngine } from '@almadar/shell-runtime/kernel/engine';
import { browserStoreName, openBrowserStore } from '../../runtime';
import { prepareBrowserStore, storedEntities } from '../../runtime/evaluation/persisted-memory';
import { KernelLoaderMissingError, useKernelEngine, type KernelEngineValue } from '../../providers/KernelEngineContext';
import type { BrowserStore } from '../../runtime/evaluation/browser-store-transport';
import type { PersistenceAdapter } from '@almadar/core';

export type BrowserStoreState =
  | { status: 'none' }
  | { status: 'opening' }
  /** `entityTypes`: the entities the kernel names a browser store for. `seed`: a page's program was read; the first visit to a store it brings writes the store's declared rows. */
  | { status: 'ready'; store: PersistenceAdapter; entityTypes: ReadonlySet<string>; seed: (program: OrbitalSchema) => Promise<void> }
  /** `needed`: the program runs entities of the store from its start; otherwise only a page that brings them needs it. */
  | { status: 'failed'; error: Error; needed: boolean };

/** `none` from the first paint when the installed kernel names no store; otherwise the store has still to open. */
function startState(engine: KernelEngineValue | null, schema: OrbitalSchema): BrowserStoreState {
  // With no loader there is no kernel to open a store with: the circuit's own ask names what is missing.
  if (engine === null) return { status: 'none' };
  const kernel = engine.installedModule?.();
  if (kernel === undefined) return { status: 'opening' };
  try {
    return Object.keys(KernelEngine.browserStores(kernel, schema)).length === 0 ? { status: 'none' } : { status: 'opening' };
  } catch {
    // The open below asks again and reports the failure.
    return { status: 'opening' };
  }
}

export function useBrowserStore(appName: string, schema: OrbitalSchema, locale?: string): BrowserStoreState {
  const engine = useKernelEngine();
  const [state, setState] = useState<BrowserStoreState>(() => startState(engine, schema));
  // Read when rows are written: a language switch reopens nothing, so the page keeps its state.
  const language = useRef(locale);
  language.current = locale;

  useEffect(() => {
    let cancelled = false;
    let opened: BrowserStore | undefined;
    const start = startState(engine, schema);
    setState(start);
    if (start.status === 'none') return;
    const open = async (): Promise<void> => {
      // With no kernel to say otherwise, a failure is one the program cannot run past.
      let needed = true;
      try {
        if (engine === null) throw new KernelLoaderMissingError();
        const kernel = await engine.loadModule();
        needed = Object.keys(KernelEngine.browserStores(kernel, { ...schema, lazyPages: [] })).length > 0;
        const database = await openBrowserStore(browserStoreName(appName), schema, kernel);
        if (database === null) {
          if (!cancelled) setState({ status: 'none' });
          return;
        }
        opened = database;
        const seed = (program: OrbitalSchema): Promise<void> => prepareBrowserStore(kernel, database, storedEntities(program.orbitals, database.stores), database.stores, language.current);
        await seed(schema);
        if (!cancelled) setState({ status: 'ready', store: database, entityTypes: new Set(Object.keys(database.stores)), seed });
      } catch (err: unknown) {
        if (!cancelled) setState({ status: 'failed', error: err instanceof Error ? err : new Error(String(err)), needed });
      }
    };
    void open();
    return () => {
      cancelled = true;
      opened?.close();
    };
  }, [appName, schema, engine]);

  return state;
}
