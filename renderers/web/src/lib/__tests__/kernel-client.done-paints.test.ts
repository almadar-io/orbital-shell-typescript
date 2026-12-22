import { describe, expect, it, vi } from 'vitest';
import type { EventResponse } from '@almadar/core';
import { createMemoryCircuitStore } from '../../index';
import { createKernelClient } from '../kernel-client';
import type { TransitionObserver } from '../../index';
import { NO_CIRCUIT } from '../circuit-surface';
import type { KernelInstance } from '../kernel-wire';

const render = (trait: string): EventResponse => ({
  success: true,
  transitioned: true,
  states: {},
  emittedEvents: [],
  clientEffectsByTrait: [{ traitName: trait, effect: ['render-ui', 'main', { type: 'stack' }] }],
});

function fakeKernel(outs: unknown[]): KernelInstance {
  let ready = false;
  return {
    keepScenes: () => undefined,
    openedDigest: () => "",
    post: (message) => {
      if (message.includes('"dispatch"')) ready = true;
      return 1;
    },
    run: () => undefined,
    dispatchStages: () => undefined,
    take: () => {
      if (!ready) return '[]';
      ready = false;
      return JSON.stringify(outs);
    },
    answerFramed: () => 1,
    installGpu: () => undefined,
    installIslands: () => undefined,
    registerLazy: () => undefined,
    heldReleased: () => '[]',
    blobsReleased: () => '[]',
    framesSince: () => JSON.stringify({ session: '$program', from: 0, to: 0, ops: [] }),
    sessionTheme: () => undefined,
    sessionLocale: () => undefined,
    sessionIdentity: () => undefined,
    dispatchMode: () => '"hybridClientOnly"',
    traitConfig: () => '{}',
    registeredSchema: () => '{}',
    getState: () => '',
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

describe('a dispatch whose server leg settles past its folds', () => {
  it('hands the settled response to the onServer painter, so a re-fetch repaints', async () => {
    const local = render('TaskDetail');
    const folded = render('TaskPersistor');
    const refetch = render('TaskDetail');
    const kernel = fakeKernel([
      { kind: 'local', input: 1, responses: [local], awaiting: [] },
      { kind: 'folded', input: 1, response: folded },
      { kind: 'done', input: 1, responses: [refetch], rejections: [] },
    ]);
    const client = createKernelClient({
      instance: Promise.resolve(kernel),
      store: createMemoryCircuitStore([]),
      traitIndex: NO_CIRCUIT,
      registered: Promise.resolve({ kind: 'unreachable', message: 'none' }),
      clientId: 'test',
    });
    const onServer = vi.fn();
    const outcome = await client.dispatch({ event: 'SAVE', targetTrait: 'TaskDetail' }, { onLocal: () => undefined, onServer });
    expect(onServer).toHaveBeenCalledTimes(2);
    expect(onServer).toHaveBeenLastCalledWith(refetch.clientEffectsByTrait);
    expect(outcome.serverPainted).toBe(true);
  });
});

describe('the client door decodes what the kernel answers', () => {
  const routeMounts = (answer: string) =>
    createKernelClient({
      instance: Promise.resolve({ ...fakeKernel([]), routeMounts: () => answer }),
      store: createMemoryCircuitStore([]),
      traitIndex: NO_CIRCUIT,
      registered: Promise.resolve({ kind: 'unreachable', message: 'none' }),
      clientId: 'test',
    }).routeMounts('/');

  it('a_decoder_rejects_a_drifted_shape', { timeout: 1000 }, async () => {
    await expect(routeMounts('[{"trait":"T","event":"BOOT"}]')).rejects.toThrow('kernel wire');
    await expect(routeMounts('{}')).rejects.toThrow('kernel wire');
  });

  it('control: the declared shape is read', { timeout: 1000 }, async () => {
    await expect(routeMounts('[{"trait":"T","event":"INIT"}]')).resolves.toEqual([{ trait: 'T', event: 'INIT' }]);
  });
});

describe('declaring transition observation at boot', () => {
  const watching: TransitionObserver = { onTransition: () => undefined };
  const declared = async (observer?: TransitionObserver): Promise<boolean[]> => {
    const setObservesTransitions = vi.fn();
    const kernel = { ...fakeKernel([{ kind: 'done', input: 1, responses: [render('T')], rejections: [] }]), setObservesTransitions };
    const client = createKernelClient({
      instance: Promise.resolve(kernel),
      store: createMemoryCircuitStore([]),
      traitIndex: NO_CIRCUIT,
      registered: Promise.resolve({ kind: 'unreachable', message: 'none' }),
      clientId: 'test',
      ...(observer !== undefined ? { observer } : {}),
    });
    await client.dispatch({ event: 'GO', targetTrait: 'T' }, { onLocal: () => undefined, onServer: () => undefined });
    return setObservesTransitions.mock.calls.map(([on]) => on);
  };

  it('declares observing exactly when an observer is passed', async () => {
    expect(await declared(watching)).toEqual([true]);
    expect(await declared()).toEqual([false]);
  });

  it('a later client with an observer on a shared kernel declares observing', async () => {
    const setObservesTransitions = vi.fn();
    const kernel = { ...fakeKernel([{ kind: 'done', input: 1, responses: [render('T')], rejections: [] }]), setObservesTransitions };
    const instance = Promise.resolve(kernel);
    const client = (observer?: TransitionObserver) =>
      createKernelClient({
        instance,
        store: createMemoryCircuitStore([]),
        traitIndex: NO_CIRCUIT,
        registered: Promise.resolve({ kind: 'unreachable', message: 'none' }),
        clientId: 'test',
        ...(observer !== undefined ? { observer } : {}),
      });
    await client().dispatch({ event: 'GO', targetTrait: 'T' }, { onLocal: () => undefined, onServer: () => undefined });
    await client(watching).dispatch({ event: 'GO', targetTrait: 'T' }, { onLocal: () => undefined, onServer: () => undefined });
    await client().dispatch({ event: 'GO', targetTrait: 'T' }, { onLocal: () => undefined, onServer: () => undefined });
    expect(setObservesTransitions.mock.calls.map(([on]) => on)).toEqual([false, true]);
  });
});
