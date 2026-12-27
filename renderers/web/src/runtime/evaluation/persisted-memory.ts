import { instancesForLocale, orbitalInlineEntities, type OrbitalDefinition, type OrbitalEntity, type PersistenceAdapter, type RowCommit } from '@almadar/core';
import type { KernelModule } from '../../lib/kernel-wire.js';
import { nativeMemoryPersistence } from './native-memory.js';

/** Where a browser keeps rows: it answers no query, and applies the rows the kernel decided by compare-and-commit (EXEC-STORE-5). */
export interface BrowserDatabase extends Omit<PersistenceAdapter, 'commitRows' | 'writeCapabilities'>, Required<Pick<PersistenceAdapter, 'commitRows' | 'writeCapabilities'>> {
  /** Whether any visit wrote a row of this store: an entity's declared `instances` are written only on its first visit. */
  written(store: string): Promise<boolean>;
}

/** The entities of `orbitals` the kernel names a browser store for. */
export function storedEntities(orbitals: readonly OrbitalDefinition[], stores: Readonly<Record<string, string>>): OrbitalEntity[] {
  return orbitals.flatMap(orbitalInlineEntities).filter((entity) => stores[entity.name] !== undefined);
}

/** A first visit writes each store's declared `instances`, minted and typed by the kernel's memory store, in one commit. */
export async function seedBrowserStore(kernel: KernelModule, database: Pick<BrowserDatabase, 'written' | 'commitRows'>, entities: readonly OrbitalEntity[], stores: Readonly<Record<string, string>>, locale?: string): Promise<void> {
  const memory = nativeMemoryPersistence(kernel);
  const storeOf = (entity: OrbitalEntity): string => {
    const store = stores[entity.name];
    if (store === undefined) throw new Error(`seedBrowserStore: the kernel names no browser store for ${entity.name}`);
    return store;
  };
  await Promise.all([...new Set(entities.map(storeOf))].map(async (store) => {
    if (!(await database.written(store))) {
      const seed: RowCommit[] = [];
      for (const entity of entities.filter((candidate) => storeOf(candidate) === store)) {
        for (const row of instancesForLocale(entity, locale)) {
          const { id } = await memory.create(store, row);
          const kept = await memory.getById(store, id);
          if (kept === null) throw new Error(`seedBrowserStore: the kernel kept no ${store} row ${id} it created`);
          seed.push({ entityType: store, id, expected: null, write: { kind: 'put', row: kept } });
        }
      }
      // A refused commit means another open of this database seeded the store first: its rows are the store's.
      await database.commitRows(seed);
    }
  }));
}
