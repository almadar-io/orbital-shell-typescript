import { describe, expect, it, vi } from 'vitest';
import type { BrowserTabPort, ExternalInputRequest, PersistenceAdapter, ServiceHostPorts } from '@almadar/core';
import type { EventRequest } from '@almadar/core/kernel-wire';
import { InFlightCalls } from '../src/effects/in-flight-calls.js';
import { answerRequest, type KernelHostPorts } from '../src/kernel/host.js';
import { decodeRequest } from '../src/kernel/decode.js';

const logged = vi.hoisted(() => vi.fn());
vi.mock('@almadar/logger', () => ({ createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: logged }) }));

const untouched = (): never => { throw new Error('the host store was not expected to be asked'); };
const persistence: PersistenceAdapter = { getById: untouched, list: untouched, create: untouched, update: untouched, delete: untouched };
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const done = { success: true, transitioned: true, states: {}, emittedEvents: [] };

function host(tabs?: BrowserTabPort) {
  const inputs: Array<Omit<ExternalInputRequest, 'user'>> = [];
  const requests: EventRequest[] = [];
  const ports: KernelHostPorts = {
    persistence, inFlightCalls: new InFlightCalls(),
    callService: async () => null,
    programEffect: () => undefined,
    parseEventRequest: () => ({ ok: { event: 'GO', clientId: 'named' } }),
    servicePorts: (caller): ServiceHostPorts => ({
      caller, inputs: () => [], readableEntities: () => [], read: async () => [], message: () => undefined,
      dispatchInput: async (_orbital, request) => { inputs.push(request); return done; },
      dispatchRequest: async (_orbital, request) => { requests.push(request); return { ok: true, response: done }; },
    }),
    deliverLive: () => undefined,
    deferCallOutcome: () => () => undefined,
    completionRequest: () => null,
    clockMoved: vi.fn(),
    ...(tabs !== undefined ? { tabs } : {}),
  };
  return { ports, inputs, requests };
}

const scope = { orbital: 'Main', originClientId: 'tab-1', flight: 7 };
const address = decodeRequest({ kind: 'substrate', op: 'program/dispatch', args: ['Main.Worker.GO', {}] });
const event = decodeRequest({ kind: 'substrate', op: 'program/dispatch', args: ['Main', {}, { orbital: 'Main' }] });

describe('a dispatch a trait asks for names the asking tab and dispatch', () => {
  it('B2: the address form carries both', async () => {
    const { ports, inputs } = host();
    await answerRequest(ports, address, scope);
    expect(inputs).toMatchObject([{ askedUnder: 7, clientId: 'tab-1' }]);
  });

  it('B2: the event request form carries the asking dispatch and keeps the client the program names', async () => {
    const { ports, requests } = host();
    await answerRequest(ports, event, scope);
    expect(requests).toEqual([{ event: 'GO', clientId: 'named', askedUnder: 7 }]);
  });

  it('control: an ask with no tab and no dispatch names neither', async () => {
    const { ports, inputs } = host();
    await answerRequest(ports, address, { orbital: 'Main' });
    expect(inputs).toHaveLength(1);
    expect(inputs[0]).not.toHaveProperty('askedUnder');
    expect(inputs[0]).not.toHaveProperty('clientId');
  });

  it('control: a keyed ask, answered after its dispatch, names the tab but no waiting dispatch', async () => {
    const { ports, inputs } = host();
    const keyed = decodeRequest({ kind: 'substrate', op: 'program/dispatch', args: ['Main.Worker.GO', {}], key: 'job', site: { orbital: 'Main', trait: 'Asker', followOn: true, emit: { success: 'OK' } } });
    await answerRequest(ports, keyed, scope);
    await flush();
    expect(inputs).toMatchObject([{ clientId: 'tab-1' }]);
    expect(inputs[0]).not.toHaveProperty('askedUnder');
  });

  it('B11: a watched element is dispatched as the tab that opened the watch', async () => {
    const port: BrowserTabPort = { perform: async (_ask, context) => { context.deliver({ n: 1 }); return null; } };
    const { ports, inputs } = host(port);
    const watch = decodeRequest({ kind: 'tab', ask: { kind: 'watch', watchId: 'w', match: '*://*/*', selector: 'a', fields: [], deliver: { orbital: 'Main', trait: 'Panel', event: 'SEEN' } } });
    await answerRequest(ports, watch, scope);
    expect(inputs).toMatchObject([{ targetTrait: 'Panel', event: 'SEEN', clientId: 'tab-1' }]);
  });

  it('a keyed call-service handler, started past its dispatch, names the tab but no waiting dispatch', async () => {
    const { ports, inputs } = host();
    ports.callService = async (_service, _method, _params, context) => {
      await context?.host?.dispatchInput('Main', { targetTrait: 'Worker', event: 'GO' });
      return null;
    };
    const call = decodeRequest({ kind: 'callService', service: 'svc', method: 'work', args: {}, key: 'job', site: { orbital: 'Main', trait: 'Asker', followOn: false, emit: { success: 'OK', failure: 'BAD' } } });
    await answerRequest(ports, call, scope);
    await flush();
    expect(inputs).toMatchObject([{ clientId: 'tab-1' }]);
    expect(inputs[0]).not.toHaveProperty('askedUnder');
  });

  it('control: an unkeyed call-service handler, awaited in place, names the waiting dispatch', async () => {
    const { ports, inputs } = host();
    ports.callService = async (_service, _method, _params, context) => {
      await context?.host?.dispatchInput('Main', { targetTrait: 'Worker', event: 'GO' });
      return null;
    };
    const call = decodeRequest({ kind: 'callService', service: 'svc', method: 'work', args: {}, site: { orbital: 'Main', trait: 'Asker', followOn: false, emit: { success: 'OK', failure: 'BAD' } } });
    await answerRequest(ports, call, scope);
    expect(inputs).toMatchObject([{ askedUnder: 7, clientId: 'tab-1' }]);
  });

  it('a watched element the program refuses is logged, not dropped in silence', async () => {
    logged.mockClear();
    const port: BrowserTabPort = { perform: async (_ask, context) => { context.deliver({ n: 1 }); return null; } };
    const { ports } = host(port);
    ports.servicePorts = (caller): ServiceHostPorts => ({
      caller, inputs: () => [], readableEntities: () => [], read: async () => [], message: () => undefined,
      dispatchInput: async () => ({ ...done, success: false, error: 'refused' }),
    });
    const watch = decodeRequest({ kind: 'tab', ask: { kind: 'watch', watchId: 'w', match: '*://*/*', selector: 'a', fields: [], deliver: { orbital: 'Main', trait: 'Panel', event: 'SEEN' } } });
    await answerRequest(ports, watch, scope);
    await flush();
    expect(logged).toHaveBeenCalledWith('tab:watch-refused', { orbital: 'Main', trait: 'Panel', event: 'SEEN', error: 'refused' });
  });
});
