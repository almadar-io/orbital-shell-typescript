import { describe, expect, it, vi } from 'vitest';
import type { EventPayload, PersistenceAdapter } from '@almadar/core';
import { InFlightCalls } from '../src/effects/in-flight-calls.js';
import { answerRequest, kernelEventRequestParser, type CallOutcomeWire, type DeferredCallOutcome, type KernelCallService, type KernelCompletion, type KernelHostPorts } from '../src/kernel/host.js';
import { decodeRequest } from '../src/kernel/decode.js';
import { inputAdmissionQuery, kernelRequest } from '../src/kernel/engine.js';

const untouched = (): never => { throw new Error('the host store was not expected to be asked'); };
const persistence: PersistenceAdapter = { getById: untouched, list: untouched, create: untouched, update: untouched, delete: untouched };
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const request = (key: string | undefined) => decodeRequest({
  kind: 'callService', service: 'svc', method: 'work', args: {},
  ...(key !== undefined ? { key } : {}),
  site: { orbital: 'Main', trait: 'Helper', followOn: true, emit: { success: 'OK', failure: 'BAD' } },
});

type Asked = { key: string | undefined; outcome: CallOutcomeWire };

/** The kernel's `completionRequest` stand-in: it records the call outcome the host handed it and answers `made`. The request rules (the program's key, the asking tab) are the kernel's and are tested there (`a_deferred_os_outcome_is_the_kernels_request_for_the_tab_that_asked`, `call_completion_tests`). */
function hostWith(callService: KernelCallService, made: DeferredCallOutcome | null, complete = true) {
  const delivered: DeferredCallOutcome[] = [];
  const asked: Asked[] = [];
  const completionRequest = (completion: KernelCompletion): DeferredCallOutcome | null => {
    if (completion.kind === 'call') asked.push({ key: completion.key, outcome: completion.outcome });
    return made;
  };
  const host: KernelHostPorts = {
    persistence, inFlightCalls: new InFlightCalls(), callService,
    programEffect: () => undefined,
    servicePorts: (caller) => ({ caller, inputs: () => [], readableEntities: () => [], dispatchInput: async () => { throw new Error('unused'); }, read: async () => [] }),
    deliverLive: () => undefined,
    deferCallOutcome: () => (outcome) => { delivered.push(outcome); },
    clockMoved: vi.fn(),
    ...(complete ? { completionRequest } : {}),
  };
  return { host, delivered, asked };
}

const answer = (payload: EventPayload | null): KernelCallService => async () => payload;
const down: KernelCallService = async () => { throw new Error('down'); };
const made = (event: string, payload: EventPayload): DeferredCallOutcome => ({ orbital: 'Main', request: { event, payload, targetTrait: 'Helper', clientId: 'tab-1' } });

describe('a deferred call-service completion is the request the kernel builds', () => {
  it('a keyed success hands the kernel the answer and the ask key, and delivers the request it returns as it is', async () => {
    const built = made('OK', { answer: 42, key: 'job' });
    const { host, delivered, asked } = hostWith(answer({ answer: 42 }), built);
    expect(await answerRequest(host, request('job'), { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
    await flush();
    expect(asked).toEqual([{ key: 'job', outcome: { ok: { answer: 42 } } }]);
    expect(delivered).toEqual([built]);
  });

  it('a failure hands the kernel the error message', async () => {
    const { host, asked } = hostWith(down, made('BAD', { error: 'down', key: 'job' }));
    await answerRequest(host, request('job'), { orbital: 'Main' });
    await flush();
    expect(asked).toEqual([{ key: 'job', outcome: { error: 'down' } }]);
  });

  it('edge: a keyless call hands the kernel no key', async () => {
    const { host, asked } = hostWith(answer({ answer: 42 }), made('OK', { answer: 42 }));
    await answerRequest(host, request(undefined), { orbital: 'Main' });
    await flush();
    expect(asked).toEqual([{ key: undefined, outcome: { ok: { answer: 42 } } }]);
  });

  it('control: an outcome the site declares no route for delivers nothing', async () => {
    const { host, delivered } = hostWith(down, null);
    await answerRequest(host, request('job'), { orbital: 'Main' });
    await flush();
    expect(delivered).toEqual([]);
  });

  it('control: a host with no kernel completion port answers the call in place', async () => {
    const { host, delivered } = hostWith(answer({ answer: 42 }), null, false);
    expect(await answerRequest(host, request('job'), { orbital: 'Main' })).toEqual({ kind: 'service', result: { ok: { answer: 42 } } });
    expect(delivered).toEqual([]);
  });
});

describe('a key names one open call-service', () => {
  const held = () => {
    const open: Array<(value: EventPayload) => void> = [];
    const callService: KernelCallService = () => new Promise((resolve) => { open.push(resolve); });
    return { callService, open };
  };
  const refused = { kind: 'service', result: { error: 'key job already has a completion pending' } };

  it('a second deferred call under an open key is refused and the first is kept', async () => {
    const { callService, open } = held();
    const { host, asked } = hostWith(callService, made('OK', { answer: 1 }));
    expect(await answerRequest(host, request('job'), { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
    expect(await answerRequest(host, request('job'), { orbital: 'Main' })).toEqual(refused);
    expect(open).toHaveLength(1);
    open[0]({ answer: 1 });
    await flush();
    expect(asked).toEqual([{ key: 'job', outcome: { ok: { answer: 1 } } }]);
  });

  it('a second in-place call under an open key is refused and the first is kept', async () => {
    const { callService, open } = held();
    const { host } = hostWith(callService, null, false);
    const first = answerRequest(host, request('job'), { orbital: 'Main' });
    expect(await answerRequest(host, request('job'), { orbital: 'Main' })).toEqual(refused);
    expect(open).toHaveLength(1);
    open[0]({ answer: 1 });
    expect(await first).toEqual({ kind: 'service', result: { ok: { answer: 1 } } });
  });

  it('control: two different keys both run', async () => {
    const { callService, open } = held();
    const { host } = hostWith(callService, made('OK', { answer: 1 }));
    expect(await answerRequest(host, request('job'), { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
    expect(await answerRequest(host, request('other'), { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
    expect(open).toHaveLength(2);
  });

  // The kernel hands the host its scoped key (`host_call_key`): session, trait and row, length-prefixed, then the program's key.
  it('control: the same authored key in two sessions both run', async () => {
    const { callService, open } = held();
    const { host } = hostWith(callService, made('OK', { answer: 1 }));
    expect(await answerRequest(host, request('5:tab-16:Helper0:job'), { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
    expect(await answerRequest(host, request('5:tab-26:Helper0:job'), { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
    expect(open).toHaveLength(2);
  });
});

const ownCall = (key: string | undefined) => decodeRequest({
  kind: 'callService', service: 'svc', method: 'work', args: {},
  ...(key !== undefined ? { key } : {}),
  site: { orbital: 'Main', trait: 'Helper', followOn: false, emit: { success: 'OK' } },
});

describe('EXEC-CONC-8: a keyed ask crosses the dispatch boundary', () => {
  it('a keyed call of the request\'s own step is deferred', async () => {
    const built = made('OK', { answer: 1, key: 'job' });
    const { host, delivered } = hostWith(answer({ answer: 1 }), built);
    expect(await answerRequest(host, ownCall('job'), { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
    await flush();
    expect(delivered).toEqual([built]);
  });

  it('control: an unkeyed call of the request\'s own step is answered in place', async () => {
    const { host } = hostWith(answer({ answer: 1 }), null);
    expect(await answerRequest(host, ownCall(undefined), { orbital: 'Main' })).toEqual({ kind: 'service', result: { ok: { answer: 1 } } });
  });
});

describe('EXEC-QUEUE-10: a keyed ask with no route for its outcome still ends', () => {
  it('a keyed outcome the site declares no route for ends the ask', async () => {
    const { host } = hostWith(down, null);
    const endKeyedAsk = vi.fn();
    await answerRequest({ ...host, endKeyedAsk }, request('job'), { orbital: 'Main' });
    await flush();
    expect(endKeyedAsk).toHaveBeenCalledWith(expect.objectContaining({ trait: 'Helper' }), 'job');
  });

  it('control: a routed outcome is ended by its delivery alone', async () => {
    const { host } = hostWith(down, made('BAD', { error: 'down', key: 'job' }));
    const endKeyedAsk = vi.fn();
    await answerRequest({ ...host, endKeyedAsk }, request('job'), { orbital: 'Main' });
    await flush();
    expect(endKeyedAsk).not.toHaveBeenCalled();
  });
});

describe('EXEC-CALL-1: a second ask under an open key is refused', () => {
  const refusal = { error: { kind: 'failed', message: 'key job already has a completion pending' } };
  const tabs = () => {
    const open: Array<() => void> = [];
    const port: NonNullable<KernelHostPorts['tabs']> = { perform: () => new Promise((resolve) => { open.push(() => resolve(null)); }) };
    return { port, open };
  };
  const close = (key: string) => decodeRequest({ kind: 'tab', ask: { kind: 'close', tab: 4 }, key });

  it('a second tab ask under an open key never reaches the port', async () => {
    const { port, open } = tabs();
    const host = { ...hostWith(answer(null), null).host, tabs: port };
    const first = answerRequest(host, close('job'), { orbital: 'Main' });
    const second = answerRequest(host, close('job'), { orbital: 'Main' });
    await flush();
    expect(open).toHaveLength(1);
    expect(await second).toEqual({ kind: 'tab', result: refusal });
    open[0]();
    expect(await first).toEqual({ kind: 'tab', result: { ok: null } });
  });

  it('a prompt under an open key is refused', async () => {
    const { host } = hostWith(answer(null), null);
    host.inFlightCalls.reserve('job');
    const prompt = decodeRequest({ kind: 'prompt', text: 'hi', schema: '{}', key: 'job' });
    expect(await answerRequest(host, prompt, { orbital: 'Main' })).toEqual({ kind: 'prompt', result: refusal });
  });

  it('control: two tab asks under different keys both reach the port', async () => {
    const { port, open } = tabs();
    const host = { ...hostWith(answer(null), null).host, tabs: port };
    void answerRequest(host, close('job'), { orbital: 'Main' });
    void answerRequest(host, close('other'), { orbital: 'Main' });
    await flush();
    expect(open).toHaveLength(2);
  });
});

describe('kernelEventRequestParser', () => {
  const parser = kernelEventRequestParser({
    parseEventRequest: (payloadJson, optionsJson) => {
      const options: { event?: string } = JSON.parse(optionsJson);
      if (options.event === undefined) throw new Error('program/dispatch: not an event request: missing field `event`');
      return { event: options.event, payload: JSON.parse(payloadJson) };
    },
  });

  it('hands the kernel the payload and the option record and answers the request it parsed', () => {
    expect(parser({ n: 'x' }, { event: 'SAVE', orbital: 'Main' })).toEqual({ ok: { event: 'SAVE', payload: { n: 'x' } } });
  });

  it('control: the kernel refusing the record is the reason, never a request', () => {
    expect(parser({}, { orbital: 'Main' })).toEqual({ error: 'program/dispatch: not an event request: missing field `event`' });
  });
});

describe('no host names the viewer (EXEC-IDENTITY-1, -4)', () => {
  it('the request the kernel takes drops a user the caller named and keeps the locale', () => {
    const taken = kernelRequest({ event: 'GO', user: { uid: 'mallory' }, payload: { a: 1 } }, 'ar');
    expect(taken).toEqual({ event: 'GO', payload: { a: 1 }, locale: 'ar' });
  });

  it('control: a request that names no user passes unchanged', () => {
    expect(kernelRequest({ event: 'GO' }, undefined)).toEqual({ event: 'GO' });
  });

  it('an outside input is asked of the kernel without the user its caller named', () => {
    expect(inputAdmissionQuery('O', { targetTrait: 'T', event: 'GO', user: { uid: 'mallory' } })).toEqual({ kind: 'admitInput', orbital: 'O', trait: 'T', event: 'GO' });
  });

  it('control: the payload and entity the caller sent are asked with it', () => {
    expect(inputAdmissionQuery('O', { targetTrait: 'T', event: 'GO', payload: { a: 1 }, entityId: 'e1' })).toEqual({ kind: 'admitInput', orbital: 'O', trait: 'T', event: 'GO', payload: { a: 1 }, entityId: 'e1' });
  });
});

describe('a program/dispatch event request is refused or validated as on the Rust shell', () => {
  const ask = async (options: Record<string, string | boolean>) => {
    const asked: string[] = [];
    const { host } = hostWith(answer(null), null, false);
    const serving: KernelHostPorts = {
      ...host,
      parseEventRequest: () => ({ ok: { event: 'GO' } }),
      servicePorts: (caller) => ({
        caller, inputs: () => [], readableEntities: () => [], read: async () => [],
        dispatchInput: async () => { throw new Error('unused'); },
        dispatchRequest: async (orbital) => { asked.push(orbital); return { ok: true, response: { success: true, transitioned: false, states: {}, emittedEvents: [] } }; },
      }),
    };
    const dispatch = { kind: 'substrate' as const, op: 'program/dispatch', args: ['', {}, options], key: undefined, site: undefined };
    return { answered: await answerRequest(serving, dispatch, { orbital: 'Main' }), asked };
  };
  const refused = (message: string) => ({ kind: 'substrate', result: { error: { message, errors: [{ code: 'INVALID_REQUEST', message, status: 400 }] } } });

  it('an ask naming no orbital is refused by name and dispatches nothing', async () => {
    const { answered, asked } = await ask({ event: 'GO' });
    expect(answered).toEqual(refused('program/dispatch: an event request names its orbital'));
    expect(asked).toEqual([]);
  });

  it('a framed option that is no boolean is refused', async () => {
    const { answered, asked } = await ask({ orbital: 'Main', framed: 'yes' });
    expect(answered).toEqual(refused('program/dispatch: the framed option is a boolean'));
    expect(asked).toEqual([]);
  });

  it('control: a named orbital with a boolean framed option is dispatched', async () => {
    const { asked } = await ask({ orbital: 'Main', framed: false });
    expect(asked).toEqual(['Main']);
  });
});

describe('a service call that dispatches back into the program carries the asking tab (G-CROSS-594)', () => {
  it('the host the call is lent names the requesting tab on its dispatchInput', async () => {
    const sent: Array<{ to: string; clientId: string | undefined }> = [];
    const callService: KernelCallService = async (_service, _method, _args, context) => {
      await context?.host?.dispatchInput('Main', { targetTrait: 'Panel', event: 'SHOW' });
      return { answer: 1 };
    };
    const { host } = hostWith(callService, null, false);
    const lent: KernelHostPorts = {
      ...host,
      servicePorts: (caller) => ({ caller, inputs: () => [], readableEntities: () => [], read: async () => [], dispatchInput: async (to, input) => { sent.push({ to, clientId: input.clientId }); return { success: true, transitioned: false, states: {}, emittedEvents: [] }; } }),
    };
    await answerRequest(lent, request('job'), { orbital: 'Main', originClientId: 'tab-1' });
    expect(sent).toEqual([{ to: 'Main', clientId: 'tab-1' }]);
  });
});
