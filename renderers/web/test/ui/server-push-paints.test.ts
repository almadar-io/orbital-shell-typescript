// @vitest-environment jsdom
// A server-pushed event (a live message of this tab's own running call, or a
// peer's persist) reaches its listener AND repaints the listener's slots —
// the same settle a bus-entered dispatch gets.
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { machineReady } from '../../src/test-support/circuit';
import { useTraitStateMachine } from '../../src/hooks/useTraitStateMachine';
import { useEventBus } from '../../src/core';
import type { UISlotManager } from '../../src/hooks/useUISlots';
import { registeredInProcess, replyOf, type EventTransport, type EventTransportRegisterResult, type FeedSink, type LegReply, type PushTarget } from '../../src';
import type { EventRequest, EventResponse } from '@almadar/core';
import type { ClientEffectTuple, EmittedEvent, OrbitalId, OrbitalSchema, Trait } from '@almadar/core';
import { TEST_STAMP } from '../../src/test-support/kernel-engine';

const chat: Trait = {
  name: 'Chat',
  linkedEntity: 'Turn',
  dispatch: 'client',
  listens: [{ event: 'STEP', source: { kind: 'trait', trait: 'Loop' }, triggers: 'STEP' }],
  stateMachine: {
    states: [{ name: 'idle', isInitial: true }],
    events: [{ key: 'STEP', name: 'Step' }],
    transitions: [
      { from: 'idle', to: 'idle', event: 'STEP', effects: [['render-ui', 'main', { type: 'typography', content: '@payload.text' }]] },
    ],
  },
};

const orbitals: OrbitalSchema['orbitals'] = [{
  name: 'ChatOrbital',
  id: 'orb_chat' as OrbitalId,
  pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Chat' }] }],
  entity: { name: 'Turn', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
  traits: [chat],
}];

/** A host whose live stream the test writes: `push` sends a peer's or the running call's emit, `dispatch` a dispatch the host ran. */
class PushingServer implements EventTransport {
  push: ((emitted: EmittedEvent, target: PushTarget) => void) | undefined;
  dispatch: ((orbitalName: string, request: EventRequest, response: EventResponse) => void) | undefined;
  feedParams: Record<string, string> | undefined;
  register(): Promise<EventTransportRegisterResult> { return Promise.resolve({ success: true, answer: registeredInProcess(false) }); }
  unregister(): Promise<void> { return Promise.resolve(); }
  send(_orbital: string, _request: EventRequest): Promise<EventResponse> {
    return Promise.resolve({ success: true, transitioned: false, states: {}, emittedEvents: [] });
  }
  post(orbital: string, request: EventRequest): Promise<LegReply> { return replyOf(this.send(orbital, request)); }
  openFeed(_since: string | undefined, params: Record<string, string>, sink: FeedSink): () => void {
    this.feedParams = params;
    this.push = (emitted, target) => sink.frame(undefined, JSON.stringify({ type: 'bus', event: emitted.event, payload: emitted.payload, source: emitted.source, target }));
    this.dispatch = (orbitalName, request, response) => sink.frame(undefined, JSON.stringify({ type: 'dispatch', orbitalName, request, response }));
    sink.opened();
    return () => {
      this.push = undefined;
      this.dispatch = undefined;
    };
  }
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

const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function pushed(event: string, target: PushTarget) {
  const slots = stubSlots();
  const server = new PushingServer();
  const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals, transport: server, routePath: '/' }));
  await machineReady(result);
  slots.render.mockClear();
  server.push?.({ event, payload: { text: 'reading Task' }, source: { orbital: 'ChatOrbital', trait: 'Loop' } }, target);
  await settle();
  await settle();
  return slots.render.mock.calls.map(([arg]) => (arg as { props?: { content?: string } }).props?.content);
}

describe('server push ingress', () => {
  it('a live message of this tab\'s own call repaints its listener', async () => {
    expect(await pushed('STEP', 'origin')).toEqual(['reading Task']);
  });

  it('a peer push repaints its listener too', async () => {
    expect(await pushed('STEP', 'peers')).toEqual(['reading Task']);
  });

  it('control: a push no trait listens to paints nothing', async () => {
    expect(await pushed('UNHEARD', 'origin')).toEqual([]);
  });
});

// A call-service `emit.onMessage` event is the CALLING trait's own event (declared in its
// `emits`, handled by its own arm, like `success`): the live push names that trait as its
// source and must reach it, not only traits that listen to it.
const creator: Trait = {
  name: 'Creator',
  linkedEntity: 'Turn',
  dispatch: 'client',
  emits: [{ event: 'GOAL_PROGRESS', scope: 'internal' }],
  stateMachine: {
    states: [{ name: 'creating', isInitial: true }],
    events: [{ key: 'GOAL_PROGRESS', name: 'Progress' }],
    transitions: [
      { from: 'creating', to: 'creating', event: 'GOAL_PROGRESS', effects: [['render-ui', 'main', { type: 'typography', content: '@payload.text' }]] },
    ],
  },
};

const creatorOrbitals: OrbitalSchema['orbitals'] = [{
  name: 'StartOrbital',
  id: 'orb_start' as OrbitalId,
  pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Creator' }] }],
  entity: { name: 'Turn', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
  traits: [creator],
}];

async function pushedToCaller(target: PushTarget, sourceTrait: string) {
  const slots = stubSlots();
  const server = new PushingServer();
  const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals: creatorOrbitals, transport: server, routePath: '/' }));
  await machineReady(result);
  slots.render.mockClear();
  server.push?.({ event: 'GOAL_PROGRESS', payload: { text: 'Rust' }, source: { orbital: 'StartOrbital', trait: sourceTrait } }, target);
  await settle();
  await settle();
  return slots.render.mock.calls.map(([arg]) => (arg as { props?: { content?: string } }).props?.content);
}

describe('a running call\'s own live message', () => {
  it('reaches the calling trait\'s own arm', async () => {
    expect(await pushedToCaller('origin', 'Creator')).toEqual(['Rust']);
  });

  it('control: a peer push is never delivered back to its source trait', async () => {
    expect(await pushedToCaller('peers', 'Creator')).toEqual([]);
  });

  it('edge: a message whose calling trait is not on this page paints nothing', async () => {
    expect(await pushedToCaller('origin', 'Elsewhere')).toEqual([]);
  });
});

// A calling trait that listens to its own live message hears it through its own arm: the kernel delivers the route
// back to the emitter once, not once as the arm and again as the listener (twin of the exec_dist `deliver_origin_emit` tests).
const selfHearing: Trait = {
  ...creator,
  listens: [{ event: 'GOAL_PROGRESS', source: { kind: 'trait', trait: 'Creator' }, triggers: 'GOAL_PROGRESS' }],
};

async function pushedToSelfHearing(target: PushTarget) {
  const slots = stubSlots();
  const server = new PushingServer();
  const orbitals: OrbitalSchema['orbitals'] = [{ ...creatorOrbitals[0], traits: [selfHearing] }];
  const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals, transport: server, routePath: '/' }));
  await machineReady(result);
  slots.render.mockClear();
  server.push?.({ event: 'GOAL_PROGRESS', payload: { text: 'Rust' }, source: { orbital: 'StartOrbital', trait: 'Creator' } }, target);
  await settle();
  await settle();
  return slots.render.mock.calls.map(([arg]) => (arg as { props?: { content?: string } }).props?.content);
}

describe('a running call\'s own live message to a self-listening caller', () => {
  it('runs the calling trait once', async () => {
    expect(await pushedToSelfHearing('origin')).toEqual(['Rust']);
  });

  it('control: a peer push reaches the self-listening route once', async () => {
    expect(await pushedToSelfHearing('peers')).toEqual(['Rust']);
  });
});

// A trait that calls a service reaches the server, so it is never client-only and the host's result is its own.
const builder: Trait = {
  name: 'Builder',
  linkedEntity: 'Turn',
  stateMachine: {
    states: [{ name: 'building', isInitial: true }, { name: 'built' }],
    events: [{ key: 'BUILD', name: 'Build' }, { key: 'BUILD_DONE', name: 'Done' }],
    transitions: [
      { from: 'building', to: 'building', event: 'BUILD', effects: [['call-service', 'knowledge', 'expand', { graphId: 'g' }, { emit: { success: 'BUILD_DONE' } }]] },
      { from: 'building', to: 'built', event: 'BUILD_DONE', effects: [['render-ui', 'main', { type: 'typography', content: 'Built' }]] },
    ],
  },
};

const builderOrbitals: OrbitalSchema['orbitals'] = [{
  name: 'BuildOrbital',
  id: 'orb_build' as OrbitalId,
  pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Builder' }] }],
  entity: { name: 'Turn', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
  traits: [builder],
}];

class DispatchingServer extends PushingServer {}

describe('a host-run dispatch (a follow-on call\'s outcome)', () => {
  it('lands in the view: the trait repaints with the host\'s result, on the tab\'s own channel', async () => {
    const slots = stubSlots();
    const server = new DispatchingServer();
      const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals: builderOrbitals, transport: server, routePath: '/' }));
    await machineReady(result);
    slots.render.mockClear();
    expect(typeof server.feedParams?.clientId).toBe('string');
    const effect: ClientEffectTuple = ['render-ui', 'main', { type: 'typography', content: 'Built' }];
    server.dispatch?.('BuildOrbital', { event: 'BUILD_DONE', targetTrait: 'Builder' }, {
      success: true, transitioned: true, states: { Builder: 'built' }, emittedEvents: [],
      clientEffectsByTrait: [{ traitName: 'Builder', effect, event: 'BUILD_DONE', fromState: 'building' }],
    });
    for (let i = 0; i < 10; i += 1) await settle();
    expect(slots.render.mock.calls.map(([arg]) => (arg as { props?: { content?: string } }).props?.content)).toContain('Built');
  });
});


// A host-run dispatch of a trait this view does not run (a server worker's step) can emit what a trait on this page
// listens for: the emit reaches the listener and repaints it, as a peer push does.
const worker: Trait = {
  name: 'Worker',
  linkedEntity: 'Turn',
  emits: [{ event: 'STEP', scope: 'external' }],
  stateMachine: {
    states: [{ name: 'idle', isInitial: true }],
    events: [{ key: 'TICKED', name: 'Ticked' }],
    transitions: [{ from: 'idle', to: 'idle', event: 'TICKED', effects: [['emit', 'STEP', { text: 'reading Task' }]] }],
  },
};

const listener: Trait = {
  ...chat,
  listens: [{ event: 'STEP', source: { kind: 'orbital', orbital: 'WorkerOrbital', trait: 'Worker' }, triggers: 'STEP' }],
};

const workerOrbitals: OrbitalSchema['orbitals'] = [
  { ...orbitals[0], traits: [listener] },
  {
    name: 'WorkerOrbital',
    id: 'orb_worker' as OrbitalId,
    pages: [{ name: 'Boot', path: '/worker', traits: [{ ref: 'Worker' }] }],
    entity: { name: 'Turn', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [worker],
  },
];

async function hostRan(request: EventRequest, emitted: EmittedEvent[]) {
  const slots = stubSlots();
  const server = new DispatchingServer();
  const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals: workerOrbitals, transport: server, routePath: '/' }));
  await machineReady(result);
  slots.render.mockClear();
  server.dispatch?.('WorkerOrbital', request, { success: true, transitioned: true, states: { Worker: 'idle' }, emittedEvents: emitted });
  for (let i = 0; i < 10; i += 1) await settle();
  return slots.render.mock.calls.map(([arg]) => (arg as { props?: { content?: string } }).props?.content);
}

describe('a host-run dispatch of a trait this view does not run', () => {
  it('repaints the page trait that listens to its emit', async () => {
    const emitted: EmittedEvent = { event: 'STEP', payload: { text: 'reading Task' }, source: { orbital: 'WorkerOrbital', trait: 'Worker' } };
    expect(await hostRan({ event: 'TICKED', targetTrait: 'Worker' }, [emitted])).toEqual(['reading Task']);
  });

  it('control: an emit no page trait listens to paints nothing', async () => {
    const emitted: EmittedEvent = { event: 'UNHEARD', payload: {}, source: { orbital: 'WorkerOrbital', trait: 'Worker' } };
    expect(await hostRan({ event: 'TICKED', targetTrait: 'Worker' }, [emitted])).toEqual([]);
  });
});

// The host stamps an emit it already delivered to its listeners (`dispatched`). A listener the host runs, on a page
// this view does not show, already ran there with its whole cascade: the browser never runs it again, so the server
// work its cascade reaches is not posted a second time.
const relay: Trait = {
  name: 'Relay',
  linkedEntity: 'Turn',
  emits: [{ event: 'RELAYED' }],
  listens: [{ event: 'STEP', source: { kind: 'orbital', orbital: 'WorkerOrbital', trait: 'Worker' }, triggers: 'STEP' }],
  stateMachine: {
    states: [{ name: 'idle', isInitial: true }],
    events: [{ key: 'STEP', name: 'Step' }],
    transitions: [{ from: 'idle', to: 'idle', event: 'STEP', effects: [['emit', 'RELAYED', {}]] }],
  },
};

const sink: Trait = {
  name: 'Sink',
  linkedEntity: 'Turn',
  listens: [{ event: 'RELAYED', source: { kind: 'trait', trait: 'Relay' }, triggers: 'RELAYED' }],
  stateMachine: {
    states: [{ name: 'idle', isInitial: true }],
    events: [{ key: 'RELAYED', name: 'Relayed' }, { key: 'SUNK', name: 'Sunk' }],
    transitions: [
      { from: 'idle', to: 'idle', event: 'RELAYED', effects: [['call-service', 'knowledge', 'expand', { graphId: 'g' }, { emit: { success: 'SUNK' } }]] },
      { from: 'idle', to: 'idle', event: 'SUNK', effects: [] },
    ],
  },
};

const clientChat: Trait = { ...listener, dispatch: 'client' };

const relayOrbitals = (page: Trait): OrbitalSchema['orbitals'] => [
  { ...orbitals[0], traits: [page] },
  workerOrbitals[1],
  {
    name: 'RelayOrbital',
    id: 'orb_relay' as OrbitalId,
    pages: [{ name: 'RelayPage', path: '/relay', traits: [{ ref: 'Relay' }, { ref: 'Sink' }] }],
    entity: { name: 'Turn', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [relay, sink],
  },
];

class RecordingServer extends DispatchingServer {
  sent: EventRequest[] = [];
  send(orbital: string, request: EventRequest): Promise<EventResponse> {
    this.sent.push(request);
    return super.send(orbital, request);
  }
}

async function hostRanStamped(page: Trait, dispatched: boolean, hostRan?: EventResponse['transitions']) {
  const slots = stubSlots();
  const server = new RecordingServer();
  const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals: relayOrbitals(page), transport: server, routePath: '/' }));
  await machineReady(result);
  slots.render.mockClear();
  server.sent = [];
  const emitted: EmittedEvent = { event: 'STEP', payload: { text: 'reading Task' }, source: { orbital: 'WorkerOrbital', trait: 'Worker', ...(dispatched ? { dispatched: true } : {}) } };
  server.dispatch?.('WorkerOrbital', { event: 'TICKED', targetTrait: 'Worker' }, { success: true, transitioned: true, states: { Worker: 'idle' }, emittedEvents: [emitted], ...(hostRan !== undefined ? { transitions: hostRan } : {}) });
  for (let i = 0; i < 10; i += 1) await settle();
  return {
    posted: server.sent.map((request) => `${request.targetTrait}.${request.event}`),
    painted: slots.render.mock.calls.map(([arg]) => (arg as { props?: { content?: string } }).props?.content),
  };
}

describe('a host-run dispatch whose emit the host already delivered', () => {
  it('posts no second delivery for a listener the host ran', async () => {
    expect((await hostRanStamped(listener, true)).posted).toEqual([]);
  });

  it('control: a client-only page trait still hears it and repaints', async () => {
    expect(await hostRanStamped(clientChat, true)).toEqual({ posted: [], painted: ['reading Task'] });
  });
});

// A pushed dispatch whose frame delta starts past the version this tab holds (the host sent a later dispatch first,
// G-ORBITAL-SHELL-RUST-052) applies nothing; the tab asks the host for the frames since its own version.
async function pushedFrames(from: number) {
  const slots = stubSlots();
  const server = new RecordingServer();
  const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals: builderOrbitals, transport: server, routePath: '/' }));
  await machineReady(result);
  server.sent = [];
  server.dispatch?.('BuildOrbital', { event: 'BUILD_DONE', targetTrait: 'Builder' }, {
    success: true, transitioned: true, states: { Builder: 'built' }, emittedEvents: [],
    frames: { session: 'tab-session', from, to: from + 1, ops: [] },
  });
  for (let i = 0; i < 10; i += 1) await settle();
  return server.sent.map((request) => ({ event: request.event, clientId: request.clientId, framesSince: request.framesSince }));
}

describe('a pushed dispatch whose frames start past the version the tab holds', () => {
  it('asks the host for the frames since the tab\'s version', async () => {
    expect(await pushedFrames(3)).toEqual([{ event: '$FRAMES', clientId: 'tab-session', framesSince: 0 }]);
  });

  it('control: a delta that starts at the tab\'s version asks for nothing', async () => {
    expect(await pushedFrames(0)).toEqual([]);
  });
});

// A server trait's state lives on the host: a pushed frame paints it, and the tab holds no run of it. A `[client]`
// trait is the viewer's: it steps here and posts nothing.
async function serverPaint(trait: Trait, page: OrbitalSchema['orbitals']) {
  const slots = stubSlots();
  const server = new RecordingServer();
  const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals: page, transport: server, routePath: '/' }));
  await machineReady(result);
  slots.render.mockClear();
  server.sent = [];
  const effect: ClientEffectTuple = ['render-ui', 'main', { type: 'typography', content: 'Built' }];
  server.dispatch?.('BuildOrbital', { event: 'BUILD_DONE', targetTrait: trait.name }, {
    success: true, transitioned: true, states: { [trait.name]: 'built' }, emittedEvents: [],
    clientEffectsByTrait: [{ traitName: trait.name, effect, event: 'BUILD_DONE', fromState: 'building' }],
  });
  for (let i = 0; i < 10; i += 1) await settle();
  return {
    painted: slots.render.mock.calls.map(([arg]) => (arg as { props?: { content?: string } }).props?.content),
    posted: server.sent.map((request) => `${request.targetTrait}.${request.event}`),
  };
}

describe('a server trait painted by a pushed frame', () => {
  it('paints the host\'s frame and runs nothing here: no step is posted back', async () => {
    expect(await serverPaint(builder, builderOrbitals)).toEqual({ painted: ['Built'], posted: [] });
  });

  it('control: a [client] trait on the same page is stepped here by its own event, posting nothing to the host', async () => {
    const slots = stubSlots();
    const server = new RecordingServer();
    const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals: [{ ...orbitals[0], traits: [{ ...chat, dispatch: 'client' }] }], transport: server, routePath: '/' }));
    await machineReady(result);
    slots.render.mockClear();
    server.sent = [];
    server.push?.({ event: 'STEP', payload: { text: 'reading Task' }, source: { orbital: 'ChatOrbital', trait: 'Loop' } }, 'origin');
    await settle();
    await settle();
    expect(slots.render.mock.calls.map(([arg]) => (arg as { props?: { content?: string } }).props?.content)).toEqual(['reading Task']);
    expect(server.sent).toEqual([]);
  });
});

// G-CROSS-905: the answer to a leg that wrote the shown row replaces a sibling trait's render; the view paints it, past the
// skeleton the same answer carries.
const taskEntity = { name: 'Task', persistence: 'persistent' as const, collection: 'tasks', fields: [{ name: 'id', type: 'string' as const }, { name: 'title', type: 'string' as const }] };

const handoff: Trait = {
  name: 'Handoff',
  linkedEntity: 'Task',
  stateMachine: {
    states: [{ name: 'idle', isInitial: true }],
    events: [{ key: 'SAVE', name: 'Save' }],
    transitions: [{ from: 'idle', to: 'idle', event: 'SAVE', effects: [['persist', 'update', 'Task', { id: 't1', title: 'After' }]] }],
  },
};

const detail: Trait = {
  name: 'Detail',
  linkedEntity: 'Task',
  stateMachine: {
    states: [{ name: 'shown', isInitial: true }],
    events: [{ key: 'RELOAD', name: 'Reload' }],
    transitions: [{ from: 'shown', to: 'shown', event: 'RELOAD', effects: [['fetch', 'Task'], ['render-ui', 'main', { type: 'typography', content: 'Before' }]] }],
  },
};

const taskOrbitals: OrbitalSchema['orbitals'] = [{
  name: 'TaskOrbital',
  id: 'orb_task' as OrbitalId,
  pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Detail' }, { ref: 'Handoff' }] }],
  entity: taskEntity,
  traits: [detail, handoff],
}];

class SavingServer extends RecordingServer {
  send(orbital: string, request: EventRequest): Promise<EventResponse> {
    this.sent.push(request);
    const repaint = (effect: ClientEffectTuple) => ({ traitName: 'Detail', effect, event: 'RELOAD', fromState: 'shown' });
    return Promise.resolve({
      success: true, transitioned: true, states: { Handoff: 'idle', Detail: 'shown' }, emittedEvents: [],
      clientEffectsByTrait: request.event === 'SAVE'
        ? [repaint(['render-ui', 'main', { type: 'skeleton' }]), repaint(['render-ui', 'main', { type: 'typography', content: 'After' }])]
        : [],
    });
  }
}

describe('a sibling trait re-rendered by the answer of a persist update', () => {
  it('paints the new content after the skeleton', async () => {
    const slots = stubSlots();
    const server = new SavingServer();
    const { result: bus } = renderHook(() => useEventBus());
    const { result } = renderHook(() => useTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals: taskOrbitals, transport: server, routePath: '/' }));
    await machineReady(result);
    slots.render.mockClear();
    server.sent = [];
    act(() => { bus.current.emit('UI:TaskOrbital.Handoff.SAVE', {}); });
    for (let i = 0; i < 10; i += 1) await settle();
    expect(server.sent.map((request) => request.event)).toEqual(['SAVE']);
    const painted = slots.render.mock.calls
      .map(([arg]) => arg as { sourceTrait?: string; pattern?: string; props?: { content?: string } })
      .filter((config) => config.sourceTrait === 'Detail')
      .map((config) => config.props?.content ?? config.pattern);
    expect(painted).toEqual(['skeleton', 'After']);
  });
});
