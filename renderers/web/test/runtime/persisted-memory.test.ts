import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { IndexedDbPersistence } from '@almadar/shell-browser/storage';
import type { EventPayload, OrbitalEntity, OrbitalSchema } from '@almadar/core';
import { seedBrowserStore } from '../../src/runtime/evaluation/persisted-memory';
import { openBrowserStoreTransport } from '../../src/runtime/evaluation/browser-store-transport';
import { KernelEngine } from '@almadar/shell-runtime/kernel/engine';
import type { KernelModule } from '../../src/lib/kernel-wire';
import { loadTestKernel, TEST_STAMP } from '../../src/test-support/kernel-engine';

const invoice: OrbitalEntity = { name: 'Invoice', persistence: 'persistent', collection: 'invoices', browser: true, fields: [{ name: 'id', type: 'string', required: true }] };
const storesOf = (kernel: KernelModule, entity: OrbitalEntity) =>
  KernelEngine.browserStores(kernel, { name: 'pm', ...TEST_STAMP, orbitals: [{ name: 'Billing', entity, traits: [], pages: [] }] });
const open = (name: string) => IndexedDbPersistence.open({ databaseName: name, entityTypes: ['invoices'] });
const ids = async (database: IndexedDbPersistence, store = 'invoices') => (await database.list(store)).map((row) => row.id);

/** One event per write, so each tab's write is one dispatch. */
const billing = (): OrbitalSchema => JSON.parse(JSON.stringify({
  name: 'two-tabs',
  ...TEST_STAMP,
  orbitals: [{
    name: 'Billing',
    entity: {
      name: 'Invoice', persistence: 'persistent', collection: 'invoices', browser: true,
      fields: [{ name: 'id', type: 'string', required: true }, { name: 'client', type: 'string' }, { name: 'amount', type: 'number' }, { name: 'due', type: 'datetime' }],
      read_policy: true, create_policy: true, update_policy: true, delete_policy: true,
    },
    traits: [{
      name: 'Ledger', linkedEntity: 'Invoice',
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        transitions: [
          { from: 'idle', to: 'idle', event: 'ADD', effects: [['persist', 'create', 'Invoice', { id: '@payload.id', client: '@payload.client', amount: 1, due: '2026-01-02T03:04:05Z' }]] },
          { from: 'idle', to: 'idle', event: 'ADD_UNNAMED', effects: [['persist', 'create', 'Invoice', { client: '@payload.client' }]] },
          { from: 'idle', to: 'idle', event: 'RENAME', effects: [['persist', 'update', 'Invoice', { id: '@payload.id', client: '@payload.client' }]] },
          { from: 'idle', to: 'idle', event: 'PRICE', effects: [['persist', 'update', 'Invoice', { id: '@payload.id', amount: '@payload.amount' }]] },
          { from: 'idle', to: 'idle', event: 'REMOVE', effects: [['persist', 'delete', 'Invoice', '@payload.id']] },
          { from: 'idle', to: 'idle', event: 'PAIR', effects: [['persist', 'batch', [['create', 'Invoice', { id: 'p1' }], ['create', 'Invoice', { id: 'p2' }]]]] },
        ],
      },
    }],
    pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Ledger' }] }],
  }],
}));

/** Two tabs of one app: two transports, each with its own kernel, over one database. */
async function twoTabs() {
  const kernel = await loadTestKernel();
  const databaseName = `tabs-${Math.random()}`;
  const tab = async () => {
    const transport = await openBrowserStoreTransport({ databaseName, schema: billing(), kernel });
    return (event: string, payload: EventPayload) => transport.send('Billing', { targetTrait: 'Ledger', event, payload });
  };
  const a = await tab();
  const b = await tab();
  return { a, b, database: await open(databaseName) };
}

describe('two tabs over one browser database', () => {
  it('two_tabs_editing_different_fields_of_one_row_keep_both', { timeout: 10_000 }, async () => {
    const { a, b, database } = await twoTabs();
    await a('ADD', { id: 'x', client: 'Noor' });
    await b('PRICE', { id: 'x', amount: 9 });
    await a('RENAME', { id: 'x', client: 'Bled' });
    expect(await database.getById('invoices', 'x')).toMatchObject({ client: 'Bled', amount: 9 });
    database.close();
  });

  it('an_update_after_another_tab_deleted_the_row_does_not_bring_it_back', { timeout: 10_000 }, async () => {
    const { a, b, database } = await twoTabs();
    await a('ADD', { id: 'x', client: 'Noor' });
    await b('REMOVE', { id: 'x' });
    await a('RENAME', { id: 'x', client: 'Bled' });
    expect(await ids(database)).toEqual([]);
    database.close();
  });

  it('a_create_taking_an_id_the_other_tab_took_keeps_the_first_row', { timeout: 10_000 }, async () => {
    const { a, b, database } = await twoTabs();
    await a('ADD', { id: 'x', client: 'Noor' });
    await b('ADD', { id: 'x', client: 'Bled' });
    expect(await database.list('invoices')).toMatchObject([{ id: 'x', client: 'Noor' }]);
    database.close();
  });

  it('a_create_naming_no_id_is_stored_with_a_minted_one', { timeout: 10_000 }, async () => {
    const { a, database } = await twoTabs();
    await a('ADD_UNNAMED', { client: 'Noor' });
    const rows = await database.list('invoices');
    expect(rows).toMatchObject([{ client: 'Noor' }]);
    expect(rows[0]?.id).toBeTruthy();
    database.close();
  });

  it('a_batch_aborted_mid_commit_leaves_no_row', { timeout: 10_000 }, async () => {
    const { a, database } = await twoTabs();
    const add = IDBObjectStore.prototype.add;
    let logged = 0;
    const closing = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value, key) {
      logged += 1;
      if (logged === 2) this.transaction.abort();
      return add.call(this, value, key);
    });
    await a('PAIR', {});
    closing.mockRestore();
    expect(await ids(database)).toEqual([]);
    database.close();
  });

  it('control: a row with a datetime field updates without a false conflict', { timeout: 10_000 }, async () => {
    const { a, b, database } = await twoTabs();
    await a('ADD', { id: 'x', client: 'Noor' });
    await b('RENAME', { id: 'x', client: 'Bled' });
    expect(await database.getById('invoices', 'x')).toMatchObject({ client: 'Bled' });
    database.close();
  });
});

describe('seedBrowserStore', () => {
  it('a first visit starts with the declared instances of the viewer locale, and a later visit does not seed again', async () => {
    const kernel = await loadTestKernel();
    const name = `pm-${Math.random()}`;
    const seeded: OrbitalEntity = { ...invoice, instances: [{ id: 'en-1', client: 'Noor' }], localeInstances: { ar: [{ id: 'ar-1', client: 'نور' }] } };
    const first = await open(name);
    await seedBrowserStore(kernel, first, [seeded], storesOf(kernel, seeded), 'ar');
    expect(await ids(first)).toEqual(['ar-1']);
    await first.delete('invoices', 'ar-1');
    first.close();

    const second = await open(name);
    await seedBrowserStore(kernel, second, [seeded], storesOf(kernel, seeded), 'ar');
    expect(await ids(second)).toEqual([]);
    second.close();
  });

  it('a first visit closed while seeding leaves the store unwritten, and the next visit seeds every row', async () => {
    const kernel = await loadTestKernel();
    const name = `pm-${Math.random()}`;
    const seeded: OrbitalEntity = { ...invoice, instances: [{ id: 'i-1' }, { id: 'i-2' }] };
    const credit: OrbitalEntity = { ...invoice, name: 'Credit', instances: [{ id: 'k-1' }] };
    const entities = [seeded, credit];
    const stores = { ...storesOf(kernel, seeded), ...storesOf(kernel, credit) };
    const add = IDBObjectStore.prototype.add;
    let logged = 0;
    const closing = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (this: IDBObjectStore, value, key) {
      logged += 1;
      if (logged === 3) this.transaction.abort();
      return add.call(this, value, key);
    });
    const first = await open(name);
    await expect(seedBrowserStore(kernel, first, entities, stores)).rejects.toThrow();
    closing.mockRestore();
    expect(await first.written('invoices')).toBe(false);
    first.close();

    const second = await open(name);
    await seedBrowserStore(kernel, second, entities, stores);
    expect(await ids(second)).toEqual(['i-1', 'i-2', 'k-1']);
    second.close();
  });

  it('a first visit another tab seeded ahead of it keeps that tab\'s rows once', { timeout: 10_000 }, async () => {
    const kernel = await loadTestKernel();
    const name = `pm-${Math.random()}`;
    const seeded: OrbitalEntity = { ...invoice, instances: [{ id: 'en-1', client: 'Noor' }, { client: 'Unnamed' }] };
    const database = await open(name);
    const ahead = await open(name);
    const late = {
      commitRows: database.commitRows.bind(database),
      written: async (store: string) => {
        const written = await database.written(store);
        if (!written) await seedBrowserStore(kernel, ahead, [seeded], storesOf(kernel, seeded));
        return written;
      },
    };
    await seedBrowserStore(kernel, late, [seeded], storesOf(kernel, seeded));
    expect((await database.list('invoices')).map((row) => row.client).sort()).toEqual(['Noor', 'Unnamed']);
    ahead.close();
    database.close();
  });

  it('an entity first opened on a database another entity already wrote is still seeded', async () => {
    const kernel = await loadTestKernel();
    const name = `pm-${Math.random()}`;
    const ticket: OrbitalEntity = { name: 'Ticket', persistence: 'persistent', collection: 'tickets', browser: true, fields: [{ name: 'id', type: 'string', required: true }], instances: [{ id: 't-1' }] };
    const both = () => IndexedDbPersistence.open({ databaseName: name, entityTypes: ['invoices', 'tickets'] });
    const first = await both();
    await seedBrowserStore(kernel, first, [{ ...invoice, instances: [{ id: 'i-1' }] }], storesOf(kernel, invoice));
    expect(await ids(first)).toEqual(['i-1']);
    first.close();

    const second = await both();
    await seedBrowserStore(kernel, second, [ticket], storesOf(kernel, ticket));
    expect(await ids(second, 'tickets')).toEqual(['t-1']);
    second.close();
  });

  it('control: an entity whose rows a visit wrote and deleted is not seeded again', async () => {
    const kernel = await loadTestKernel();
    const name = `pm-${Math.random()}`;
    const seeded: OrbitalEntity = { ...invoice, instances: [{ id: 'i-1' }] };
    const first = await open(name);
    await first.create('invoices', { id: 'own' });
    await first.delete('invoices', 'own');
    await seedBrowserStore(kernel, first, [seeded], storesOf(kernel, seeded));
    expect(await ids(first)).toEqual([]);
    first.close();
  });
});
