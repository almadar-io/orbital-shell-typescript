// G-CROSS-1302: the page open never waits in the host on the kept store; the kernel is told the store is being read.
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { kvDatabaseName } from '@almadar/shell-browser/kv';
import { createMemoryCircuitStore } from '../src/index.js';
import { createKernelClient } from '../src/lib/kernel-client';
import { NO_CIRCUIT } from '../src/lib/circuit-surface';
import type { KernelInstance } from '../src/lib/kernel-wire';
import { recordingKernel } from './ui/helpers/recording-kernel';

function clientOver(kernel: KernelInstance) {
  return createKernelClient({
    instance: Promise.resolve(kernel),
    store: createMemoryCircuitStore([]),
    traitIndex: NO_CIRCUIT,
    registered: new Promise(() => undefined),
    clientId: 'test',
    kvStore: { app: 'shop' },
  });
}

/** Another connection holds the app's database open, so adding the store the client asks for waits as long as it does. */
async function heldDatabase(): Promise<{ factory: IDBFactory; release: () => void }> {
  const factory = new IDBFactory();
  const held = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(kvDatabaseName('shop', 'device'));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return { factory, release: () => held.close() };
}

const settled = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 50); });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a page opened while the kept store is read', () => {
  it('reaches the kernel although the store has not answered, and the late answer still does', async () => {
    const { factory, release } = await heldDatabase();
    vi.stubGlobal('indexedDB', factory);
    const { kernel, kinds } = recordingKernel();
    clientOver(kernel).open({ kind: 'location', path: '/notes' });
    await settled();
    expect(kinds()).toEqual(['keptPending', 'location']);
    release();
    await vi.waitFor(() => expect(kinds()).toEqual(['keptPending', 'location', 'kept']));
  });

  it('control: with a store that answers, the kernel hears that too', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const { kernel, kinds } = recordingKernel();
    clientOver(kernel).open({ kind: 'location', path: '/notes' });
    await vi.waitFor(() => expect(kinds()).toContain('kept'));
    expect([...kinds()].sort()).toEqual(['kept', 'keptPending', 'location']);
    expect(kinds().indexOf('keptPending')).toBe(0);
  });
});
