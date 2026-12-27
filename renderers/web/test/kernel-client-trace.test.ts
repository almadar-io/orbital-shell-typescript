// EXEC-DIST-14: a trace stream reads the kernel, not the client that opened the kernel, so it runs on over a page change.
import { describe, expect, it } from 'vitest';
import type { JsonObject, TraitDefinition } from '@almadar/core';
import { createMemoryCircuitStore } from '../src/index.js';
import { createKernelClient } from '../src/lib/kernel-client';
import type { KernelInstance } from '../src/lib/kernel-wire';

const trait: TraitDefinition = {
  name: 'Catalog',
  states: [{ name: 'idle', isInitial: true }],
  transitions: [{ from: 'idle', to: 'idle', event: 'OPEN' }],
};

function tracedKernel() {
  const views: JsonObject[] = [];
  const switched: string[] = [];
  const waiting: number[] = [];
  let posted = 0;
  const kernel: KernelInstance = {
    keepScenes: () => undefined,
    openedProgram: () => ({ boot: () => { throw new Error('this test opens one kernel'); }, free: () => undefined }),
    post: (message) => {
      posted += 1;
      if (message.includes('"dispatch"')) waiting.push(posted);
      return posted;
    },
    run: () => undefined,
    dispatchStages: () => undefined,
    take: () => JSON.stringify(waiting.splice(0).map((input) => ({ kind: 'done', input, responses: [{ success: true, transitioned: true, states: { Catalog: 'idle' }, emittedEvents: [] }], rejections: [] }))),
    answerFramed: () => 1,
    installGpu: () => undefined,
    installIslands: () => undefined,
    registerLazy: () => undefined,
    heldReleased: () => '[]',
    blobsReleased: () => '[]',
    framesSince: () => JSON.stringify({ session: '$program', from: 0, to: 1, ops: [['clear']] }),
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
    setTraceOn: (on) => { switched.push(`on ${on}`); },
    takeTrace: () => '[]',
    setObservesTransitions: () => undefined,
    setTraceCost: (on) => { switched.push(`cost ${on}`); },
    setTraceSteps: () => undefined,
    takeTraceViews: () => JSON.stringify(views.splice(0)),
    setFrameEffectResults: () => undefined,
    bootMounts: () => '[]',
    routeMounts: () => '[]',
    pageCircuit: () => '{}',
    contractQuery: () => '{}',
    seed: () => undefined,
    free: () => undefined,
  };
  return { kernel, views, switched };
}

const item = (cost: boolean): JsonObject => ({ type: 'trace', dispatch: { seq: 1, outcomes: [{ trait: 'Catalog', ...(cost ? { cost: { ns: 5 } } : {}) }] } });
const clientOver = (kernel: KernelInstance) => createKernelClient({
  instance: Promise.resolve(kernel),
  store: createMemoryCircuitStore([trait]),
  registered: () => Promise.resolve({ kind: 'unreachable', message: 'none' }),
  clientId: 'test',
});
const open = (client: ReturnType<typeof clientOver>) => client.dispatch({ event: 'OPEN', targetTrait: 'Catalog' }, { onLocal: () => undefined, onServer: () => undefined });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('a trace stream over a kernel whose client a page change replaced', () => {
  it('hears the kernel from the successor client, and one opened before the change runs on', async () => {
    const { kernel, views, switched } = tracedKernel();
    const first = clientOver(kernel);
    await first.routeMounts('/');
    const early: JsonObject[] = [];
    const late: JsonObject[] = [];
    const stopEarly = first.traceStream(['Catalog'], (i) => early.push(i), { cost: false, steps: false });
    const second = clientOver(kernel);
    await second.routeMounts('/');
    const stopLate = second.traceStream(['Catalog'], (i) => late.push(i), { cost: true, steps: false });
    await settle();
    expect(switched.filter((s) => s.startsWith('cost')).at(-1)).toBe('cost true');
    views.push({ plain: item(false), costed: item(true) });
    await open(second);
    await settle();
    expect(early).toEqual([item(false)]);
    expect(late).toEqual([item(true)]);
    stopLate();
    await settle();
    expect(switched).not.toContain('on false');
    stopEarly();
    await settle();
    expect(switched.at(-1)).toBe('on false');
  });

  it('hands what the graphics card took to the streams that asked for cost alone', async () => {
    const { kernel, views } = tracedKernel();
    const client = clientOver(kernel);
    await client.routeMounts('/');
    const plain: JsonObject[] = [];
    const costed: JsonObject[] = [];
    client.traceStream(['Catalog'], (i) => plain.push(i), { cost: false, steps: false });
    client.traceStream(['Catalog'], (i) => costed.push(i), { cost: true, steps: false });
    await settle();
    const graphics = { type: 'trace', graphics: { kind: 'picture', startNs: 1, ns: 9, passes: [{ name: 'scene3d lit', count: 1, ns: 9 }], untimed: 0 } };
    views.push({ graphics });
    await open(client);
    await settle();
    expect(plain).toEqual([]);
    expect(costed).toEqual([graphics]);
  });
});
