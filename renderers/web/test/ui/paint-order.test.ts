import { describe, expect, it, vi } from 'vitest';
import type { EventResponse } from '@almadar/core';
import type { ClientIn, ClientOut } from '@almadar/core/kernel-wire';
import { act, renderHook, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { createMemoryCircuitStore, type EventTransport } from '../../src/index';
import { usePortNavigation } from '../../src/hooks/usePortNavigation';
import { createKernelClient, type Opened } from '../../src/lib/kernel-client';
import { recordingKernel } from './helpers/recording-kernel';

const draws = (event: string): EventResponse => ({
  success: true,
  transitioned: true,
  states: {},
  emittedEvents: [],
  clientEffectsByTrait: [{ traitName: 'Stage', event, effect: ['render-ui', 'main', { type: 'stack' }] }],
});

/** The event of a pushed message that also carries the server's answer to the page's mount. */
const WITH_ANSWER = 'PUSHED_BEFORE_THE_ANSWER';
/** The event of a pushed message whose last answer comes with the message after it. */
const UNFINISHED = 'STILL_RUNNING';
/** A navigation the kernel answers only once ARRIVES reaches it: later navigations open their pages first. */
const SLOW = '/slow';
const ARRIVES = 'SLOW_PAGE_ARRIVES';

/** Opens page A, whose mount draws OPEN, and answers every later input with one drawing of its own. */
function pageOpening() {
  let push: ((data: string) => void) | undefined;
  let navigation = 0;
  let unfinished: number | undefined;
  let slow: number | undefined;
  const opens = (input: number, path: string, event: string): ClientOut[] => [
    {
      kind: 'page', input, path, page: 'A', params: {}, notFound: false, hostSignIn: false,
      access: { verdict: 'admitted' }, ancestors: [], history: 'push', left: [], trail: [], rewritten: false,
    },
    { kind: 'mounted', input, seeds: [], awaiting: [], embedded: [] },
    { kind: 'folded', input, response: draws(event) },
  ];
  const { kernel } = recordingKernel((text, input): ClientOut[] => {
    const message: ClientIn = JSON.parse(text);
    if (message.kind === 'navigate' && message.path === SLOW) {
      slow = input;
      return [];
    }
    if (message.kind === 'navigate') {
      navigation = input;
      return [...opens(input, '/a', 'OPEN'), { kind: 'openFeed' }];
    }
    if (message.kind === 'feedFrame' && message.data === ARRIVES && slow !== undefined) {
      return [...opens(slow, SLOW, 'SLOW_OPEN'), { kind: 'done', input, responses: [], rejections: [] }];
    }
    if (message.kind === 'feedFrame' && message.data === UNFINISHED) {
      unfinished = input;
      return [{ kind: 'folded', input, response: draws(message.data) }];
    }
    if (message.kind === 'feedFrame') {
      return [
        { kind: 'done', input, responses: [draws(message.data)], rejections: [] },
        ...(unfinished !== undefined ? [{ kind: 'done' as const, input: unfinished, responses: [], rejections: [] }] : []),
        ...(message.data === WITH_ANSWER ? [{ kind: 'folded' as const, input: navigation, response: draws('ANSWERED') }] : []),
      ];
    }
    if (message.kind === 'dispatch') {
      return [{ kind: 'local', input, responses: [draws('CLICKED')], awaiting: [] }, { kind: 'done', input, responses: [], rejections: [] }];
    }
    return [];
  });
  const transport: EventTransport = {
    register: () => Promise.reject(new Error('this test registers nothing')),
    unregister: () => Promise.resolve(),
    send: () => Promise.reject(new Error('this test sends nothing')),
    post: () => Promise.resolve({ kind: 'unreachable', message: 'none' }),
    openFeed: (_since, _params, sink) => {
      push = (data) => sink.frame(undefined, data);
      return () => undefined;
    },
  };
  const client = createKernelClient({
    instance: Promise.resolve(kernel),
    store: createMemoryCircuitStore([]),
    transport,
    registered: () => Promise.resolve({ kind: 'unreachable', message: 'none' }),
    clientId: 'test',
  });
  const painted: string[] = [];
  const note = (effects: EventResponse['clientEffectsByTrait']): void => {
    for (const { event } of effects ?? []) if (event !== undefined) painted.push(event);
  };
  const finished: string[] = [];
  client.feed((outcome) => finished.push(...(outcome.response.clientEffectsByTrait ?? []).map(({ event }) => event ?? '')), note);
  const mount = (opened: Opened) => void client.mountOpened(opened, { onLocal: (_trait, local) => note(local.clientEffectsByTrait), onServer: note });
  const click = () => client.dispatch({ event: 'CLICK', targetTrait: 'Stage' }, { onLocal: (local) => note(local.clientEffectsByTrait), onServer: note });
  return { client, painted, finished, mount, click, push: (event: string) => push?.(event) };
}

describe('drawings reach the page in the order the kernel made them', () => {
  it('a pushed message that lands before the opened page took its mount paints after that mount', { timeout: 2000 }, async () => {
    const { client, painted, mount, push } = pageOpening();
    const opened = client.open({ kind: 'navigate', path: '/a' });
    await opened.page;
    push('STAGE_SHOWN');
    mount(opened);
    await vi.waitFor(() => expect(painted).toEqual(['OPEN', 'STAGE_SHOWN']));
  });

  it('an answer of the mount that came after the push paints after it', { timeout: 2000 }, async () => {
    const { client, painted, mount, push } = pageOpening();
    const opened = client.open({ kind: 'navigate', path: '/a' });
    await opened.page;
    push(WITH_ANSWER);
    mount(opened);
    await vi.waitFor(() => expect(painted).toEqual(['OPEN', WITH_ANSWER, 'ANSWERED']));
  });

  it('so does a press', { timeout: 2000 }, async () => {
    const { client, painted, mount, click } = pageOpening();
    const opened = client.open({ kind: 'navigate', path: '/a' });
    await opened.page;
    const clicked = click();
    await Promise.resolve();
    mount(opened);
    await clicked;
    expect(painted).toEqual(['OPEN', 'CLICKED']);
  });

  it('a page nobody will paint lets the messages behind it through', { timeout: 2000 }, async () => {
    const { client, painted, push } = pageOpening();
    const opened = client.open({ kind: 'navigate', path: '/a' });
    await opened.page;
    push('STAGE_SHOWN');
    expect(opened.waiting()).toBe(true);
    opened.release();
    expect(painted).toEqual(['STAGE_SHOWN']);
    expect(opened.waiting()).toBe(false);
  });

  it('letting a newer page go keeps what waits behind it behind the older page', { timeout: 2000 }, async () => {
    const { client, painted, mount, push } = pageOpening();
    const older = client.open({ kind: 'navigate', path: '/a' });
    await older.page;
    const newer = client.open({ kind: 'navigate', path: '/a' });
    await newer.page;
    push('STAGE_SHOWN');
    newer.release();
    expect(painted).toEqual([]);
    mount(older);
    await vi.waitFor(() => expect(painted).toEqual(['OPEN', 'STAGE_SHOWN']));
  });

  it('a page asked for first that opens last keeps its mount when the page before it was taken', { timeout: 2000 }, async () => {
    const { client, painted, mount, push } = pageOpening();
    const slow = client.open({ kind: 'navigate', path: SLOW });
    const quick = client.open({ kind: 'navigate', path: '/a' });
    await quick.page;
    mount(quick);
    await vi.waitFor(() => expect(painted).toEqual(['OPEN']));
    push(ARRIVES);
    expect((await slow.page)?.path).toBe(SLOW);
    mount(slow);
    await vi.waitFor(() => expect(painted).toEqual(['OPEN', 'SLOW_OPEN']));
  });

  it('taking the page that opened last lets go of the one opened before it, whichever was asked for first', { timeout: 2000 }, async () => {
    const { client, painted, mount, push } = pageOpening();
    const slow = client.open({ kind: 'navigate', path: SLOW });
    const quick = client.open({ kind: 'navigate', path: '/a' });
    await quick.page;
    push(ARRIVES);
    await slow.page;
    mount(slow);
    await vi.waitFor(() => expect(painted).toContain('SLOW_OPEN'));
    push('STAGE_SHOWN');
    expect(painted).toEqual(['SLOW_OPEN', 'STAGE_SHOWN']);
    expect(quick.waiting()).toBe(false);
  });

  it('a listener that fails leaves the messages after it their turn', { timeout: 2000 }, async () => {
    const { client, painted, push } = pageOpening();
    const stop = client.feed(() => { throw new Error('a listener failed'); }, () => undefined);
    const opened = client.open({ kind: 'navigate', path: '/a' });
    await opened.page;
    push('FIRST');
    push('SECOND');
    opened.release();
    stop();
    expect(painted).toEqual(['FIRST', 'SECOND']);
  });

  it('a mount that fails to draw still fails its page, after the messages behind it had their turn', { timeout: 2000 }, async () => {
    const { client, painted, push } = pageOpening();
    const opened = client.open({ kind: 'navigate', path: '/a' });
    await opened.page;
    push('STAGE_SHOWN');
    await expect(client.mountOpened(opened, { onServer: () => { throw new Error('the page cannot draw this'); } })).rejects.toThrow('the page cannot draw this');
    expect(painted).toEqual(['STAGE_SHOWN']);
  });

  it('a pushed message that ends late does not paint over the one that came after it', { timeout: 2000 }, async () => {
    const { client, painted, finished, mount, push } = pageOpening();
    const opened = client.open({ kind: 'navigate', path: '/a' });
    await opened.page;
    mount(opened);
    await vi.waitFor(() => expect(painted).toEqual(['OPEN']));
    push(UNFINISHED);
    expect(painted).toEqual(['OPEN', UNFINISHED]);
    push('STAGE_SHOWN');
    expect(painted).toEqual(['OPEN', UNFINISHED, 'STAGE_SHOWN']);
    expect(finished).toEqual(['STAGE_SHOWN', UNFINISHED]);
  });

  it('control: once the page took its mount, a pushed message paints at once', { timeout: 2000 }, async () => {
    const { client, painted, mount, push } = pageOpening();
    const opened = client.open({ kind: 'navigate', path: '/a' });
    await opened.page;
    mount(opened);
    await vi.waitFor(() => expect(painted).toEqual(['OPEN']));
    push('STAGE_SHOWN');
    expect(painted).toEqual(['OPEN', 'STAGE_SHOWN']);
  });

  const hosted = (wrapper?: typeof StrictMode) => {
    const page = pageOpening();
    const view = renderHook(() => usePortNavigation({ program: null, credential: 'absent', onViewerChanged: () => undefined }), { ...(wrapper !== undefined ? { wrapper } : {}) });
    act(() => view.result.current.onClient(page.client));
    act(() => view.result.current.navigate('/a'));
    return { ...page, view };
  };

  it('a host that goes away before a view took its page lets the messages behind it through', { timeout: 3000 }, async () => {
    const { view, painted, push } = hosted();
    await waitFor(() => expect(view.result.current.shown?.page.path).toBe('/a'));
    act(() => push('STAGE_SHOWN'));
    expect(painted).toEqual([]);
    view.unmount();
    await waitFor(() => expect(painted).toEqual(['STAGE_SHOWN']));
  });

  it('control: double effects in development keep the page waiting for its view', { timeout: 3000 }, async () => {
    const { view, painted, push, mount } = hosted(StrictMode);
    await waitFor(() => expect(view.result.current.shown?.page.path).toBe('/a'));
    act(() => push('STAGE_SHOWN'));
    const opened = view.result.current.shown?.opened;
    if (opened === undefined) throw new Error('no page opened');
    mount(opened);
    await waitFor(() => expect(painted).toEqual(['OPEN', 'STAGE_SHOWN']));
  });
});
