// Runtime Spec Clause 8.3: the kernel names the traits that left the page and the leg that releases each, and the client posts them so the server pauses their mount-scoped ticks.
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { OrbitalSchema } from '@almadar/core';
import type { EventTransport, EventTransportRegisterResult } from '../../src';
import type { EventRequest, EventResponse } from '@almadar/core';
import { UNMOUNT_EVENT } from '@almadar/core';
import { circuitReady } from '../../src/test-support/circuit';
import { useCircuitKernel } from '../../src/hooks/circuit/useCircuitKernel';
import { ENGINES, TEST_TYPE_CONTRACT_VERSION, TEST_STAMP } from '../../src/test-support/kernel-engine';
import type { KernelEngineValue } from '../../src/providers/KernelEngineContext';
import { registeredInProcess, replyOf, type LegReply } from '@almadar/shell-runtime/client/EventTransport';

function trait(name: string): OrbitalSchema['orbitals'][number]['traits'][number] {
  return {
    name,
    stateMachine: {
      states: [{ name: 'idle', isInitial: true }],
      events: [],
      transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [] }],
    },
  };
}

const orbitals: OrbitalSchema['orbitals'] = [
  { name: 'Feed', pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Ticker' }, { ref: 'Clock' }, { ref: 'Notes' }] }], entity: { name: 'Post', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] }, traits: [trait('Ticker'), trait('Clock')] },
  { name: 'Side', pages: [], entity: { name: 'Note', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] }, traits: [trait('Notes')] },
];

class RecordingTransport implements EventTransport {
  post(orbital: string, request: EventRequest): Promise<LegReply> { return replyOf(this.send(orbital, request)); }
  readonly sent: Array<{ orbital: string; request: EventRequest }> = [];
  constructor(private readonly fail = false) {}
  register(): Promise<EventTransportRegisterResult> {
    return Promise.resolve({ success: true, answer: registeredInProcess(false) });
  }
  unregister(): Promise<void> {
    return Promise.resolve();
  }
  send(orbital: string, request: EventRequest): Promise<EventResponse> {
    this.sent.push({ orbital, request });
    if (this.fail) return Promise.reject(new Error('offline'));
    return Promise.resolve({ success: true, transitioned: false, states: {}, emittedEvents: [] });
  }
  unmountRequests(): string[] {
    return this.sent.filter((s) => s.request.event === UNMOUNT_EVENT).map((s) => s.orbital).sort();
  }
  unmounts(): string[] {
    return this.sent.filter((s) => s.request.event === UNMOUNT_EVENT).flatMap((s) => (s.request.unmount ?? []).map((t) => `${s.orbital}.${t}`)).sort();
  }
}

async function mount(engine: KernelEngineValue, transport: RecordingTransport, awaitTopology = false) {
  const hook = renderHook(
    ({ pending }: { pending: boolean }) =>
      useCircuitKernel({ stamp: TEST_STAMP, orbitals, transport, awaitTopology: pending, engine }),
    { initialProps: { pending: awaitTopology } },
  );
  await circuitReady(hook.result);
  return hook;
}

type Hook = Awaited<ReturnType<typeof mount>>;
const enter = (hook: Hook, list: string[]) => act(async () => { await hook.result.current.engine!.enter(undefined, 'page', list); });
/** [`enter`] while the host does not answer: the page is entered or not, no matter which. */
const enterUnheard = (hook: Hook, list: string[]) => act(async () => { await hook.result.current.engine!.enter(undefined, 'page', list).catch(() => undefined); });
const flush = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

describe.each(ENGINES)('the kernel client posts $UNMOUNT for traits leaving the page [%s engine]', (_name, engine) => {
  it('with no register reply handed in, the host is asked for one', async () => {
    const transport = new RecordingTransport();
    const register = vi.spyOn(transport, 'register');
    await mount(engine, transport);
    await flush();
    expect(register).toHaveBeenCalled();
  });

  it('control: while the reply is awaited from the caller, the host is not asked', async () => {
    const transport = new RecordingTransport();
    const register = vi.spyOn(transport, 'register');
    await mount(engine, transport, true);
    await flush();
    expect(register).not.toHaveBeenCalled();
  });

  it('a register that got no reply is sent again when the kernel next needs it', async () => {
    const transport = new RecordingTransport();
    const register = vi.spyOn(transport, 'register').mockResolvedValueOnce({ success: false, answer: { kind: 'unreachable', message: 'offline' } });
    const hook = await mount(engine, transport);
    await enterUnheard(hook, ['Ticker', 'Notes']);
    await enterUnheard(hook, ['Notes']);
    await flush();
    await enterUnheard(hook, ['Ticker']);
    await flush();
    expect(register).toHaveBeenCalledTimes(2);
  });

  it('entering posts no unmount', async () => {
    const transport = new RecordingTransport();
    const hook = await mount(engine, transport);
    await enter(hook, ['Ticker', 'Notes']);
    await flush();
    expect(transport.unmounts()).toEqual([]);
  });

  it('a dropped trait is unmounted once, on its own orbital, with the tab id', async () => {
    const transport = new RecordingTransport();
    const hook = await mount(engine, transport);
    await enter(hook, ['Ticker', 'Clock', 'Notes']);
    hook.rerender({ pending: false });
    await enter(hook, ['Clock']);
    await flush();
    expect(transport.unmounts()).toEqual(['Feed.Ticker', 'Side.Notes']);
    const clientIds = new Set(transport.sent.map((s) => s.request.clientId));
    expect(clientIds.size).toBe(1);
    expect([...clientIds][0]).toMatch(/.+/);
    await enter(hook, ['Clock']);
    await flush();
    expect(transport.unmounts()).toEqual(['Feed.Ticker', 'Side.Notes']);
  });

  it('a new bindings array with the same traits unmounts nothing', async () => {
    const transport = new RecordingTransport();
    const hook = await mount(engine, transport);
    await enter(hook, ['Ticker', 'Notes']);
    hook.rerender({ pending: false });
    await enter(hook, ['Notes', 'Ticker']);
    await flush();
    expect(transport.unmounts()).toEqual([]);
  });

  it('a trait that leaves and comes back is unmounted only for the time it was gone', async () => {
    const transport = new RecordingTransport();
    const hook = await mount(engine, transport);
    await enter(hook, ['Ticker', 'Notes']);
    hook.rerender({ pending: false });
    await enter(hook, ['Notes']);
    hook.rerender({ pending: false });
    await enter(hook, ['Ticker', 'Notes']);
    await act(async () => { await hook.result.current.engine!.leave(); });
    await flush();
    expect(transport.unmounts()).toEqual(['Feed.Ticker', 'Feed.Ticker', 'Side.Notes']);
  });

  it('closing the page unmounts every trait still on it', async () => {
    const transport = new RecordingTransport();
    const hook = await mount(engine, transport);
    await enter(hook, ['Ticker', 'Clock', 'Notes']);
    await act(async () => { await hook.result.current.engine!.leave(); });
    await flush();
    expect(transport.unmounts()).toEqual(['Feed.Clock', 'Feed.Ticker', 'Side.Notes']);
    expect(transport.unmountRequests(), 'one release per orbital').toEqual(['Feed', 'Side']);
  });

  it('nothing is posted while the topology is pending, and the held releases go out once it is known', async () => {
    const transport = new RecordingTransport();
    const hook = await mount(engine, transport, true);
    await enter(hook, ['Ticker', 'Notes']);
    hook.rerender({ pending: true });
    await enter(hook, ['Notes']);
    await flush();
    expect(transport.unmounts()).toEqual([]);
    hook.rerender({ pending: false });
    await flush();
    expect(transport.unmounts()).toEqual(['Feed.Ticker']);
    await act(async () => { await hook.result.current.engine!.leave(); });
    await flush();
    expect(transport.unmounts()).toEqual(['Feed.Ticker', 'Side.Notes']);
  });

  it('a failed unmount post does not break closing the page', async () => {
    const transport = new RecordingTransport(true);
    const hook = await mount(engine, transport);
    await enter(hook, ['Ticker']);
    await act(async () => { await expect(hook.result.current.engine!.leave()).resolves.toBeUndefined(); });
    await flush();
    expect(transport.unmounts()).toEqual(['Feed.Ticker']);
  });
});
