/**
 * `openBundledBrowserStore` hands the resolved program to the kernel, which validates it on register: the host never
 * parses it (G-ORBITAL-SHELL-TYPESCRIPT-088, a 37 MB program ran a zod parse out of a 4 GB heap).
 */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type OrbitalDefinition, type OrbitalEntity, type OrbitalSchema, type ServiceHostPorts } from '@almadar/core';
import { KernelEngine } from '@almadar/shell-runtime/kernel/engine';
import { createClockedLocalTransport, nativeMemoryPersistence, openBrowserHost, openBrowserStore as openStore, openBundledBrowserStore, openLocalKernel } from '../src/runtime/index.js';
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
    @create anyone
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
  // Compiled outside the timed body: `clientProgram` blocks on the one-compile-at-a-time lock.
  const schema = reading();

  it('has the kernel list the entity\'s own store and narrow it by @read', async () => {
    let lent: ServiceHostPorts | undefined;
    const host = await openBrowserHost({
      kernel: await loadTestKernel(),
      databaseName: dbName(),
      schema,
      halves: 'whole',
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

const ARM_NOW = ['clock/submit', [{ arm: { key: 'alarm', at: 1, trait: 'Target', event: 'RING' } }], { emit: { success: 'ARMED', failure: 'UNARMED' } }];

/** `Asker.GO` starts a kernel-owned flight on `Target.HIT`, whose service answer runs `onAnswer`; `Target.INIT` runs `onInit`; `ticking` declares an hourly tick. */
const deadlineProgram = (effects: { onInit: unknown[]; onAnswer: unknown[]; ticking: boolean }): OrbitalSchema => JSON.parse(JSON.stringify({
  name: 'host-deadline',
  typeContractVersion: 1,
  osGrants: { clock: [{ target: 'deadline', kinds: ['arm'] }] },
  orbitals: [{
    name: 'Desk',
    entity: { name: 'Note', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [
      { name: 'Asker', linkedEntity: 'Note', stateMachine: { states: [{ name: 'idle', isInitial: true }], transitions: [
        { from: 'idle', to: 'idle', event: 'GO', effects: [['program/dispatch', 'Desk.Target.HIT', {}, { key: 'k1', emit: { success: 'DONE', failure: 'REFUSED' } }]] },
        { from: 'idle', to: 'idle', event: 'DONE' },
        { from: 'idle', to: 'idle', event: 'REFUSED' },
      ] } },
      { name: 'Target', linkedEntity: 'Note', stateMachine: {
        states: [{ name: 'idle', isInitial: true }, { name: 'asking' }, { name: 'done' }],
        events: [{ key: 'HIT', input: true }],
        transitions: [
          { from: 'idle', to: 'idle', event: 'INIT', effects: effects.onInit },
          { from: 'idle', to: 'asking', event: 'HIT', effects: [['call-service', 'registry', 'handles', {}, { emit: { success: 'OK', failure: 'BAD' } }]] },
          { from: 'asking', to: 'done', event: 'OK', effects: effects.onAnswer },
          { from: 'asking', to: 'idle', event: 'BAD' },
          { from: 'idle', to: 'idle', event: 'RING' },
          { from: 'done', to: 'done', event: 'RING' },
        ],
      }, ...(effects.ticking ? { ticks: [{ name: 'hourly', interval: 3_600_000, effects: [['set', '@entity.id', 'a']] }] } : {}) },
    ],
    pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Asker' }, { ref: 'Target' }] }],
  }],
}));

describe.skipIf(!KERNEL_AVAILABLE)('openBrowserHost keeps one wake timer at the instant the kernel names', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  async function hosted(schema: OrbitalSchema) {
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    let asked = false;
    const host = await openBrowserHost({
      kernel: await loadTestKernel(),
      databaseName: dbName(),
      schema,
      halves: 'whole',
      callService: async () => {
        asked = true;
        await answered;
        return {};
      },
    });
    const fired: string[] = [];
    host.onInputDispatched((_orbital, request) => { if (request.runTick !== undefined) fired.push(request.runTick.tick); });
    return { host, fired, answer: () => answer(), asked: () => asked };
  }

  it('re-arms its wake when the kernel says the clock moved after a wake-driven drain', async () => {
    const { host, fired, answer, asked } = await hosted(deadlineProgram({ onInit: [], onAnswer: [ARM_NOW], ticking: true }));
    try {
      // An unnamed request is a throwaway visitor whose armed events end with it (EXEC-DIST-9): a mounted tab arms.
      await host.send('Desk', { targetTrait: 'Target', event: 'INIT', clientId: 'tab-1' });
      await host.send('Desk', { targetTrait: 'Asker', event: 'GO', clientId: 'tab-1' });
      await vi.waitFor(() => expect(asked()).toBe(true));
      expect(fired).toEqual([]);
      answer();
      await vi.waitFor(() => expect(fired).toEqual(['$armed:alarm']), { timeout: 5_000 });
    } finally {
      host.close();
    }
  }, 20_000);

  it('control: a drain that arms nothing drives only the wake that releases its keyed reply', async () => {
    const drive = vi.spyOn(KernelEngine.prototype, 'driveDue');
    const { host, fired, answer, asked } = await hosted(deadlineProgram({ onInit: [], onAnswer: [], ticking: true }));
    try {
      await host.send('Desk', { targetTrait: 'Target', event: 'INIT', clientId: 'tab-1' });
      await host.send('Desk', { targetTrait: 'Asker', event: 'GO' });
      await vi.waitFor(() => expect(asked()).toBe(true));
      // The unphased interval tick of the mounted trait names one 0 ms capture wake of its own.
      await vi.waitFor(() => expect(drive).toHaveBeenCalled());
      drive.mockClear();
      answer();
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      // The kernel names a 0 ms wake while it holds a released completion; nothing else is due.
      expect(drive.mock.results.map((made) => made.value)).toMatchObject([{ completions: [{ orbital: 'Desk' }] }]);
      expect(Object.keys(drive.mock.results[0]?.value.requests ?? {})).toEqual([]);
      expect(fired).toEqual([]);
    } finally {
      host.close();
    }
  }, 20_000);

  it('a program with only a sched/after deadline arms its wake', async () => {
    const { host, fired } = await hosted(deadlineProgram({ onInit: [ARM_NOW], onAnswer: [], ticking: false }));
    try {
      await host.send('Desk', { targetTrait: 'Target', event: 'INIT', clientId: 'tab-1' });
      await vi.waitFor(() => expect(fired).toEqual(['$armed:alarm']), { timeout: 5_000 });
    } finally {
      host.close();
    }
  }, 20_000);

  async function watching(clientId: string) {
    const { host, answer, asked } = await hosted(deadlineProgram({ onInit: [], onAnswer: [], ticking: false }));
    const frames: string[] = [];
    host.openFeed?.(undefined, { clientId }, { opened: () => undefined, closed: () => undefined, frame: (_id, data) => { frames.push(data); } });
    const run = async () => {
      await host.send('Desk', { event: 'INIT', mount: [{ trait: 'Asker', event: 'INIT' }, { trait: 'Target', event: 'INIT' }], payload: {}, clientId: 'panel' });
      await host.send('Desk', { targetTrait: 'Asker', event: 'GO', clientId: 'panel' });
      await vi.waitFor(() => expect(asked()).toBe(true));
      answer();
    };
    return { host, frames, run };
  }

  it('the answer a wake releases for a client reaches that client\'s feed', async () => {
    const { host, frames, run } = await watching('panel');
    try {
      await run();
      await vi.waitFor(() => expect(frames.some((data) => data.includes('"type":"dispatch"'))).toBe(true), { timeout: 5_000 });
    } finally {
      host.close();
    }
  }, 20_000);

  it('control: another client\'s feed is sent none of it', async () => {
    const { host, frames, run } = await watching('bystander');
    try {
      await run();
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      expect(frames.filter((data) => data.includes('"type":"dispatch"'))).toEqual([]);
    } finally {
      host.close();
    }
  }, 20_000);

  it('a feed whose sink throws is closed alone, and the wake goes on for the others', async () => {
    const { host, frames, run } = await watching('panel');
    const closed: boolean[] = [];
    const streamClosed = vi.spyOn(KernelEngine.prototype, 'closeLiveStream');
    host.openFeed?.(undefined, { clientId: 'panel' }, {
      opened: () => undefined,
      closed: (refused) => { closed.push(refused); },
      frame: () => { throw new Error('a dead port'); },
    });
    const later: string[] = [];
    host.openFeed?.(undefined, { clientId: 'panel' }, { opened: () => undefined, closed: () => undefined, frame: (_id, data) => { later.push(data); } });
    try {
      await run();
      await vi.waitFor(() => expect(later.some((data) => data.includes('"type":"dispatch"'))).toBe(true), { timeout: 5_000 });
      expect(closed).toEqual([true]);
      // Only the failed feed's stream, before the host closes anything.
      expect(streamClosed).toHaveBeenCalledTimes(1);
      expect(frames.some((data) => data.includes('"type":"dispatch"'))).toBe(true);
    } finally {
      host.close();
    }
  }, 20_000);

  it('a feed the kernel refuses is told it is closed', async () => {
    const { host } = await hosted(deadlineProgram({ onInit: [], onAnswer: [], ticking: false }));
    const closed: boolean[] = [];
    try {
      await host.send('Desk', { targetTrait: 'Target', event: 'INIT', clientId: 'tab-1' });
      // The empty string is a reserved session id, so the kernel opens no live stream for it.
      let opens = 0;
      const sink = { opened: () => { opens += 1; }, closed: (refused: boolean) => { closed.push(refused); }, frame: () => undefined };
      host.openFeed?.(undefined, { clientId: '' }, sink);
      host.openFeed?.(undefined, { clientId: '' }, sink);
      expect(closed).toEqual([true, true]);
      expect(opens).toBe(0);
    } finally {
      host.close();
    }
  }, 20_000);

  it('control: a feed the kernel opens is told it is opened, once', async () => {
    const { host } = await hosted(deadlineProgram({ onInit: [], onAnswer: [], ticking: false }));
    let opens = 0;
    try {
      host.openFeed?.(undefined, { clientId: 'tab-1' }, { opened: () => { opens += 1; }, closed: () => undefined, frame: () => undefined });
      expect(opens).toBe(1);
    } finally {
      host.close();
    }
  }, 20_000);

  it('control: with nothing due no wake is driven', async () => {
    const drive = vi.spyOn(KernelEngine.prototype, 'driveDue');
    const { host, fired } = await hosted(deadlineProgram({ onInit: [], onAnswer: [], ticking: false }));
    try {
      await host.send('Desk', { targetTrait: 'Target', event: 'INIT' });
      await new Promise((resolve) => { setTimeout(resolve, 200); });
      expect(drive).not.toHaveBeenCalled();
      expect(fired).toEqual([]);
    } finally {
      host.close();
    }
  }, 20_000);
});

describe.skipIf(!KERNEL_AVAILABLE)('a clocked local transport hosts its server traits', () => {
  async function dispatchedTwice(throws: boolean) {
    const kernel = await loadTestKernel();
    const schema = deadlineProgram({ onInit: [], onAnswer: [], ticking: false });
    const transport = createClockedLocalTransport({
      open: (ports) => openLocalKernel({ kernel, schema, halves: 'whole', persistence: nativeMemoryPersistence(kernel), ...ports }),
    });
    let frames = 0;
    const closed: boolean[] = [];
    // A client whose only feed closes has left; this one stays, so the tab is still there for the second dispatch.
    transport.openFeed?.(undefined, { clientId: 'tab-1' }, { opened: () => undefined, closed: () => undefined, frame: () => undefined });
    transport.openFeed?.(undefined, { clientId: 'tab-1' }, {
      opened: () => undefined,
      closed: (refused) => { closed.push(refused); },
      frame: () => {
        frames += 1;
        if (throws) throw new Error('a dead port');
      },
    });
    await transport.dispatchOwn('Desk', { targetTrait: 'Target', event: 'INIT', clientId: 'tab-1' });
    await transport.dispatchOwn('Desk', { targetTrait: 'Target', event: 'RING', clientId: 'tab-1' });
    return { frames, closed };
  }

  it('a feed that failed hears no later dispatch and is told it closed once', async () => {
    expect(await dispatchedTwice(true)).toEqual({ frames: 1, closed: [true] });
  }, 20_000);

  it('control: a feed that takes its frames hears every dispatch', async () => {
    expect(await dispatchedTwice(false)).toEqual({ frames: 2, closed: [] });
  }, 20_000);

  it('fires the tick of a mounted server trait and hands the run to its feed', async () => {
    const kernel = await loadTestKernel();
    const schema = deadlineProgram({ onInit: [], onAnswer: [], ticking: false });
    const target = schema.orbitals[0]?.traits?.[1];
    if (target === undefined || typeof target === 'string' || !('stateMachine' in target)) throw new Error('no Target trait');
    target.ticks = [{ name: 'beat', interval: 50, effects: [['set', '@entity.id', 'a']] }];
    const transport = createClockedLocalTransport({
      open: (ports) => openLocalKernel({ kernel, schema, halves: 'whole', persistence: nativeMemoryPersistence(kernel), ...ports }),
    });
    const frames: string[] = [];
    transport.openFeed?.(undefined, {}, { opened: () => undefined, closed: () => undefined, frame: (_id, data) => { frames.push(data); } });
    await transport.send('Desk', { targetTrait: 'Target', event: 'INIT', clientId: 'tab-1' });
    const stop = transport.runClock();
    try {
      await vi.waitFor(() => expect(frames.some((data) => data.includes('"tick":"beat"'))).toBe(true), { timeout: 5_000 });
    } finally {
      stop();
    }
  }, 20_000);
});

/** Two orbitals on the `/` page, each trait's `INIT` asking its own service. */
const twoRootOrbitals = (): OrbitalSchema => JSON.parse(JSON.stringify({
  name: 'host-root-mount',
  typeContractVersion: 1,
  orbitals: ['First', 'Second'].map((name) => ({
    name,
    entity: { name: `${name}Note`, persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{ name: `${name}Boot`, linkedEntity: `${name}Note`, stateMachine: {
      states: [{ name: 'idle', isInitial: true }],
      transitions: [
        { from: 'idle', to: 'idle', event: 'INIT', effects: [['call-service', name, 'run', {}, { emit: { success: 'OK', failure: 'BAD' } }]] },
        { from: 'idle', to: 'idle', event: 'OK' },
        { from: 'idle', to: 'idle', event: 'BAD' },
      ],
    } }],
    pages: [{ name: `${name}Home`, path: '/', traits: [{ ref: `${name}Boot` }] }],
  })),
}));

describe.skipIf(!KERNEL_AVAILABLE)('openBrowserHost mounts a route', () => {
  async function mounting(first: Promise<void>) {
    const asked: string[] = [];
    const host = await openBrowserHost({
      kernel: await loadTestKernel(),
      databaseName: dbName(),
      schema: twoRootOrbitals(),
      halves: 'whole',
      callService: async (service) => {
        asked.push(service);
        if (service === 'First') await first;
        return {};
      },
    });
    return { host, asked };
  }

  it('a slow INIT in the first orbital does not hold back the next orbital\'s mount', async () => {
    let answer: () => void = () => undefined;
    const { host, asked } = await mounting(new Promise<void>((resolve) => { answer = resolve; }));
    const mounted = host.mountRoute('/');
    try {
      await vi.waitFor(() => expect(asked).toEqual(['First', 'Second']), { timeout: 5_000 });
    } finally {
      answer();
      await mounted;
      host.close();
    }
  }, 20_000);

  it('control: with every INIT answered at once, each orbital is mounted once, in program order', async () => {
    const { host, asked } = await mounting(Promise.resolve());
    try {
      expect(await host.mountRoute('/')).toHaveLength(2);
      expect(asked).toEqual(['First', 'Second']);
    } finally {
      host.close();
    }
  }, 20_000);
});
