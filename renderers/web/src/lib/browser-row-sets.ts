/**
 * Row sets of browser-stored entities resolved on a kernel opened over the browser store: the kernel applies the
 * viewer's `@read` and asks this host only for rows. The kernel opens on the first resolve and is released by `dispose`.
 *
 * @packageDocumentation
 */
import type { OrbitalSchema, PersistenceAdapter, RowQueryPage, RowSetRef } from '@almadar/core';
import type { RefusedLazyFile } from '@almadar/core/kernel-wire';
import { createLogger } from '@almadar/logger';
import { localStorePersistence, nativeMemoryPersistence, openLocalKernel, resolveLocalRows } from '../runtime';
import { KernelEngine, type LazyFile } from '../kernel/engine.js';
import { type KernelEngineValue } from '../providers/KernelEngineContext';

export interface BrowserRowSets {
  resolve(reference: RowSetRef): Promise<RowQueryPage>;
  /** Load the lazy files the page read, so their row sets resolve here; answers the files the kernel did not take. */
  loadLazyFiles(files: readonly LazyFile[]): Promise<RefusedLazyFile[]>;
  dispose(): void;
}

const log = createLogger('almadar:ui:browser-row-sets');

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
      for (const { file, reason } of kernelEngine.loadLazyFiles([...lazyFiles].map(([file, programText]) => ({ file, programText })))) {
        lazyFiles.delete(file);
        log.error('a lazy file read before this kernel opened was refused by it', { file, reason });
      }
      if (disposed) kernelEngine.dispose();
      return kernelEngine;
    });
    return opened;
  };
  return {
    resolve: (reference) => open().then((kernelEngine) => resolveLocalRows(kernelEngine, reference)),
    async loadLazyFiles(files) {
      const refused = (await opened)?.loadLazyFiles(files) ?? [];
      for (const { file, programText } of files) if (!refused.some((left) => left.file === file)) lazyFiles.set(file, programText);
      return refused;
    },
    dispose() {
      disposed = true;
      void opened?.then((kernelEngine) => kernelEngine.dispose(), () => undefined);
    },
  };
}
