/**
 * Row sets of browser-stored entities resolved on a kernel opened over the browser store: the kernel applies the
 * viewer's `@read` and asks this host only for rows. The kernel opens on the first resolve and is released by `dispose`.
 *
 * @packageDocumentation
 */
import type { OrbitalSchema, PersistenceAdapter, RowQueryPage, RowSetRef } from '@almadar/core';
import { localStorePersistence, nativeMemoryPersistence, openLocalKernel, resolveLocalRows } from '../runtime';
import { KernelEngine, type LazyFile } from '../kernel/engine.js';
import { type KernelEngineValue } from '../providers/KernelEngineContext';

export interface BrowserRowSets {
  resolve(reference: RowSetRef): Promise<RowQueryPage>;
  /** Load the lazy files the page read, so their row sets resolve here. */
  loadLazyFiles(files: readonly LazyFile[]): Promise<void>;
  dispose(): void;
}

export function browserRowSets(
  engine: KernelEngineValue,
  schema: OrbitalSchema,
  store: PersistenceAdapter,
): BrowserRowSets {
  let opened: Promise<KernelEngine> | undefined;
  let disposed = false;
  const lazyFiles = new Map<string, string>();
  const open = (): Promise<KernelEngine> => {
    opened ??= engine.loadModule().then((kernel) => {
      // A row-set kernel only reads: it keeps no wake timer.
      const kernelEngine = openLocalKernel({ kernel, schema, halves: 'whole', persistence: localStorePersistence(KernelEngine.browserStores(kernel, schema), store, nativeMemoryPersistence(kernel)), clockMoved: () => undefined });
      kernelEngine.loadLazyFiles([...lazyFiles].map(([file, programText]) => ({ file, programText })));
      if (disposed) kernelEngine.dispose();
      return kernelEngine;
    });
    return opened;
  };
  return {
    resolve: (reference) => open().then((kernelEngine) => resolveLocalRows(kernelEngine, reference)),
    async loadLazyFiles(files) {
      (await opened)?.loadLazyFiles(files);
      for (const { file, programText } of files) lazyFiles.set(file, programText);
    },
    dispose() {
      disposed = true;
      void opened?.then((kernelEngine) => kernelEngine.dispose(), () => undefined);
    },
  };
}
