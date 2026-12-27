import { describe, expect, it } from 'vitest';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { EventResponse } from '@almadar/core';
import { createMemoryCircuitStore } from '@almadar/shell-runtime/client/circuit-store';
import type { KernelGpuHost } from '@almadar/shell-runtime/kernel/wire';
import { createKernelClient } from '../src/lib/kernel-client';
import type { KernelInstance } from '../src/lib/kernel-wire';

const response = (): EventResponse => ({ success: true, transitioned: true, states: { Sim: 'idle' }, emittedEvents: [] });

interface Posted {
  kind: string;
  trait?: string;
  event?: string;
  held?: number;
  entityId?: string;
}

interface Seen {
  installed: Array<KernelGpuHost>;
  completed: Array<(json: string) => void>;
  posted: Posted[];
}

/** The kernel owns the held payload's release (it takes it with the `dispatchHeld` input), so a refused input answers `failed` and the client has nothing to drop. */
function fakeKernel(seen: Seen, heldFails = false): KernelInstance {
  let next = 0;
  let outs: string[] = [];
  return {
    keepScenes: () => undefined,
    openedProgram: () => ({ boot: () => { throw new Error('this test opens one kernel'); }, free: () => undefined }),
    post: (message) => {
      const posted: Posted = JSON.parse(message);
      seen.posted.push(posted);
      next += 1;
      if (posted.kind === 'dispatch' || posted.kind === 'dispatchHeld') {
        outs.push(JSON.stringify(posted.kind === 'dispatchHeld' && heldFails
          ? { kind: 'failed', input: next, message: 'no completion payload is held' }
          : { kind: 'done', input: next, responses: [response()], rejections: [] }));
      }
      return next;
    },
    run: () => undefined,
    dispatchStages: () => undefined,
    take: () => {
      const out = `[${outs.join(',')}]`;
      outs = [];
      return out;
    },
    answerFramed: () => 1,
    installGpu: (gpu: KernelGpuHost, completed: (json: string) => void) => { seen.installed.push(gpu); seen.completed.push(completed); },
    installIslands: () => undefined,
    registerLazy: () => undefined,
    heldReleased: () => '[]',
    blobsReleased: () => '[]',
    framesSince: () => JSON.stringify({ session: '$program', from: 0, to: 0, ops: [] }),
    frameAdmits: () => 'applied',
    sessionTheme: () => undefined,
    sessionLocale: () => undefined,
    sessionIdentity: () => undefined,
    sessionViewer: () => '{"user":{"id":"anonymous"},"signedIn":false}',
    dispatchMode: () => '"hybridClientOnly"',
    traitConfig: () => '{}',
    registeredSchema: () => '{}',
    getState: () => 'idle',
    stateBrowserStore: () => undefined,
    setViewerLocale: () => undefined,
    setRecordEntityAfter: () => undefined,
    setHopEffects: () => undefined,
    setTraceOn: () => undefined,
    takeTrace: () => '[]',
    setObservesTransitions: () => undefined,
    setTraceCost: () => undefined,
    setTraceSteps: () => undefined,
    takeTraceViews: () => '[]',
    setFrameEffectResults: () => undefined,
    bootMounts: () => '[]',
    routeMounts: () => '[]',
    pageCircuit: () => '{}',
    contractQuery: () => '{}',
    seed: () => undefined,
    free: () => undefined,
  };
}

const seenNow = (): Seen => ({ installed: [], completed: [], posted: [] });
const heldPosts = (seen: Seen): Posted[] => seen.posted.filter((p) => p.kind === 'dispatchHeld');
const clientOver = (k: KernelInstance, withGpu = true) => createKernelClient({
  instance: Promise.resolve(k),
  store: createMemoryCircuitStore(),
  registered: () => Promise.resolve({ kind: 'unreachable' as const, message: 'none' }),
  clientId: 'test',
  ...(withGpu ? { gpu: Promise.resolve(gpuHost) } : {}),
});
const gpuHost: KernelGpuHost = { closeAll: () => undefined };
const settle = (): Promise<void> => new Promise((done) => setTimeout(done, 0));
setFlagsFromString('--expose_gc');
const collect: () => void = runInNewContext('gc');
const collected = async (ref: WeakRef<object>): Promise<boolean> => {
  for (let i = 0; i < 5 && ref.deref() !== undefined; i++) { await settle(); collect(); }
  return ref.deref() === undefined;
};

describe('kernel client — a host GPU answerer', () => {
  it('is installed before the first dispatch, and a completion runs its route event with the payload the kernel holds', async () => {
    const seen = seenNow();
    const client = clientOver(fakeKernel(seen));
    await client.dispatch({ event: 'START', targetTrait: 'Sim' }, { onLocal: () => undefined, onServer: () => undefined });
    expect(seen.installed).toEqual([gpuHost]);
    expect(seen.posted.filter((p) => p.kind === 'dispatch')).toHaveLength(1);
    seen.completed[0]?.(JSON.stringify({ traitName: 'Sim', event: 'GPU_RESULT', heldPayload: 7 }));
    await settle();
    expect(heldPosts(seen)).toEqual([{ kind: 'dispatchHeld', trait: 'Sim', event: 'GPU_RESULT', held: 7 }]);
    expect(seen.posted.filter((p) => p.kind === 'dispatch'), 'a held completion never crosses as a payload').toHaveLength(1);
  });

  it('a completion is painted by the running frame clock, as a tick is', async () => {
    const seen = seenNow();
    const client = clientOver(fakeKernel(seen));
    const painted: string[] = [];
    const stop = client.startFrames((outcomes) => { painted.push(...outcomes.map((o) => o.response.states['Sim'] ?? '')); });
    await client.dispatch({ event: 'START', targetTrait: 'Sim' }, { onLocal: () => undefined, onServer: () => undefined });
    seen.completed[0]?.(JSON.stringify({ traitName: 'Sim', event: 'GPU_RESULT', heldPayload: 4 }));
    await settle();
    expect(painted).toEqual(['idle']);
    stop();
    seen.completed[0]?.(JSON.stringify({ traitName: 'Sim', event: 'GPU_RESULT', heldPayload: 5 }));
    await settle();
    expect(painted, 'a stopped clock paints nothing more').toEqual(['idle']);
  });

  it('a completion that takes no route dispatches nothing', async () => {
    const seen = seenNow();
    const client = clientOver(fakeKernel(seen));
    await client.dispatch({ event: 'START', targetTrait: 'Sim' }, { onLocal: () => undefined, onServer: () => undefined });
    seen.completed[0]?.('null');
    await settle();
    expect(heldPosts(seen)).toEqual([]);
  });

  it('a completion the kernel refuses is posted once and paints nothing; the kernel owns the held payload', async () => {
    const seen = seenNow();
    const client = clientOver(fakeKernel(seen, true));
    const painted: string[] = [];
    client.startFrames((outcomes) => { painted.push(...outcomes.map((o) => o.response.states['Sim'] ?? '')); });
    await client.dispatch({ event: 'START', targetTrait: 'Sim' }, { onLocal: () => undefined, onServer: () => undefined });
    seen.completed[0]?.(JSON.stringify({ traitName: 'Sim', event: 'GPU_RESULT', heldPayload: 9 }));
    await settle();
    expect(heldPosts(seen)).toEqual([{ kind: 'dispatchHeld', trait: 'Sim', event: 'GPU_RESULT', held: 9 }]);
    expect(painted).toEqual([]);
  });

  const viewsPosted = (seen: Seen): Posted[] => seen.posted.filter((p) => p.kind === 'views');

  it('a_client_hand_over_reports_no_view_loss', async () => {
    const seen = seenNow();
    const client = clientOver(fakeKernel(seen), false);
    const stop = client.startFrames(() => undefined);
    await client.dispatch({ event: 'START', targetTrait: 'Sim' }, { onLocal: () => undefined, onServer: () => undefined });
    await settle();
    const before = viewsPosted(seen).length;
    stop();
    client.startFrames(() => undefined);
    await settle();
    expect(viewsPosted(seen)).toHaveLength(before);
  });

  it('control: the_last_view_leaving_reports_frames_false', async () => {
    const seen = seenNow();
    const client = clientOver(fakeKernel(seen), false);
    const stop = client.startFrames(() => undefined);
    await client.dispatch({ event: 'START', targetTrait: 'Sim' }, { onLocal: () => undefined, onServer: () => undefined });
    await settle();
    stop();
    await settle();
    expect(viewsPosted(seen).at(-1)).toEqual({ kind: 'views', frames: false, feed: false });
  });

  it('control: with no answerer nothing is installed', async () => {
    const seen = seenNow();
    const client = clientOver(fakeKernel(seen), false);
    await client.dispatch({ event: 'START', targetTrait: 'Sim' }, { onLocal: () => undefined, onServer: () => undefined });
    expect(seen.installed).toEqual([]);
  });
});

describe('kernel client — what the kernel keeps across the wasm boundary', () => {
  // `seen.completed` stands for wasm-bindgen's externref table: a GC root that keeps the route the kernel was handed.
  const opened = async (seen: Seen): Promise<{ kernel: WeakRef<KernelInstance>; client: WeakRef<object> }> => {
    const k = fakeKernel(seen);
    const client = clientOver(k);
    await client.dispatch({ event: 'START', targetTrait: 'Sim' }, { onLocal: () => undefined, onServer: () => undefined });
    return { kernel: new WeakRef(k), client: new WeakRef(client) };
  };

  it('the completion route it hands the kernel never keeps the kernel alive once nothing else holds it', async () => {
    const seen = seenNow();
    const refs = await opened(seen);
    expect(seen.completed).toHaveLength(1);
    expect(await collected(refs.client), 'the client is let go').toBe(true);
    expect(await collected(refs.kernel), 'the kernel is collectable, so its finalizer frees the wasm side').toBe(true);
  });

  it('edge: a completion that arrives after the kernel was let go does nothing', async () => {
    const seen = seenNow();
    const refs = await opened(seen);
    expect(await collected(refs.kernel)).toBe(true);
    expect(() => seen.completed[0]?.(JSON.stringify({ traitName: 'Sim', event: 'GPU_RESULT', heldPayload: 9 }))).not.toThrow();
    await settle();
    expect(heldPosts(seen)).toEqual([]);
  });

  it('control: while the client is held, the route still reaches it after a collection', async () => {
    const seen = seenNow();
    const client = clientOver(fakeKernel(seen));
    await client.dispatch({ event: 'START', targetTrait: 'Sim' }, { onLocal: () => undefined, onServer: () => undefined });
    for (let i = 0; i < 3; i++) { await settle(); collect(); }
    seen.completed[0]?.(JSON.stringify({ traitName: 'Sim', event: 'GPU_RESULT', heldPayload: 3 }));
    await settle();
    expect(heldPosts(seen)).toEqual([{ kind: 'dispatchHeld', trait: 'Sim', event: 'GPU_RESULT', held: 3 }]);
    expect(client).toBeDefined();
  });
});
