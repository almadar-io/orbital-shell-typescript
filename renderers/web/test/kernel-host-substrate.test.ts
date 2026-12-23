import { expect, it, vi } from 'vitest';
import type { JsonValue } from '@almadar/core';
import { untouchedPersistence } from './helpers/persistence.js';
import { InFlightCalls } from '@almadar/shell-runtime/effects/in-flight-calls';
import { answerRequest, type DeferredCallOutcome, type KernelHostPorts } from '@almadar/shell-runtime/kernel/host';
import type { OsError, Settled } from '@almadar/core/kernel-wire';
import { decodeRequest } from '@almadar/shell-runtime/kernel/decode';

const request = () => decodeRequest({ kind: 'substrate', op: 'program/read', args: [], key: 'job', site: { orbital: 'Main', trait: 'Worker', entityId: 'r1', followOn: true, emit: { success: 'DONE', failure: 'FAILED' } } });
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const canonical = (key: string): DeferredCallOutcome => ({ orbital: 'Main', request: { event: 'CANONICAL', payload: { key, result: 1 }, targetTrait: 'Worker', entityId: 'r1', clientId: 'tab' } });
const osDone = (): DeferredCallOutcome => ({ orbital: 'Main', request: { event: 'OS_DONE', payload: {} } });

it('defers keyed substrate answers, delivers the request the kernel builds and suppresses cancelled completion', async () => {
  const delivered: DeferredCallOutcome[] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const calls = new InFlightCalls();
  const host: KernelHostPorts = {
    persistence: untouchedPersistence(), inFlightCalls: calls,
    callService: async () => null,
    programEffect: () => async () => { await gate; return { ok: true, result: 'value' }; },
    servicePorts: (caller, _user, message) => ({ caller, message, inputs: () => [], readableEntities: () => [], dispatchInput: async () => { throw new Error('unused'); }, read: async () => [] }),
    deliverLive: () => undefined,
    clockMoved: vi.fn(), deferCallOutcome: () => (outcome) => { delivered.push(outcome); },
    completionRequest: (completion) => {
      if (completion.kind === 'message') return { orbital: 'Main', request: { event: 'MESSAGE', payload: { key: completion.key, chunk: completion.value } } };
      if (completion.kind !== 'substrate') return null;
      expect(completion.site.trait).toBe('Worker');
      expect(completion.op).toBe('program/read');
      expect(completion.args).toEqual([]);
      expect(completion.outcome).toEqual({ ok: 'value' });
      return canonical(completion.key);
    },
  };
  expect(await answerRequest(host, request(), { orbital: 'Main', originClientId: 'tab' })).toEqual({ kind: 'serviceDeferred' });
  expect(delivered).toEqual([]);
  expect(await answerRequest(host, request(), { orbital: 'Main' })).toMatchObject({ kind: 'substrate', result: { error: { message: 'key job already has a completion pending' } } });
  release();
  await flush();
  expect(delivered).toEqual([canonical('job')]);
  expect(calls.inFlight('job')).toBe(false);
  delivered.length = 0;
  expect(await answerRequest(host, request(), { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
  await answerRequest(host, { kind: 'cancelCall', key: 'job' }, { orbital: 'Main' });
  await flush();
  expect(delivered).toEqual([]);
  const unkeyed = decodeRequest({ kind: 'substrate', op: 'program/read', args: [] });
  expect(await answerRequest(host, unkeyed, { orbital: 'Main' })).toEqual({ kind: 'substrate', result: { ok: 'value' } });
  let emit: (value: JsonValue) => void = () => undefined;
  let unsubscribed = 0;
  const streaming: KernelHostPorts = {
    ...host,
    substrateStream: () => ({ subscribe: (message) => { emit = message; return () => { unsubscribed += 1; }; } }),
  };
  const live = decodeRequest({ kind: 'substrate', op: 'program/live', args: [], key: 'feed', site: { orbital: 'Main', trait: 'Worker', followOn: true, emit: { onMessage: 'MESSAGE' } } });
  expect(await answerRequest(streaming, live, { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
  emit({ text: 'one' });
  expect(delivered.map((call) => call.request.payload)).toEqual([{ key: 'feed', chunk: { text: 'one' } }]);
  await answerRequest(streaming, { kind: 'cancelCall', key: 'feed' }, { orbital: 'Main' });
  emit({ text: 'late' });
  await flush();
  expect(delivered).toHaveLength(1);
  expect(unsubscribed).toBe(1);
  expect(calls.inFlight('feed')).toBe(false);
  let completeOs: (outcome: Settled<JsonValue, OsError>) => void = () => undefined;
  let cancelledOs = 0;
  let releaseCross: () => void = () => undefined;
  const crossGate = new Promise<void>((resolve) => { releaseCross = resolve; });
  const shared: KernelHostPorts = {
    ...host,
    programEffect: () => async () => { await crossGate; return { ok: true, result: 'value' }; },
    os: { answer: async () => ({ ok: null }), defer: (_op, _args, _key, _site, deliver) => { completeOs = deliver; return { ok: null }; }, cancel: () => { cancelledOs += 1; return true; }, close: () => undefined },
    osCompletions: { defers: () => true, streams: () => false },
    completionRequest: osDone,
  };
  const os = decodeRequest({ kind: 'os', op: 'os/wait', args: [1], key: 'shared', site: { trait: 'Worker', followOn: true, emit: { success: 'OS_DONE' } } });
  const sameKey = decodeRequest({ kind: 'substrate', op: 'program/read', args: [], key: 'shared', site: { trait: 'Worker', followOn: true, emit: { success: 'DONE' } } });
  expect(await answerRequest(shared, os, { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
  expect(await answerRequest(shared, sameKey, { orbital: 'Main' })).toMatchObject({ kind: 'substrate', result: { error: { message: 'key shared already has a completion pending' } } });
  await answerRequest(shared, { kind: 'cancelCall', key: 'shared' }, { orbital: 'Main' });
  const beforeLateOs = delivered.length;
  completeOs({ ok: 0 });
  expect(delivered).toHaveLength(beforeLateOs);
  expect(cancelledOs).toBeGreaterThan(0);
  expect(await answerRequest(shared, sameKey, { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
  expect(await answerRequest(shared, os, { orbital: 'Main' })).toMatchObject({ kind: 'os', result: { error: { kind: 'invalid', message: 'os/wait: key shared already has a completion pending' } } });
  await answerRequest(shared, { kind: 'cancelCall', key: 'shared' }, { orbital: 'Main' });
  releaseCross();
  await flush();
  expect(calls.inFlight('shared')).toBe(false);
  expect(await answerRequest(shared, os, { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
  completeOs({ ok: 0 });
  expect(calls.inFlight('shared')).toBe(false);
  const refused: KernelHostPorts = {
    ...host,
    servicePorts: (caller, _user, message) => ({ caller, message, inputs: () => [], readableEntities: () => [], read: async () => [], dispatchInput: async () => { throw new Error('unused'); }, dispatchRequest: async () => ({ ok: false, error: 'missing', code: 'ORBITAL_NOT_FOUND', status: 404 }) }),
    parseEventRequest: (payload, options) => {
      const event = options['event'];
      return typeof event === 'string' ? { ok: { event, payload } } : { error: 'program/dispatch: not an event request: missing field `event`' };
    },
  };
  expect(await answerRequest(refused, decodeRequest({ kind: 'substrate', op: 'program/dispatch', args: ['Main.Worker.GO', {}, { orbital: 'Main', targetTrait: 'Worker', event: 'GO', wire: true }] }), { orbital: 'Main' })).toEqual({ kind: 'substrate', result: { error: { message: 'missing', errors: [{ code: 'ORBITAL_NOT_FOUND', message: 'missing', status: 404 }] } } });
  const notARequest = 'program/dispatch: not an event request: missing field `event`';
  expect(await answerRequest(refused, decodeRequest({ kind: 'substrate', op: 'program/dispatch', args: ['Main.Worker.GO', {}, { orbital: 'Main', targetTrait: 'Worker' }] }), { orbital: 'Main' })).toEqual({ kind: 'substrate', result: { error: { message: notARequest, errors: [{ code: 'INVALID_REQUEST', message: notARequest, status: 400 }] } } });
  const unparsed: KernelHostPorts = { ...refused, parseEventRequest: undefined };
  expect(await answerRequest(unparsed, decodeRequest({ kind: 'substrate', op: 'program/dispatch', args: ['Main.Worker.GO', {}, { orbital: 'Main', event: 'GO' }] }), { orbital: 'Main' })).toMatchObject({ kind: 'substrate', result: { error: { message: 'program/dispatch: this host has no kernel to parse an event request' } } });
});

it('frees a deferred os key at its completion at once, and after the parked TLS ask when the kernel owns TLS', async () => {
  const delivered: DeferredCallOutcome[] = [];
  let finishAsk: (outcome: Settled<JsonValue, OsError>) => void = () => undefined;
  let completeOs: (outcome: Settled<JsonValue, OsError>) => void = () => undefined;
  const calls = new InFlightCalls();
  const base: KernelHostPorts = {
    persistence: untouchedPersistence(), inFlightCalls: calls,
    callService: async () => null,
    programEffect: () => async () => ({ ok: true, result: 'value' }),
    servicePorts: (caller, _user, message) => ({ caller, message, inputs: () => [], readableEntities: () => [], dispatchInput: async () => { throw new Error('unused'); }, read: async () => [] }),
    deliverLive: () => undefined,
    clockMoved: vi.fn(), deferCallOutcome: () => (outcome) => { delivered.push(outcome); },
    os: {
      answer: () => new Promise((resolve) => { finishAsk = resolve; }),
      defer: (_op, _args, _key, _site, deliver) => { completeOs = deliver; return { ok: null }; },
      cancel: () => true,
      close: () => undefined,
    },
    osCompletions: { defers: () => true, streams: () => false },
    completionRequest: osDone,
  };
  const os = decodeRequest({ kind: 'os', op: 'os/wait', args: [1], key: 'tls', site: { trait: 'Worker', followOn: true, emit: { success: 'OS_DONE' } } });
  expect(await answerRequest(base, os, { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
  completeOs({ ok: 0 });
  expect(calls.inFlight('tls')).toBe(false);
  expect(delivered).toHaveLength(1);
  let step = 0;
  const owned: KernelHostPorts = { ...base, osTls: { complete: () => (step++ === 0 ? { ask: { op: 'os/recv', args: [] } } : { done: { ok: 1 } }) } };
  expect(await answerRequest(owned, os, { orbital: 'Main' })).toEqual({ kind: 'serviceDeferred' });
  completeOs({ ok: 0 });
  await flush();
  expect(calls.inFlight('tls')).toBe(true);
  expect(delivered).toHaveLength(1);
  finishAsk({ ok: 0 });
  await flush();
  expect(calls.inFlight('tls')).toBe(false);
  expect(delivered).toHaveLength(2);
});

const closedStream = async (finish: 'failed' | 'ended') => {
  const delivered: DeferredCallOutcome[] = [];
  const calls = new InFlightCalls();
  let close: () => void = () => undefined;
  let unsubscribed = 0;
  const host: KernelHostPorts = {
    ...ports(), inFlightCalls: calls,
    clockMoved: vi.fn(), deferCallOutcome: () => (outcome) => { delivered.push(outcome); },
    completionRequest: (completion) => completion.kind === 'substrate' && 'error' in completion.outcome
      ? { orbital: 'Main', request: { event: 'FAILED', payload: { error: completion.outcome.error.message } } }
      : null,
    substrateStream: () => ({ subscribe: (_message, ended, failed) => {
      close = finish === 'failed' ? () => failed(new Error('viewer unreadable')) : ended;
      return () => { unsubscribed += 1; };
    } }),
  };
  const live = decodeRequest({ kind: 'substrate', op: 'program/live', args: [], key: 'feed', site: { orbital: 'Main', trait: 'Worker', followOn: true, emit: { onMessage: 'MESSAGE', failure: 'FAILED' } } });
  await answerRequest(host, live, { orbital: 'Main' });
  close();
  await flush();
  return { delivered, unsubscribed, open: calls.inFlight('feed') };
};

it('a failed substrate stream reaches its asker as a failure and is closed', async () => {
  const result = await closedStream('failed');
  expect(result.delivered.map((call) => call.request.payload)).toEqual([{ error: 'viewer unreadable' }]);
  expect(result.unsubscribed).toBe(1);
  expect(result.open).toBe(false);
});

it('control: a substrate stream that ends is closed with no failure', async () => {
  const result = await closedStream('ended');
  expect(result.delivered).toEqual([]);
  expect(result.unsubscribed).toBe(1);
  expect(result.open).toBe(false);
});

const ports = (): KernelHostPorts => ({
  persistence: untouchedPersistence(), inFlightCalls: new InFlightCalls(),
  callService: async () => null,
  programEffect: () => async () => ({ ok: true, result: 'value' }),
  servicePorts: (caller, _user, message) => ({ caller, message, inputs: () => [], readableEntities: () => [], dispatchInput: async () => { throw new Error('unused'); }, read: async () => [] }),
  deliverLive: () => undefined,
  deferCallOutcome: () => () => undefined,
  clockMoved: vi.fn(),
});

it('refuses a guest session dispatch, the kernel renders the wording', async () => {
  const host = ports();
  const guest = decodeRequest({ kind: 'guest', guest: 'g1', targets: ['T'], event: 'GO', payload: {}, grants: {}, key: 'k', site: { orbital: 'Main', trait: 'Worker', followOn: false, emit: { success: 'DONE', failure: 'FAILED' } } });
  expect(await answerRequest(host, guest, { orbital: 'Main' })).toEqual({ kind: 'unprovided' });
});

it('control: a substrate ask on the same host is still answered by the program effect port, not refused as a guest', async () => {
  const host = ports();
  const answer = await answerRequest(host, decodeRequest({ kind: 'substrate', op: 'program/read', args: [] }), { orbital: 'Main' });
  expect(answer).toEqual({ kind: 'substrate', result: { ok: 'value' } });
});
