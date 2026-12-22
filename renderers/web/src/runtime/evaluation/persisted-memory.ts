import { instancesForLocale, type EntityRow, type OrbitalEntity, type PersistenceAdapter, type RowWriteBatch, type RowWriteOp, type RowWriteOutcome } from '@almadar/core';
import type { KernelModule } from '../../lib/kernel-wire.js';
import { nativeMemoryPersistence } from './native-memory.js';

/** Where a browser keeps rows between visits: it stores and returns whole rows, and answers no query. */
export interface BrowserDatabase extends Pick<PersistenceAdapter, 'create' | 'delete' | 'list'> {
  /** Whether any visit wrote a row of this store: an entity's declared `instances` are written only on its first visit. */
  written(store: string): Promise<boolean>;
}

/**
 * Browser-stored rows held in the kernel's native memory store, persisted to the browser database: the kernel answers every
 * read and query by its own row predicates and decides every write; the database only receives the rows the kernel kept.
 */
export async function persistedMemory(kernel: KernelModule, database: BrowserDatabase, entities: readonly OrbitalEntity[], stores: Readonly<Record<string, string>>, locale?: string): Promise<PersistenceAdapter> {
  const memory = nativeMemoryPersistence(kernel);
  const storeOf = (entity: OrbitalEntity): string => {
    const store = stores[entity.name];
    if (store === undefined) throw new Error(`persistedMemory: the kernel names no browser store for ${entity.name}`);
    return store;
  };
  const fresh = new Set<string>();
  for (const entity of entities) if (!(await database.written(storeOf(entity)))) fresh.add(storeOf(entity));
  for (const entity of entities) {
    const store = storeOf(entity);
    if (fresh.has(store)) {
      for (const row of instancesForLocale(entity, locale)) {
        const { id } = await memory.create(store, row);
        const kept = await memory.getById(store, id);
        if (kept === null) throw new Error(`persistedMemory: the kernel kept no ${store} row ${id} it created`);
        await database.create(store, kept);
      }
    }
    for (const row of await database.list(store)) {
      await memory.writeWhere({ kind: 'upsert', entityType: store, data: row });
    }
  }

  const keep = async (entityType: string, row: EntityRow): Promise<void> => {
    await database.create(entityType, row);
  };
  const mirror = async (op: RowWriteOp, outcome: RowWriteOutcome): Promise<void> => {
    if (outcome.kind === 'created') await keep(op.entityType, outcome.row);
    else if (outcome.kind === 'updated') {
      if (op.kind === 'rekey') await database.delete(op.entityType, op.id);
      await keep(op.entityType, outcome.row);
    } else if (outcome.kind === 'deleted' && op.kind !== 'create' && op.kind !== 'upsert') await database.delete(op.entityType, op.id);
  };

  return {
    getById: (entityType, id) => memory.getById(entityType, id),
    list: (entityType, limit) => memory.list(entityType, limit),
    queryPage: (entityType, query) => memory.queryPage(entityType, query),
    queryIds: (entityType, query) => memory.queryIds(entityType, query),
    queryCapabilities: (entityType) => memory.queryCapabilities(entityType),
    writeCapabilities: (entityType) => memory.writeCapabilities(entityType),
    bindCollection: (entityType, collection) => memory.bindCollection(entityType, collection),
    async create(entityType, data) {
      const { id } = await memory.create(entityType, data);
      const row = await memory.getById(entityType, id);
      if (row !== null) await keep(entityType, row);
      return { id };
    },
    async update(entityType, id, data) {
      await memory.update(entityType, id, data);
      const row = await memory.getById(entityType, id);
      if (row !== null) await keep(entityType, row);
    },
    async delete(entityType, id) {
      await memory.delete(entityType, id);
      await database.delete(entityType, id);
    },
    async writeWhere(op) {
      const outcome = await memory.writeWhere(op);
      await mirror(op, outcome);
      return outcome;
    },
    async writeBatch(batch: RowWriteBatch) {
      const outcomes = await memory.writeBatch(batch);
      for (const [index, op] of batch.ops.entries()) {
        const outcome = outcomes[index];
        if (outcome !== undefined) await mirror(op, outcome);
      }
      return outcomes;
    },
  };
}
