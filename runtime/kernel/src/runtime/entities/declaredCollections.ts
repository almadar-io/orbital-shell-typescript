import type { PersistenceAdapter } from '@almadar/core';
import type { EntitySurface } from '@almadar/core/kernel-wire';

/** Tells the store each server-persisted entity's declared `[persistent: tbl]` collection (EXEC-STORE-1). */
export function bindDeclaredCollections(store: PersistenceAdapter, entities: readonly EntitySurface[]): void {
  for (const entity of entities) {
    if (entity.name && entity.collection && !entity.browser && !entity.runtime) {
      store.bindCollection?.(entity.name, entity.collection);
    }
  }
}
