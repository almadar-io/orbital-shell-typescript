// @vitest-environment jsdom
// Runtime Spec Clause 4.1: a trait's mount lifecycle event fires exactly once per mount and again on remount.
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { mountsSettled, usePortedTraitStateMachine } from '../../src/test-support/ported-page';
import type { UISlotManager } from '../../src/hooks/useUISlots';
import type { EventResponse, OrbitalId, OrbitalSchema, Trait } from '@almadar/core';
import { registeredInProcess, replyOf, type EventTransport, type EventTransportRegisterResult, type FeedSink, type LegReply } from '../../src';
import { TEST_STAMP } from '../../src/test-support/kernel-engine';

const WITH_INIT = ['Header', 'Detail', 'Sidebar'];

function orbitals(serverTraits: string[] = []): OrbitalSchema['orbitals'] {
  const mk = (name: string): Trait => ({
    name,
    linkedEntity: 'Item', ...(serverTraits.includes(name) ? {} : { dispatch: 'client' as const }),
    stateMachine: {
      states: [{ name: 'idle', isInitial: true }],
      events: [],
      transitions: WITH_INIT.includes(name)
        ? [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'box' }]] }]
        : [{ from: 'idle', to: 'idle', event: 'PING', effects: [] }],
    },
  });
  return [{
    name: 'PageOrbital',
    id: 'orb_page' as OrbitalId,
    pages: [
      { name: 'DetailPage', path: '/detail', traits: [{ ref: 'Header' }, { ref: 'Detail' }, { ref: 'NoInit' }] },
      { name: 'PageA', path: '/a', traits: [{ ref: 'Header' }, { ref: 'Detail' }] },
      { name: 'PageB', path: '/b', traits: [{ ref: 'Header' }, { ref: 'Sidebar' }] },
    ],
    entity: { name: 'Item', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [mk('Header'), mk('Detail'), mk('Sidebar'), mk('NoInit')],
  }];
}

function stubSlots(): UISlotManager & { render: ReturnType<typeof vi.fn> } {
  return {
    slots: {},
    render: vi.fn(() => 'id'),
    clear: vi.fn(),
    clearBySource: vi.fn(),
    clearById: vi.fn(),
    clearAll: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    hasContent: vi.fn(() => false),
    getContent: vi.fn(() => null),
    getTraitContent: vi.fn(() => null),
    subscribeTrait: vi.fn(() => () => undefined),
    setDeclaredTraitOrder: vi.fn(), notePaint: vi.fn(), traitPaints: vi.fn(() => 0), subscribeTraitPaints: vi.fn(() => () => undefined),
    updateTraitContent: vi.fn(() => 'id'),
  };
}

const ROUTES: Record<string, string> = { DetailPage: '/detail', PageA: '/a', PageB: '/b' };

type Props = { mountKey?: string; initPayload?: Record<string, string> };

function mount(initial: Props) {
  const slots = stubSlots();
  const orbs = orbitals();
  const hook = renderHook(
    ({ mountKey, initPayload }: Props) =>
      usePortedTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals: orbs }, {
        ...(mountKey !== undefined ? { path: ROUTES[mountKey] } : {}),
        ...(initPayload !== undefined ? { params: initPayload } : {}),
      }),
    { initialProps: initial },
  );
  const inits = (trait: string) =>
    slots.render.mock.calls.filter(([arg]) => (arg as { sourceTrait?: string }).sourceTrait === trait).length;
  const key = (p: Props) => JSON.stringify([p.mountKey, Object.entries(p.initPayload ?? {}).sort(([a], [b]) => a.localeCompare(b))]);
  let current = initial;
  // A rerender that changes nothing opens nothing; one that changes the page or its params settles one more mount.
  const rerender = async (next: Props) => {
    const changed = key(next) !== key(current);
    current = next;
    const before = hook.result.current.mounts;
    hook.rerender(next);
    if (changed) await mountsSettled(hook.result, before + 1);
    else await act(async () => undefined);
  };
  return { inits, rerender, ready: () => mountsSettled(hook.result, 1) };
}

async function mounted(initial: Props) {
  const m = mount(initial);
  await m.ready();
  return m;
}

describe('useTraitStateMachine — once-per-mount lifecycle', () => {
  it('fires each trait\'s INIT exactly once on first mount', async () => {
    const m = await mounted({ mountKey: 'DetailPage' });
    expect(m.inits('Header')).toBe(1);
    expect(m.inits('Detail')).toBe(1);
  });

  it('does not re-fire when the bindings array identity churns with the same traits', async () => {
    const m = await mounted({ mountKey: 'DetailPage', initPayload: { id: 'a' } });
    await m.rerender({ mountKey: 'DetailPage', initPayload: { id: 'a' } });
    await m.rerender({ mountKey: 'DetailPage', initPayload: { id: 'a' } });
    expect(m.inits('Header')).toBe(1);
    expect(m.inits('Detail')).toBe(1);
  });

  it('treats an equal route-param object (any key order) as the same mount', async () => {
    const m = await mounted({ mountKey: 'DetailPage', initPayload: { id: 'a', tab: 'x' } });
    await m.rerender({ mountKey: 'DetailPage', initPayload: { tab: 'x', id: 'a' } });
    expect(m.inits('Detail')).toBe(1);
  });

  it('re-fires when the route params change on the same page (/items/a -> /items/b)', async () => {
    const m = await mounted({ mountKey: 'DetailPage', initPayload: { id: 'a' } });
    await m.rerender({ mountKey: 'DetailPage', initPayload: { id: 'b' } });
    expect(m.inits('Detail')).toBe(2);
  });

  it('re-fires every trait on a page change, including one bound on both pages', async () => {
    const m = await mounted({ mountKey: 'PageA' });
    await m.rerender({ mountKey: 'PageB' });
    expect(m.inits('Header')).toBe(2);
    expect(m.inits('Sidebar')).toBe(1);
    expect(m.inits('Detail')).toBe(1);
  });

  it('dispatches nothing for a trait with no lifecycle event', async () => {
    const m = await mounted({ mountKey: 'PageA' });
    expect(m.inits('NoInit')).toBe(0);
    expect(m.inits('Header')).toBe(1);
  });

  it('mounts only the opened route\'s traits, the kernel\'s list, not every bound trait', async () => {
    const m = await mounted({ mountKey: 'PageA' });
    expect(m.inits('Header')).toBe(1);
    expect(m.inits('Detail')).toBe(1);
    expect(m.inits('Sidebar')).toBe(0);
  });

  it('mounts the kernel\'s initial page when the host names no route', async () => {
    const m = await mounted({});
    expect(m.inits('Header')).toBe(1);
  });
});

// EXEC-DIST-9: the session lives while its live stream is open, so a page change must not drop the stream.
class LiveTransport implements EventTransport {
  open = 0;
  opened = 0;
  private sinks: FeedSink[] = [];
  register(): Promise<EventTransportRegisterResult> {
    return Promise.resolve({ success: true, answer: registeredInProcess(false) });
  }
  unregister(): Promise<void> {
    return Promise.resolve();
  }
  send(): Promise<EventResponse> {
    return Promise.resolve({ success: true, transitioned: false, states: {}, emittedEvents: [] });
  }
  post(): Promise<LegReply> {
    return replyOf(this.send());
  }
  openFeed(_since: string | undefined, _params: Record<string, string>, sink: FeedSink): () => void {
    this.sinks.push(sink);
    this.open += 1;
    this.opened += 1;
    sink.opened();
    return () => {
      this.open -= 1;
      this.sinks = this.sinks.filter((held) => held !== sink);
    };
  }
  /** The host ran `trait`'s INIT on its own and painted `main`. */
  hostDispatch(trait: string): void {
    const response: EventResponse = {
      success: true,
      transitioned: true,
      states: { [trait]: 'idle' },
      emittedEvents: [],
      clientEffectsByTrait: [{ traitName: trait, effect: ['render-ui', 'main', { type: 'box' }] }],
    };
    const frame = JSON.stringify({ type: 'dispatch', orbitalName: 'PageOrbital', request: { event: 'INIT', targetTrait: trait }, response });
    for (const sink of this.sinks) sink.frame(undefined, frame);
  }
}

function mountLive(transport: LiveTransport) {
  const slots = stubSlots();
  const orbs = orbitals(['Detail', 'Sidebar']);
  const hook = renderHook(
    ({ mountKey }: { mountKey: string }) =>
      usePortedTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals: orbs, transport }, { path: ROUTES[mountKey] }),
    { initialProps: { mountKey: 'PageA' } },
  );
  const inits = (trait: string) =>
    slots.render.mock.calls.filter(([arg]) => (arg as { sourceTrait?: string }).sourceTrait === trait).length;
  return { hook, inits };
}

describe('useTraitStateMachine — the live stream outlives a page change', () => {
  it('a page change keeps the one live stream it opened at mount, never closing it', async () => {
    const transport = new LiveTransport();
    const { hook } = mountLive(transport);
    await mountsSettled(hook.result, 1);
    await vi.waitFor(() => expect(transport.open).toBe(1));
    hook.rerender({ mountKey: 'PageB' });
    await mountsSettled(hook.result, 2);
    expect(transport.open).toBe(1);
    expect(transport.opened).toBe(1);
  });

  it('control: unmounting the view closes the stream', async () => {
    const transport = new LiveTransport();
    const { hook } = mountLive(transport);
    await mountsSettled(hook.result, 1);
    await vi.waitFor(() => expect(transport.open).toBe(1));
    hook.unmount();
    await vi.waitFor(() => expect(transport.open).toBe(0));
  });

  it('a host dispatch after a page change is judged against the page now shown', async () => {
    const transport = new LiveTransport();
    const { hook, inits } = mountLive(transport);
    await mountsSettled(hook.result, 1);
    hook.rerender({ mountKey: 'PageB' });
    await mountsSettled(hook.result, 2);
    expect(inits('Sidebar')).toBe(0);
    await act(async () => {
      transport.hostDispatch('Sidebar');
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(inits('Sidebar')).toBe(1);
  });

  it('control: a host dispatch for a trait that left with the old page paints nothing', async () => {
    const transport = new LiveTransport();
    const { hook, inits } = mountLive(transport);
    await mountsSettled(hook.result, 1);
    hook.rerender({ mountKey: 'PageB' });
    await mountsSettled(hook.result, 2);
    await act(async () => {
      transport.hostDispatch('Detail');
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(inits('Detail')).toBe(0);
  });
});
