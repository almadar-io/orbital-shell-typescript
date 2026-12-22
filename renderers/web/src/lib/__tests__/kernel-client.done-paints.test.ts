import { describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { EventResponse } from '@almadar/core';
import type { ClientIn, HostCredential, TraitSurface } from '@almadar/core/kernel-wire';
import { getTraitPresence } from '../../core';
import { usePortNavigation } from '../../hooks/usePortNavigation';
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
    sessionViewer: () => '{"user":{"id":"anonymous"},"signedIn":false}',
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

describe('the one outcome of several answered legs', () => {
  const answer = (trait: string, state: string): EventResponse => ({
    success: true,
    transitioned: true,
    states: { [trait]: state },
    emittedEvents: [],
  });
  const dispatched = async (responses: EventResponse[]) => {
    const [first, ...rest] = responses;
    const client = createKernelClient({
      instance: Promise.resolve(fakeKernel([
        { kind: 'local', input: 1, responses: [first], awaiting: [] },
        { kind: 'done', input: 1, responses: rest, rejections: [] },
      ])),
      store: createMemoryCircuitStore([]),
      traitIndex: NO_CIRCUIT,
      registered: Promise.resolve({ kind: 'unreachable', message: 'none' }),
      clientId: 'test',
    });
    return (await client.dispatch({ event: 'SAVE', targetTrait: 'Cart' }, { onLocal: () => undefined, onServer: () => undefined })).response;
  };

  it('keeps the rejections and states of every leg', async () => {
    const response = await dispatched([
      { ...answer('Cart', 'idle'), rejections: [{ code: 'cascade-capped', trait: 'Cart', event: 'ADD' }] },
      { ...answer('Cart', 'saved'), rejections: [{ code: 'cascade-capped', trait: 'Stock', event: 'TAKE' }] },
      answer('Stock', 'held'),
    ]);
    expect(response.rejections?.map((r) => r.trait)).toEqual(['Cart', 'Stock']);
    expect(response.states).toEqual({ Cart: 'saved', Stock: 'held' });
  });

  it('control: a single answered leg is handed as it came', async () => {
    expect(await dispatched([answer('Cart', 'idle')])).toEqual(answer('Cart', 'idle'));
  });
});

const quietOptions = (instance: KernelInstance) => ({
  instance: Promise.resolve(instance),
  store: createMemoryCircuitStore([]),
  traitIndex: NO_CIRCUIT,
  registered: Promise.resolve({ kind: 'unreachable' as const, message: 'none' }),
  clientId: 'test',
});

describe('the credential a host posts', () => {
  const posted = (first: { credential: HostCredential; viewerId?: string }, next: { credential: HostCredential; viewerId?: string }) => {
    const client = createKernelClient(quietOptions(fakeKernel([])));
    const messages: ClientIn[] = [];
    const hook = renderHook(
      (props: { credential: HostCredential; viewerId?: string }) => usePortNavigation({ program: null, ...props, onViewerChanged: () => undefined }),
      { initialProps: first },
    );
    act(() => hook.result.current.onClient({ ...client, open: (message) => { messages.push(message); return client.open(message); } }));
    hook.rerender(next);
    hook.unmount();
    return messages.filter((message) => message.kind === 'credential');
  };

  it('a held user change posts the new raw subject and no sign-out', () => {
    expect(posted({ credential: 'held', viewerId: 'u1' }, { credential: 'held', viewerId: 'u2' })).toEqual([
      { kind: 'credential', credential: 'held', subject: 'u1' },
      { kind: 'credential', credential: 'held', subject: 'u2' },
    ]);
  });

  it('control: a credential that is not held names no subject', () => {
    expect(posted({ credential: 'restoring', viewerId: 'u1' }, { credential: 'absent', viewerId: 'u1' })).toEqual([
      { kind: 'credential', credential: 'restoring' },
      { kind: 'credential', credential: 'absent' },
    ]);
  });
});

describe('the presence a host reports', () => {
  const surface = (name: string, whileVisible: boolean): TraitSurface => ({
    name,
    orbital: 'Lab',
    shared: true,
    browser: false,
    frameKey: '$shared::Board',
    ticks: [{ name: 'tick', whileVisible, runsInBackground: false }],
    states: ['idle'],
    initial: 'idle',
    events: [],
    emits: [],
    listens: [],
    transitions: [],
    paintsGuestViews: false,
  });
  const reported = async (whileVisible: boolean) => {
    const messages: ClientIn[] = [];
    const kernel: KernelInstance = { ...fakeKernel([]), post: (text) => { const message: ClientIn = JSON.parse(text); messages.push(message); return 1; } };
    const client = createKernelClient({
      ...quietOptions(kernel),
      traitIndex: { byName: new Map([['View', surface('View', false)], ['Art', surface('Art', whileVisible)]]) },
    });
    const stop = client.startFrames(() => undefined);
    await new Promise((done) => setTimeout(done, 0));
    const box = document.createElement('div');
    const wrapper = document.createElement('div');
    wrapper.appendChild(box);
    document.body.appendChild(wrapper);
    const detach = getTraitPresence().attach('View', wrapper);
    detach();
    stop();
    wrapper.remove();
    return messages.filter((message) => message.kind === 'onScreen');
  };

  it('each trait reports its own fact once per change, with no onScreen while nothing of it is painted', async () => {
    expect(await reported(true)).toEqual([
      { kind: 'onScreen', trait: 'View' },
      { kind: 'onScreen', trait: 'Art' },
      { kind: 'onScreen', trait: 'View', onScreen: false },
      { kind: 'onScreen', trait: 'View' },
    ]);
  });

  it('control: a program with no [visible] tick reports no presence', async () => {
    expect(await reported(false)).toEqual([]);
  });
});

describe('the trait config a host reads', () => {
  const config = async (answer: string) => {
    const client = createKernelClient(quietOptions({ ...fakeKernel([{ kind: 'done', input: 1, responses: [], rejections: [] }]), traitConfig: () => answer }));
    await client.dispatch({ event: 'GO', targetTrait: 'T' });
    return () => client.traitConfig('T');
  };

  it('a config that is not the knob map is refused', async () => {
    expect(await config('[1]')).toThrow('kernel wire');
  });

  it('control: the knob map is read', async () => {
    expect((await config('{"hint":null,"rows":3}'))()).toEqual({ hint: null, rows: 3 });
  });
});
