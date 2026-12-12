// The page kernel wrapper must forward per-dispatch hooks: `onLocal` is how a
// transition's own render-ui (its loading skeleton) paints before the server
// round trip. Dropping it leaves the slot empty for the whole leg.
import { beforeAll, describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { OrbitalSchema } from '@almadar/core';
import type { EventTransport, EventTransportRegisterResult } from '../../src';
import type { EventRequest, EventResponse } from '@almadar/core';
import { useCircuitKernel } from '../../src/hooks/circuit/useCircuitKernel';
import { ENGINES, warmKernel, TEST_TYPE_CONTRACT_VERSION, TEST_STAMP } from '../../src/test-support/kernel-engine';
import { circuitReady } from '../../src/test-support/circuit';
import { registeredInProcess, replyOf, type LegReply } from '@almadar/shell-runtime/client/EventTransport';

const orbitals: OrbitalSchema['orbitals'] = [{
  name: 'Main', pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Notes' }] }],
  entity: { name: 'Note', persistence: 'persistent', collection: 'notes', fields: [{ name: 'id', type: 'string' }] },
  traits: [{
    name: 'Notes', linkedEntity: 'Note', dispatch: 'client',
    stateMachine: {
      states: [{ name: 'idle', isInitial: true }], events: [],
      transitions: [
        { from: 'idle', to: 'idle', event: 'INIT', effects: [['fetch', 'Note', { emit: { success: 'LOADED' } }], ['render-ui', 'main', { type: 'skeleton', variant: 'table' }]] },
      ],
    },
  }],
}];

class GatedServer implements EventTransport {
  post(orbital: string, request: EventRequest): Promise<LegReply> { return replyOf(this.send(orbital, request)); }
  readonly sent: EventRequest[] = [];
  release: () => void = () => undefined;
  private readonly gate = new Promise<void>((r) => { this.release = r; });
  register(): Promise<EventTransportRegisterResult> { return Promise.resolve({ success: true, answer: registeredInProcess(true) }); }
  unregister(): Promise<void> { return Promise.resolve(); }
  async send(_orbital: string, request: EventRequest): Promise<EventResponse> {
    this.sent.push(request);
    await this.gate;
    return { success: true, transitioned: true, states: { Notes: 'idle' }, emittedEvents: [], effectResults: [] };
  }
}

describe.each(ENGINES)('useCircuitKernel [%s engine] forwards dispatch hooks', (_name, engine) => {
  beforeAll(warmKernel);
  it('onLocal sees the local render before the server leg settles', async () => {
    const server = new GatedServer();
    const { result } = renderHook(() => useCircuitKernel({ stamp: TEST_STAMP, orbitals, transport: server, registered: registeredInProcess(true), engine }));
    await circuitReady(result);
    const painted: string[] = [];
    const done = result.current.kernel.dispatch({ event: 'INIT', targetTrait: 'Notes' }, {
      onLocal: (local) => { painted.push(...(local.clientEffectsByTrait ?? []).map((e) => String(e.effect[0]))); },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(painted).toEqual(['render-ui']);
    server.release();
    await done;
  });

  it('while the topology is pending the local arm paints and only the post waits', async () => {
    const server = new GatedServer();
    const { result, rerender } = renderHook(({ pending }) => useCircuitKernel({ stamp: TEST_STAMP, orbitals, transport: server, registered: registeredInProcess(true), awaitTopology: pending, engine }), { initialProps: { pending: true } });
    await circuitReady(result);
    let localSeen = false;
    const done = result.current.kernel.dispatch({ event: 'INIT', targetTrait: 'Notes' }, { onLocal: () => { localSeen = true; } });
    await new Promise((r) => setTimeout(r, 0));
    expect(localSeen).toBe(true);
    expect(server.sent).toHaveLength(0);
    rerender({ pending: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(server.sent).toHaveLength(1);
    expect(server.sent[0]?.framesProtocol).toBe(2);
    expect(server.sent[0]?.traits).toEqual([{ trait: 'Notes', event: 'INIT', from: 'idle' }]);
    server.release();
    await done;
  });

  it('the kernel survives the topology resolving: one dispatch is posted once, never dropped or duplicated', async () => {
    const server = new GatedServer();
    const { result, rerender } = renderHook(({ pending }) => useCircuitKernel({ stamp: TEST_STAMP, orbitals, transport: server, registered: registeredInProcess(true), awaitTopology: pending, engine }), { initialProps: { pending: true } });
    await circuitReady(result);
    const before = result.current.kernel;
    const done = before.dispatch({ event: 'INIT', targetTrait: 'Notes' });
    rerender({ pending: false });
    await new Promise((r) => setTimeout(r, 0));
    expect(result.current.kernel).toBe(before);
    server.release();
    await done;
    expect(server.sent).toHaveLength(1);
  });
});
