import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { RowQuery } from '@almadar/core';
import { IndexedDbPersistence } from '@almadar/shell-browser/storage';
import type { OrbitalEntity } from '@almadar/core';
import { persistedMemory } from '../../src/runtime/evaluation/persisted-memory';
import { KernelEngine } from '@almadar/shell-runtime/kernel/engine';
import type { KernelModule } from '../../src/lib/kernel-wire';
import { loadTestKernel, TEST_STAMP } from '../../src/test-support/kernel-engine';

const invoice: OrbitalEntity = { name: 'Invoice', persistence: 'persistent', collection: 'invoices', browser: true, fields: [{ name: 'id', type: 'string', required: true }] };
const all: RowQuery = { offset: 0, limit: 10, total: 'exact' };
const storesOf = (kernel: KernelModule, entity: OrbitalEntity) =>
  KernelEngine.browserStores(kernel, { name: 'pm', ...TEST_STAMP, orbitals: [{ name: 'Billing', entity, traits: [], pages: [] }] });
const open = (name: string) => IndexedDbPersistence.open({ databaseName: name, entityTypes: ['invoices'] });

describe('persistedMemory', () => {
  it('serves queries from the kernel store, hydrated from the browser database, and persists writes across a reopen', async () => {
    const kernel = await loadTestKernel();
    const name = `pm-${Math.random()}`;
    const first = await open(name);
    await first.create('invoices', { id: 'a', client: 'Noor', amount: 5 });
    const store = await persistedMemory(kernel, first, [invoice], storesOf(kernel, invoice));

    expect((await store.queryPage?.('invoices', { ...all, filter: { kind: 'compare', field: 'amount', op: '>', value: 1 } }))?.rows).toHaveLength(1);
    expect(store.queryCapabilities?.('invoices')).toBeDefined();
    await store.create('invoices', { id: 'b', client: 'Bled', amount: 9 });
    await store.update('invoices', 'a', { client: 'Noor 2' });
    await store.writeWhere?.({ kind: 'upsert', entityType: 'invoices', data: { id: 'c', client: 'Koz', amount: 1 } });
    await store.writeWhere?.({ kind: 'rekey', entityType: 'invoices', id: 'c', newId: 'd' });
    await store.delete('invoices', 'b');
    first.close();

    const second = await open(name);
    const rows = await second.list('invoices');
    expect(rows.map((row) => row.id).sort()).toEqual(['a', 'd']);
    expect(rows.find((row) => row.id === 'a')).toMatchObject({ client: 'Noor 2' });
    const reopened = await persistedMemory(kernel, second, [invoice], storesOf(kernel, invoice));
    expect((await reopened.queryPage?.('invoices', all))?.rows).toHaveLength(2);
    second.close();
  });

  it('a bounded raw read answers at most its limit of rows', { timeout: 10_000 }, async () => {
    const kernel = await loadTestKernel();
    const database = await open(`pm-${Math.random()}`);
    const store = await persistedMemory(kernel, database, [invoice], storesOf(kernel, invoice));
    for (const id of ['a', 'b', 'c']) await store.create('invoices', { id });
    expect(await store.list('invoices', 2)).toHaveLength(2);
    database.close();
  });

  it('control: a read with no limit answers every row', { timeout: 10_000 }, async () => {
    const kernel = await loadTestKernel();
    const database = await open(`pm-${Math.random()}`);
    const store = await persistedMemory(kernel, database, [invoice], storesOf(kernel, invoice));
    for (const id of ['a', 'b', 'c']) await store.create('invoices', { id });
    expect(await store.list('invoices')).toHaveLength(3);
    database.close();
  });

  it('control: a write the kernel refuses is not persisted', async () => {
    const kernel = await loadTestKernel();
    const database = await open(`pm-${Math.random()}`);
    const store = await persistedMemory(kernel, database, [invoice], storesOf(kernel, invoice));
    await store.writeWhere?.({ kind: 'create', entityType: 'invoices', data: { id: 'a', client: 'one' } });
    const outcome = await store.writeWhere?.({ kind: 'create', entityType: 'invoices', data: { id: 'a', client: 'two' } });
    expect(outcome?.kind).toBe('duplicate-id');
    expect(await database.list('invoices')).toMatchObject([{ id: 'a', client: 'one' }]);
    database.close();
  });

  it('a first visit starts with the declared instances of the viewer locale, and a later visit does not seed again', async () => {
    const kernel = await loadTestKernel();
    const name = `pm-${Math.random()}`;
    const seeded: OrbitalEntity = { ...invoice, instances: [{ id: 'en-1', client: 'Noor' }], localeInstances: { ar: [{ id: 'ar-1', client: 'نور' }] } };
    const first = await open(name);
    const store = await persistedMemory(kernel, first, [seeded], storesOf(kernel, seeded), 'ar');
    expect((await store.list('invoices')).map((row) => row.id)).toEqual(['ar-1']);
    await store.delete('invoices', 'ar-1');
    first.close();

    const second = await open(name);
    const again = await persistedMemory(kernel, second, [seeded], storesOf(kernel, seeded), 'ar');
    expect(await again.list('invoices')).toEqual([]);
    second.close();
  });

  it('an entity first opened on a database another entity already wrote is still seeded', async () => {
    const kernel = await loadTestKernel();
    const name = `pm-${Math.random()}`;
    const ticket: OrbitalEntity = { name: 'Ticket', persistence: 'persistent', collection: 'tickets', browser: true, fields: [{ name: 'id', type: 'string', required: true }], instances: [{ id: 't-1' }] };
    const both = () => IndexedDbPersistence.open({ databaseName: name, entityTypes: ['invoices', 'tickets'] });
    const first = await both();
    const store = await persistedMemory(kernel, first, [{ ...invoice, instances: [{ id: 'i-1' }] }], storesOf(kernel, invoice));
    expect((await store.list('invoices')).map((row) => row.id)).toEqual(['i-1']);
    first.close();

    const second = await both();
    const later = await persistedMemory(kernel, second, [ticket], storesOf(kernel, ticket));
    expect((await later.list('tickets')).map((row) => row.id)).toEqual(['t-1']);
    second.close();
  });

  it('control: an entity whose rows a visit wrote and deleted is not seeded again', async () => {
    const kernel = await loadTestKernel();
    const name = `pm-${Math.random()}`;
    const seeded: OrbitalEntity = { ...invoice, instances: [{ id: 'i-1' }] };
    const first = await open(name);
    await first.create('invoices', { id: 'own' });
    await first.delete('invoices', 'own');
    const store = await persistedMemory(kernel, first, [seeded], storesOf(kernel, seeded));
    expect(await store.list('invoices')).toEqual([]);
    first.close();
  });
});
