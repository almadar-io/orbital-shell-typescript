/**
 * `openBundledBrowserStore` hands the resolved program to the kernel, which validates it on register: the host never
 * parses it (G-ORBITAL-SHELL-TYPESCRIPT-088, a 37 MB program ran a zod parse out of a 4 GB heap).
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { type OrbitalDefinition, type OrbitalEntity, type OrbitalSchema } from '@almadar/core';
import { openBrowserHost, openBrowserStore as openStore, openBundledBrowserStore } from '../src/runtime/index.js';
import type { ServiceHostPorts } from '../src/kernel/host.js';
import { clientProgram } from '../src/test-support/lolo-program.js';
import { KERNEL_AVAILABLE, loadTestKernel, TEST_STAMP } from '../src/test-support/kernel-engine.js';

const unparsable: OrbitalSchema = JSON.parse('{"name":5,"orbitals":[]}');

describe.skipIf(!KERNEL_AVAILABLE)('openBundledBrowserStore', () => {
  it('opens the program as given, without a parse of its own', async () => {
    const kernel = await loadTestKernel();
    await expect(openBundledBrowserStore(unparsable, kernel)).rejects.toThrow('declares no browser-stored entity');
  });
});

const stored = (name: string, collection?: string): OrbitalEntity => ({
  name,
  persistence: 'persistent',
  browser: true,
  ...(collection !== undefined ? { collection } : {}),
  fields: [{ name: 'id', type: 'string', required: true }],
});
const orbital = (name: string, entity: OrbitalEntity): OrbitalDefinition => ({ name, entity, traits: [], pages: [] });
async function openBrowserStore(name: string, orbitals: OrbitalDefinition[]) {
  return openStore(name, { name: 'bundled', ...TEST_STAMP, orbitals }, await loadTestKernel());
}
const dbName = () => `bs-${Math.random()}`;

function storeNames(name: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => {
      const names = [...req.result.objectStoreNames].sort();
      req.result.close();
      resolve(names);
    };
    req.onerror = () => reject(req.error);
  });
}

describe.skipIf(!KERNEL_AVAILABLE)('openBrowserStore files rows by collection', () => {
  it('entities bound to one collection share its rows across pages and reopens', async () => {
    const name = dbName();
    const home = await openBrowserStore(name, [orbital('Home', stored('HomeOsamaTypePick', 'osama_type_picks'))]);
    await home?.create('HomeOsamaTypePick', { id: 'pick', face: 'serif' });
    home?.close();
    const blog = await openBrowserStore(name, [orbital('Blog', stored('BlogOsamaTypePick', 'osama_type_picks'))]);
    expect(await blog?.list('BlogOsamaTypePick')).toMatchObject([{ id: 'pick', face: 'serif' }]);
    blog?.close();
  });

  it('control: entities on different collections keep separate rows', async () => {
    const name = dbName();
    const store = await openBrowserStore(name, [orbital('A', stored('Pick', 'picks_a')), orbital('B', stored('Other', 'picks_b'))]);
    await store?.create('Pick', { id: 'one' });
    expect(await store?.list('Other')).toEqual([]);
    store?.close();
  });

  it('control: an entity with no collection files its rows under its own name', async () => {
    const name = dbName();
    const store = await openBrowserStore(name, [orbital('A', stored('Loose'))]);
    await store?.create('Loose', { id: 'one' });
    store?.close();
    expect(await storeNames(name)).toContain('Loose');
  });
});

const reading = (): OrbitalSchema => clientProgram(`app host-reads-rows [
  version: "1.0.0"
]

orbital Feed {
  entity Seen [persistent: seen_items, browser] {
    @create none "A test feed: it signs no one in, so every visitor may record an item."
    @read (!= @entity.title "hidden")
    id : string!
    title : string = ""
  }

  trait Watch -> Seen {
    initial: idle

    state idle {
      INIT -> idle
        (call-service registry handles {} { emit: { success: WATCHING, failure: WATCH_FAILED } })
        (render-ui main { type: "typography", variant: "body", content: "Watching" })
      WATCHING -> idle
      WATCH_FAILED -> idle
        (render-ui main { type: "typography", variant: "body", content: "Watching failed" })
      SAVE_FAILED -> idle
        (render-ui main { type: "typography", variant: "body", content: "Saving failed" })
      ITEM_SEEN -> idle
        (persist create Seen { title: ?title } { emit: { failure: SAVE_FAILED } })
    }

    listens {
      ITEM_SEEN -> input {
        title : string
      }
    }

    emits {
      WATCHING -> internal {
        watchId : string
      }
      WATCH_FAILED -> internal {
        error : string
      }
      SAVE_FAILED -> internal {
        error : string
      }
    }
  }

  page "/" as Home -> Watch
}
`);

describe.skipIf(!KERNEL_AVAILABLE)('openBrowserHost reads rows for a service', () => {
  it('has the kernel list the entity\'s own store and narrow it by @read', async () => {
    let lent: ServiceHostPorts | undefined;
    const host = await openBrowserHost({
      kernel: await loadTestKernel(),
      databaseName: dbName(),
      schema: reading(),
      callService: async (_service, _action, _params, context) => {
        lent = context?.host;
        return { watchId: 'w-1' };
      },
    });
    await host.send('Feed', { targetTrait: 'Watch', event: 'INIT' });
    if (lent === undefined) throw new Error('the service was not called');
    await lent.dispatchInput('Feed', { targetTrait: 'Watch', event: 'ITEM_SEEN', payload: { title: 'First' } });
    await lent.dispatchInput('Feed', { targetTrait: 'Watch', event: 'ITEM_SEEN', payload: { title: 'hidden' } });
    expect(await lent.read('Seen')).toMatchObject([{ title: 'First' }]);
    host.close();
  }, 20_000);
});
