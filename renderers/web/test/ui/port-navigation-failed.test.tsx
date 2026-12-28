// G-CROSS-1302: a page the kernel could not open is reported with its reason, never left blank and silent.
import { renderHook, waitFor, act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createMemoryCircuitStore } from '../../src/index.js';
import { usePortNavigation } from '../../src/hooks/usePortNavigation';
import { createKernelClient } from '../../src/lib/kernel-client';
import { recordingKernel } from './helpers/recording-kernel';
import type { ClientOut } from '@almadar/core/kernel-wire';

const pageOut = (input: number, path: string) => ({ kind: 'page', input, page: 'Notes', path, params: {}, notFound: false, hostSignIn: false, access: { verdict: 'admitted' }, ancestors: [], history: 'replace', left: [], trail: [], rewritten: false });

function navigationOver(refused: ReadonlySet<string>) {
  const { kernel } = recordingKernel((message, input) => {
    const path = /"path":"([^"]*)"/.exec(message)?.[1];
    if (path === undefined) return [{ kind: 'done', input, responses: [], rejections: [] }];
    if (refused.has(path)) return [{ kind: 'failed', input, message: `cannot open ${path}` }];
    return [pageOut(input, path), { kind: 'done', input, responses: [], rejections: [] }];
  });
  const client = createKernelClient({
    instance: Promise.resolve(kernel),
    store: createMemoryCircuitStore([]),
    registered: () => new Promise(() => undefined),
    clientId: 'test',
  });
  const view = renderHook(() => usePortNavigation({ program: null, path: '/notes', credential: 'held', onViewerChanged: () => undefined }));
  act(() => view.result.current.onClient(client));
  return view;
}

describe('a page the kernel could not open', () => {
  it('is reported with the kernel reason', async () => {
    const { result } = navigationOver(new Set(['/notes']));
    await waitFor(() => expect(result.current.failure).toBe('cannot open /notes'));
    expect(result.current.shown).toBeNull();
  });

  it('edge: the page that opens next clears it', async () => {
    const { result } = navigationOver(new Set(['/notes']));
    await waitFor(() => expect(result.current.failure).toBe('cannot open /notes'));
    act(() => result.current.navigate('/other'));
    await waitFor(() => expect(result.current.shown?.page.path).toBe('/other'));
    expect(result.current.failure).toBeUndefined();
  });

  it('control: a page that opens, and an input that opens none, report nothing', async () => {
    const { result } = navigationOver(new Set());
    await waitFor(() => expect(result.current.shown?.page.path).toBe('/notes'));
    expect(result.current.failure).toBeUndefined();
  });
});

function emitting(notice: Extract<ClientOut, { kind: 'failed' }>['notice']) {
  const posted: string[] = [];
  const { kernel } = recordingKernel((message, input) => {
    posted.push(message);
    if (message.includes('"kind":"emit"') && !message.includes('"LATER"')) return [{ kind: 'failed', input, message: 'offline', ...(notice !== undefined ? { notice } : {}) }];
    const done = { kind: 'done' as const, input, responses: [], rejections: [] };
    return message.includes('"LATER"') ? [{ kind: 'noticeCleared', input }, done] : [done];
  });
  const client = createKernelClient({
    instance: Promise.resolve(kernel),
    store: createMemoryCircuitStore([]),
    registered: () => new Promise(() => undefined),
    clientId: 'test',
  });
  const view = renderHook(() => usePortNavigation({ program: null, path: '/notes', credential: 'held', onViewerChanged: () => undefined }));
  act(() => view.result.current.onClient(client));
  return { view, client, posted };
}

describe('a post with no usable answer', () => {
  it('states the kernel notice, and Try again posts reopen', async () => {
    const { view, client, posted } = emitting({ messageKey: 'error.noAnswer' });
    await act(async () => { await client.emit({ event: 'X' }, () => undefined).catch(() => undefined); });
    await waitFor(() => expect(view.result.current.notice).toEqual({ messageKey: 'error.noAnswer' }));
    act(() => view.result.current.retry());
    expect(view.result.current.notice).toBeUndefined();
    await waitFor(() => expect(posted.some((message) => message.includes('"kind":"reopen"'))).toBe(true));
  });

  it('takes the notice away when the kernel clears it', async () => {
    const { view, client } = emitting({ messageKey: 'error.noAnswer' });
    await act(async () => { await client.emit({ event: 'X' }, () => undefined).catch(() => undefined); });
    await waitFor(() => expect(view.result.current.notice).toBeDefined());
    await act(async () => { await client.emit({ event: 'LATER' }, () => undefined).catch(() => undefined); });
    await waitFor(() => expect(view.result.current.notice).toBeUndefined());
  });

  it('control: a failure the kernel gave no notice for shows none', async () => {
    const { view, client, posted } = emitting(undefined);
    await act(async () => { await client.emit({ event: 'X' }, () => undefined).catch(() => undefined); });
    expect(posted.some((message) => message.includes('"kind":"emit"'))).toBe(true);
    expect(view.result.current.notice).toBeUndefined();
  });
});
