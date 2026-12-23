import { describe, expect, it, vi } from 'vitest';
import { answerRequest, type KernelHostPorts } from '../src/kernel/host.js';
import { InFlightCalls } from '../src/effects/in-flight-calls.js';

type Row = Record<string, string | number>;

function ports(store: Map<string, Row>, calls: string[], opts: { failUpdate?: boolean; dropReadBack?: boolean } = {}): KernelHostPorts {
  return {
    persistence: {
      create: async (_type, data) => {
        calls.push('create');
        const id = String(data['id'] ?? 'minted');
        store.set(id, { ...data, id });
        return { id };
      },
      update: async (_type, id, data) => {
        calls.push('update');
        if (opts.failUpdate === true) throw new Error('I/O error: disk full');
        store.set(id, { ...store.get(id), ...data, id });
        return { id };
      },
      delete: async () => undefined,
      getById: async (_type, id) => {
        calls.push('read');
        if (opts.dropReadBack === true && calls.includes('create')) return null;
        return store.get(id) ?? null;
      },
      list: async () => [...store.values()],
    },
    callService: async () => null,
    programEffect: () => undefined,
    inFlightCalls: new InFlightCalls(),
    servicePorts: () => { throw new Error('unexpected service call'); },
    deliverLive: () => undefined,
    deferCallOutcome: () => undefined,
    clockMoved: vi.fn(),
  };
}

const scope = { orbital: 'Main' };
const write = { kind: 'writeRow' as const, entityType: 'Beat', collection: 'beats', id: 'r1', data: { n: 2 } };
const create = { kind: 'createRow' as const, entityType: 'Beat', collection: 'beats', data: { id: 'r2', n: 3 } };

describe('row writes follow the kernel op', () => {
  it('answers a failed update as the error and never creates', async () => {
    const calls: string[] = [];
    const answer = await answerRequest(ports(new Map([['r1', { id: 'r1', n: 1 }]]), calls, { failUpdate: true }), write, scope);
    expect(answer).toEqual({ kind: 'row', result: { error: 'I/O error: disk full' } });
    expect(calls).not.toContain('create');
  });

  it('control: a write to a present row updates it and an absent row is created', async () => {
    const calls: string[] = [];
    const store = new Map<string, Row>([['r1', { id: 'r1', n: 1 }]]);
    expect(await answerRequest(ports(store, calls), write, scope)).toEqual({ kind: 'row', result: { ok: { id: 'r1', n: 2 } } });
    expect(calls).toContain('update');
    const fresh = await answerRequest(ports(new Map(), calls), write, scope);
    expect(fresh).toEqual({ kind: 'row', result: { ok: { id: 'r1', n: 2 } } });
    expect(calls).toContain('create');
  });

  it('answers a failed read-back of a create as an error, not a made-up row', async () => {
    const answer = await answerRequest(ports(new Map(), [], { dropReadBack: true }), create, scope);
    expect(answer.kind).toBe('row');
    expect('error' in (answer as { result: object }).result).toBe(true);
  });

  it('answers a failed read-back of a write as an error, not a made-up row', async () => {
    const answer = await answerRequest(ports(new Map(), [], { dropReadBack: true }), write, scope);
    expect('error' in (answer as { result: object }).result).toBe(true);
  });

  it('control: a create reads its row back', async () => {
    expect(await answerRequest(ports(new Map(), []), create, scope)).toEqual({ kind: 'row', result: { ok: { id: 'r2', n: 3 } } });
  });
});
