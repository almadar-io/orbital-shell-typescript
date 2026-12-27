/** One browser database per app: the rows an earlier layout kept per viewer language are moved in once. */
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { IndexedDbPersistence } from '@almadar/shell-browser/storage';
import type { EntityRow, OrbitalEntity, OrbitalSchema } from '@almadar/core';
import { browserStoreName, openBrowserStoreTransport } from '../../src/runtime/evaluation/browser-store-transport';
import { loadTestKernel, TEST_STAMP } from '../../src/test-support/kernel-engine';

const note: OrbitalEntity = {
  name: 'Note', persistence: 'persistent', collection: 'notes', browser: true,
  fields: [{ name: 'id', type: 'string', required: true }, { name: 'text', type: 'string' }],
  instances: [{ id: 's-1', text: 'Sample one' }, { id: 's-2', text: 'Sample two' }, { id: 's-3', text: 'Sample three' }, { id: 'en-only', text: 'Only English' }],
  localeInstances: { ar: [{ id: 's-1', text: 'عينة ١' }, { id: 's-2', text: 'عينة ٢' }, { id: 's-3', text: 'عينة ٣' }, { id: 'ar-only', text: 'عربي فقط' }] },
};
const program: OrbitalSchema = { name: 'notebook', ...TEST_STAMP, orbitals: [{ name: 'Notes', entity: note, traits: [], pages: [] }] };

const appName = () => browserStoreName(`notebook-${Math.random()}`);
const at = (day: number) => `2026-01-0${day}T00:00:00.000Z`;

/** An earlier layout's database for one language, written on the day `clock` names. */
async function earlier(app: string, language: string) {
  const clock = { day: 1 };
  const database = await IndexedDbPersistence.open({ databaseName: `${app}:${language}`, entityTypes: ['notes'], now: () => at(clock.day) });
  const samples = language === 'ar' ? (note.localeInstances?.ar ?? []) : (note.instances ?? []);
  const seed = async (day: number): Promise<void> => {
    clock.day = day;
    await database.commitRows(samples.map((row) => ({ entityType: 'notes', id: String(row.id), expected: null, write: { kind: 'put', row } })));
  };
  return { database, clock, seed };
}

async function open(app: string, locale: string): Promise<void> {
  await openBrowserStoreTransport({ databaseName: app, schema: program, kernel: await loadTestKernel(), locale });
}

async function rows(name: string): Promise<EntityRow[]> {
  const database = await IndexedDbPersistence.open({ databaseName: name, entityTypes: ['notes'] });
  const listed = await database.list('notes');
  database.close();
  return listed;
}
const texts = async (name: string) => Object.fromEntries((await rows(name)).map((row) => [String(row.id), row.text]));

async function twoLanguages(app: string): Promise<void> {
  const en = await earlier(app, 'en');
  await en.seed(1);
  en.clock.day = 2;
  await en.database.create('notes', { id: 'mine-en', text: 'written in English' });
  await en.database.create('notes', { id: 'both', text: 'first' });
  await en.database.update('notes', 's-1', { text: 'I changed this' });
  await en.database.delete('notes', 's-2');
  en.database.close();
  const ar = await earlier(app, 'ar');
  // Seeded after the English edits: an untouched sample must not win over them.
  await ar.seed(3);
  ar.clock.day = 4;
  await ar.database.create('notes', { id: 'mine-ar', text: 'كتبت بالعربية' });
  await ar.database.create('notes', { id: 'both', text: 'saved last' });
  ar.database.close();
}

describe('rows kept per language are moved into the one browser database', () => {
  it('keeps every visitor row, the last save of a shared one, and samples once', async () => {
    const app = appName();
    await twoLanguages(app);
    await open(app, 'ar');
    expect(await texts(app)).toEqual({
      'mine-en': 'written in English',
      'mine-ar': 'كتبت بالعربية',
      both: 'saved last',
      's-1': 'I changed this',
      's-3': 'عينة ٣',
      'ar-only': 'عربي فقط',
    });
  });

  it('takes untouched samples from the language the page opens in', async () => {
    const app = appName();
    await twoLanguages(app);
    await open(app, 'en');
    const held = await texts(app);
    expect([held['s-3'], held['en-only'], held['ar-only']]).toEqual(['Sample three', 'Only English', undefined]);
  });

  it('moves once, and never writes the old databases', async () => {
    const app = appName();
    await twoLanguages(app);
    const before = await rows(`${app}:en`);
    await open(app, 'en');
    const moved = await texts(app);
    const stale = await earlier(app, 'en');
    stale.clock.day = 9;
    await stale.database.create('notes', { id: 'late', text: 'an old tab' });
    stale.database.close();
    await open(app, 'en');
    expect(await texts(app)).toEqual(moved);
    expect((await rows(`${app}:en`)).filter((row) => row.id !== 'late')).toEqual(before);
  });

  it('a move that fails half way changes nothing and is tried again', async () => {
    const app = appName();
    await twoLanguages(app);
    const put = IDBObjectStore.prototype.put;
    let puts = 0;
    const failing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value, key) {
      puts += 1;
      if (puts === 2) throw new Error('disk full');
      return put.call(this, value, key);
    });
    await expect(open(app, 'en')).rejects.toThrow('disk full');
    failing.mockRestore();
    expect(await rows(app)).toEqual([]);
    await open(app, 'en');
    expect((await texts(app))['mine-ar']).toBe('كتبت بالعربية');
  });

  it('a browser that cannot list its databases opens the store and moves each language when a page opens in it', async () => {
    const app = appName();
    await twoLanguages(app);
    Object.defineProperty(indexedDB, 'databases', { value: undefined, configurable: true });
    try {
      await open(app, 'en');
      const first = await texts(app);
      expect([first['mine-en'], first['mine-ar']]).toEqual(['written in English', undefined]);
      await open(app, 'ar');
      const held = await texts(app);
      expect([held['mine-ar'], held.both, held['s-1'], held['s-3'], held['ar-only']])
        .toEqual(['كتبت بالعربية', 'saved last', 'I changed this', 'Sample three', undefined]);
      await open(app, 'fr');
    } finally {
      Reflect.deleteProperty(indexedDB, 'databases');
    }
    expect((await indexedDB.databases()).map((database) => database.name)).not.toContain(`${app}:fr`);
  });

  it('two pages opening at once move the rows once', async () => {
    const app = appName();
    await twoLanguages(app);
    await Promise.all([open(app, 'en'), open(app, 'en')]);
    const database = await IndexedDbPersistence.open({ databaseName: app, entityTypes: ['notes'] });
    expect((await database.changes()).filter((change) => change.id === 'mine-ar')).toHaveLength(1);
    database.close();
  });

  it('control: a visitor with no earlier database starts with the samples of the language', async () => {
    const app = appName();
    await open(app, 'ar');
    expect((await rows(app)).map((row) => row.id).sort()).toEqual(['ar-only', 's-1', 's-2', 's-3']);
  });
});
