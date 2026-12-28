/**
 * `KernelEngine.resolveRows`: a row-set reference resolved through the host-answered store. The kernel (a scripted
 * handle here, standing in for the wasm `Server`; the Rust twin is `orbital-core/tests/server_resolve_rows.rs`) asks
 * for the by-id window and the re-count; the host answers them from its persistence and the engine returns the page.
 */
import { describe, expect, it, vi } from 'vitest';
import { FULL_WRITE_CAPABILITIES, type EventStreamItem, type EntityRow, type PersistenceAdapter, type RowSetRef } from '@almadar/core';
import { InFlightCalls } from '@almadar/shell-runtime/effects/in-flight-calls';
import { KernelEngine } from '../src/kernel/engine.js';
import type { KernelHostPorts } from '../src/kernel/host.js';
import type { KernelGpuHost, KernelGpuServerHandle, KernelModule, KernelServerHandle, ServerHalves } from '@almadar/shell-runtime/kernel/wire';
import { stubKernelModule } from '../src/test-support/stub-kernel-module.js';
import { fixtureRows, untouchedPersistence, writableRows } from './helpers/persistence.js';

const reference: RowSetRef = {
  entityType: 'Ticket',
  ids: ['t2', 't5'],
  total: 4,
  query: { filter: { kind: 'compare', field: 'status', op: '==', value: 'open' }, limit: 2 },
};

const ROWS: EntityRow[] = [
  { id: 't1', status: 'open' }, { id: 't2', status: 'open' }, { id: 't3', status: 'open' }, { id: 't5', status: 'open' },
];

const ports = (persistence: PersistenceAdapter): KernelHostPorts => ({
  persistence,
  inFlightCalls: new InFlightCalls(),
  callService: async () => null,
  programEffect: () => undefined,
  servicePorts: (caller, _user, message) => ({ caller, message, inputs: () => [], readableEntities: () => [], dispatchInput: async () => { throw new Error('no input channel'); }, read: async () => [] }),
  deliverLive: () => undefined,
  deferCallOutcome: () => undefined,
  clockMoved: vi.fn(),
});

/** A kernel that resolves by asking for two reads and folding the answers, as the Rust resolve does. */
function scripted(log: string[], service = false): KernelModule {
  // Models the kernel's lane: its one flight parks holding it, and a request arriving meanwhile is queued.
  class Handle implements KernelServerHandle {
    private answers: string[] = [];
    private held = false;
    private readonly queued: Array<{ ticket: number; request: string }> = [];
    private tickets = 100;
    routeRequests(): string {
      throw new Error('routeRequests was not expected');
    }
    resolveRows(_ref: string, _clientId?: string): string {
      log.push('resolveRows');
      return JSON.stringify({ status: 'await', flight: 7, requests: [{ id: 0, request: { kind: 'listRows', entityType: 'Ticket', collection: 'Ticket' } }] });
    }
    resumeResolve(flight: number, repliesJson: string): string {
      log.push(`resumeResolve ${flight}`);
      const [reply] = JSON.parse(repliesJson);
      this.answers.push(JSON.stringify(reply.answer));
      const rows: EntityRow[] = reply.answer.result.ok;
      return JSON.stringify({ status: 'done', rows: rows.filter((r) => reference.ids.includes(String(r.id))), total: rows.length });
    }
    abandon(flight: number): boolean { log.push(`abandon ${flight}`); return true; }
    resolveReady(): boolean { throw new Error('not used by this test'); }
    readEntityRows(): string { throw new Error('not used by this test'); }
    liveItems(): string { throw new Error('not used by this test'); }
    liveMessageItem(): string { throw new Error('not used by this test'); }
    liveItemsCompletion(): string { throw new Error('not used by this test'); }
    openLiveStream(): number { throw new Error('not used by this test'); }
    liveStreamNext(): string { throw new Error('not used by this test'); }
    closeLiveStream(): boolean { throw new Error('not used by this test'); }
    livePublish(): string { throw new Error('not used by this test'); }
    liveRelease(): string { throw new Error('not used by this test'); }
    liveDirectAnswered(): string { throw new Error('not used by this test'); }
    loadLazyFiles(files: string[]): string {
      log.push(`loadLazyFiles ${files.join(' ')}`);
      return JSON.stringify(files.filter((file) => file === 'lazy/Refused.orb').map((file) => ({ file, reason: 'refused' })));
    }
    dropHeldPayload(): boolean { throw new Error('not used by this test'); }
    browserRuns(_traitName: string): boolean { throw new Error('not used by this test'); }
    browserCompletionPayload(_traitName: string, _payloadJson: string): string { throw new Error('not used by this test'); }
    bootRequests(): string { return '[]'; }
    completionRequest(_completionJson: string): string { throw new Error('not used by this test'); }
    endKeyedAsk(_siteJson: string, _key: string): void { throw new Error('not used by this test'); }
    routeMounts(_routePath: string): string { return '[]'; }
    pageCircuit(_page?: string, _route?: string): string { throw new Error('not used by this test'); }
    contractQuery(_queryJson: string): string { return 'null'; }
    startAs(orbital: string, request: string, _caller: string): string {
      const asker: number | undefined = JSON.parse(request).askedUnder;
      if (asker !== undefined && this.held && asker === 1) throw new Error(`DISPATCH_NO_REPLY 500: a dispatch made while answering dispatch #${asker}'s host asks runs in the process that dispatch holds until this answer: it would wait on itself (EXEC-CONC-2)`);
      return this.start(orbital, request);
    }
    start(_orbital: string, request: string): string {
      if (this.held) {
        log.push(`queue ${JSON.parse(request).event}`);
        const ticket = this.tickets++;
        this.queued.push({ ticket, request });
        return JSON.stringify({ status: 'queued', ticket });
      }
      return this.startNow(request);
    }
    private startNow(request: string): string {
      log.push(`start ${JSON.parse(request).event}`);
      this.held = true;
      if (service) return JSON.stringify({ status: 'await', flight: 1, requests: [{ id: 0, request: { kind: 'callService', service: 'test', method: 'again', args: {}, site: { orbital: 'Main', trait: 'Worker', followOn: false, emit: {} } } }] });
      return JSON.stringify({ status: 'await', flight: 1, requests: [{ id: 0, request: { kind: 'listRows', entityType: 'Ticket', collection: 'Ticket' } }] });
    }
    next(): string {
      const waiting = this.held ? undefined : this.queued.shift();
      if (waiting === undefined) return 'null';
      return JSON.stringify({ outcome: 'started', ticket: waiting.ticket, progress: JSON.parse(this.startNow(waiting.request)) });
    }
    onReady(_told: () => void): void {}
    holdsProcess(flight: number): boolean { return this.held && flight === 1; }
    openSessionStream(): number { return 0; }
    closeSessionStream(): boolean { return true; }
    resume(_flight: number, replies: string): string {
      log.push('resume');
      this.held = false;
      if (service) log.push(JSON.parse(replies)[0].answer.result.error);
      return JSON.stringify({ status: 'done', response: { success: true, transitioned: true, states: {}, emittedEvents: [] } });
    }
    liveItemForClient(): string | undefined { return undefined; }
    dispatchStream(): string {
      log.push('stream');
      return JSON.stringify([
        { type: 'event', data: { event: 'FIRST' }, timestamp: 1 },
        { type: 'effect', data: ['navigate', '/next'], timestamp: 2 },
        { type: 'event', data: { event: 'LAST' }, timestamp: 3 },
      ]);
    }
    inFlight(): number { return 0; }
    getState(): string { return ''; }
    mount(): void {}
    remount(): void {}
    mountClient(): void {}
    unmountClient(): void {}
    releaseClient(): void {}
    setStateful(): void {}
    pendingBackgroundTicks(): string { return '[]'; }
    declaresTicks(): boolean { return false; }
    wake(): string { return '{"ticks":{},"relayed":[],"nextWakeInMs":null}'; }
    driveDue(): string { return '{"requests":{},"relayed":[],"completions":[],"nextWakeInMs":null}'; }
    inboundHold(): void { throw new Error('not used by this test'); }
    inboundSettle(): void { throw new Error('not used by this test'); }
    nextWakeInMs(): undefined { return undefined; }
    tickPause(): void {}
    tickResume(): void {}
    tickPaused(): boolean { return false; }
    setCapabilities(entityType: string): void { log.push(`setCapabilities ${entityType}`); }
    setViewerLocale(): void {}
    setManagedProgram(): void {}
    lastError(): string { return ''; }
    osAllows(): boolean { return false; }
    egressAllows(): boolean { return false; }
    setOsAnchors(): string { return '[]'; }
    tlsComplete(): string { return 'null'; }
    osResolveArgs(_op: string, argsJson: string): string { return JSON.stringify({ ok: JSON.parse(argsJson) }); }
    fork(): KernelServerHandle { throw new Error('unused'); }
    forkProgram(): KernelServerHandle { throw new Error('unused'); }
    free(): void {}
  }
  return stubKernelModule(Handle);
}

describe('KernelEngine.resolveRows', () => {
  it('answers the kernel\'s reads from the host store and returns the resolved page', async () => {
    const persistence = fixtureRows('Ticket', ROWS);
    const log: string[] = [];
    const engine = new KernelEngine(scripted(log), '{}', ports(persistence), 'whole');
    const page = await engine.resolveRows(reference, { orbital: 'Main' });
    expect(page.rows.map((r) => r.id)).toEqual(['t2', 't5']);
    expect(page.total).toBe(4);
    expect(log).toEqual(['resolveRows', 'resumeResolve 7']);
  });

  it('a row deleted since the fetch is omitted and the total follows the store', async () => {
    const persistence = fixtureRows('Ticket', ROWS);
    await persistence.delete('Ticket', 't2');
    const engine = new KernelEngine(scripted([]), '{}', ports(persistence), 'whole');
    const page = await engine.resolveRows(reference, { orbital: 'Main' });
    expect(page.rows.map((r) => r.id)).toEqual(['t5']);
    expect(page.total).toBe(3);
  });
});


it('reads the canonical ordered stream before another dispatch starts; plain calls do not read it', async () => {
  const log: string[] = [];
  const items: EventStreamItem[] = [];
  const engine = new KernelEngine(scripted(log), '{}', ports(untouchedPersistence()), 'whole');
  await Promise.all([
    engine.evaluate('Main', { event: 'FIRST' }, { orbital: 'Main', onStream: (item) => { items.push(item); log.push(`item ${item.type}`); } }),
    engine.evaluate('Main', { event: 'SECOND' }, { orbital: 'Main' }),
  ]);
  expect(items.map((item) => item.type)).toEqual(['event', 'effect', 'event', 'complete']);
  expect(log).toEqual(['start FIRST', 'queue SECOND', 'resume', 'stream', 'start SECOND', 'item event', 'item effect', 'item event', 'item complete', 'resume']);
});


it('refuses a service dispatching back into the process its parked dispatch holds instead of waiting on itself', async () => {
  const log: string[] = [];
  const base = ports(untouchedPersistence());
  let engine: KernelEngine | undefined;
  const host: KernelHostPorts = {
    ...base,
    servicePorts: (caller, user, message) => ({ ...base.servicePorts(caller, user, message), dispatchInput: async (orbital, request) => {
      if (engine === undefined) throw new Error('the engine is not open');
      return engine.evaluate(orbital, request, { orbital });
    } }),
    callService: async (_service, _method, _args, context) => {
      await context?.host?.dispatchInput('Main', { targetTrait: 'Worker', event: 'AGAIN' });
      return null;
    },
  };
  engine = new KernelEngine(scripted(log, true), '{}', host, 'whole');
  await engine.evaluate('Main', { event: 'ASK' }, { orbital: 'Main' });
  expect(log).toEqual(['start ASK', 'resume', "DISPATCH_NO_REPLY 500: a dispatch made while answering dispatch #1's host asks runs in the process that dispatch holds until this answer: it would wait on itself (EXEC-CONC-2)"]);
});

/** The scripted handle whose `next` fails when it would hand over an answer. */
function unhanded(wake: (told: () => void) => void = () => {}) {
  const Plain = scripted([]).Server;
  return class Unhanded extends Plain {
    override onReady(told: () => void): void { wake(told); }
    override next(): string {
      const answer = super.next();
      if (answer !== 'null') throw new Error('the kernel could not hand over its answer');
      return answer;
    }
  };
}

it('an_error_while_taking_ready_work_fails_its_request_and_not_the_process', async () => {
  const engine = new KernelEngine(stubKernelModule(unhanded()), '{}', ports(untouchedPersistence()), 'whole');
  const [first, second] = await Promise.allSettled([
    engine.evaluate('Main', { event: 'FIRST' }, { orbital: 'Main' }),
    engine.evaluate('Main', { event: 'SECOND' }, { orbital: 'Main' }),
  ]);
  expect(first.status).toBe('fulfilled');
  expect(second.status === 'rejected' && String(second.reason)).toContain('could not hand over');
}, 5000);

it('an error taking ready work on the kernel\'s wake does not escape the microtask', async () => {
  let told: () => void = () => {};
  const Server = unhanded((wake) => { told = wake; });
  class Failing extends Server {
    override next(): string { throw new Error('the kernel could not hand over its answer'); }
  }
  const engine = new KernelEngine(stubKernelModule(Failing), '{}', ports(untouchedPersistence()), 'whole');
  told();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(engine.serverHandle()).toBeInstanceOf(Failing);
}, 5000);

describe('KernelEngine.loadLazyFiles', () => {
  const lazy = (file: string, entity: string) => ({ file, programText: JSON.stringify({ name: entity, orbitals: [{ name: entity, entity: { name: entity, fields: [] }, traits: [] }] }) });
  const writing = (): PersistenceAdapter => ({ ...untouchedPersistence(), writeWhere: writableRows().writeWhere, writeCapabilities: () => FULL_WRITE_CAPABILITIES });

  it('a refused lazy part leaves the taken one loaded', () => {
    const log: string[] = [];
    const engine = new KernelEngine(scripted(log), '{}', ports(writing()), 'whole');
    const files = [lazy('lazy/Refused.orb', 'Refused'), lazy('lazy/Taken.orb', 'Taken')];
    expect(engine.loadLazyFiles(files)).toEqual([{ file: 'lazy/Refused.orb', reason: 'refused' }]);
    engine.loadLazyFiles(files);
    expect(log).toEqual(['loadLazyFiles lazy/Refused.orb lazy/Taken.orb', 'setCapabilities Taken', 'loadLazyFiles lazy/Refused.orb']);
  });

  it('control: every part taken is declared and none answered', () => {
    const log: string[] = [];
    const engine = new KernelEngine(scripted(log), '{}', ports(writing()), 'whole');
    expect(engine.loadLazyFiles([lazy('lazy/Taken.orb', 'Taken'), lazy('lazy/Other.orb', 'Other')])).toEqual([]);
    expect(log).toEqual(['loadLazyFiles lazy/Taken.orb lazy/Other.orb', 'setCapabilities Taken', 'setCapabilities Other']);
  });
});

describe('KernelEngine on a GPU port', () => {
  /** The module's GPU-holding server: the scripted handle with the answerer's install, answer and forks logged. */
  function gpuServer(log: string[]) {
    const Plain = scripted(log).Server;
    return class GpuHandle extends Plain implements KernelGpuServerHandle {
      constructor(schemaJson: string, halves: ServerHalves, lazyDir?: string) {
        super(schemaJson, halves, lazyDir);
        log.push('open gpu server');
      }
      installGpu(): void { log.push('installGpu'); }
      override startAs(_orbital: string, request: string): string {
        log.push(`start ${JSON.parse(request).event}`);
        return JSON.stringify({ status: 'await', flight: 1, requests: [{ id: 0, request: { kind: 'gpu', ticket: 9, op: 'gpu/buffer-create' } }] });
      }
      override resume(_flight: number, replies: string): string {
        log.push(`resume ${JSON.parse(replies)[0].answer.kind}`);
        return JSON.stringify({ status: 'done', response: { success: true, transitioned: true, states: {}, emittedEvents: [] } });
      }
      answerGpu(ticket: number): Promise<string> {
        log.push(`answerGpu ${ticket}`);
        return Promise.resolve(JSON.stringify({ kind: 'gpuHeld', ticket: 3 }));
      }
      override fork(): KernelGpuServerHandle { log.push('fork gpu server'); return new GpuHandle('{}', 'whole'); }
      override forkProgram(programJson: string): KernelGpuServerHandle { log.push('forkProgram gpu server'); return new GpuHandle(programJson, 'whole'); }
    };
  }
  const answerer: KernelGpuHost = { closeAll: () => undefined };

  it('opens on the port\'s server with the answerer installed, and every fork answers its held gpu asks', async () => {
    const log: string[] = [];
    const engine = new KernelEngine(scripted(log), '{}', { ...ports(untouchedPersistence()), gpu: { host: answerer, Server: gpuServer(log) } }, 'whole');
    await engine.fork().evaluate('Main', { event: 'DRAW' }, { orbital: 'Main' });
    await engine.forkProgram({ name: 'P', orbitals: [] }).evaluate('Main', { event: 'DRAW' }, { orbital: 'Main' });
    expect(log).toEqual([
      'open gpu server', 'installGpu',
      'fork gpu server', 'open gpu server', 'start DRAW', 'answerGpu 9', 'resume gpuHeld',
      'forkProgram gpu server', 'open gpu server', 'start DRAW', 'answerGpu 9', 'resume gpuHeld',
    ]);
  });

  it('control: with no GPU port the engine opens the plain server and installs nothing', () => {
    const log: string[] = [];
    const Plain = scripted(log).Server;
    class Watched extends Plain {
      constructor(schemaJson: string, halves: ServerHalves, lazyDir?: string) {
        super(schemaJson, halves, lazyDir);
        log.push('open plain server');
      }
    }
    const engine = new KernelEngine(stubKernelModule(Watched), '{}', ports(untouchedPersistence()), 'whole');
    expect(engine.serverHandle()).toBeInstanceOf(Watched);
    expect(log).toEqual(['open plain server']);
  });
});

describe('KernelEngine dispose and reset with work waiting (B9)', () => {
  const never = <T>(): Promise<T> => new Promise<T>(() => {});
  const silent = (): KernelHostPorts => ({ ...ports(untouchedPersistence()), callService: () => never() });

  for (const [end, cause] of [['dispose', 'disposed'], ['reset', 'reset']] as const) {
    it(`${end} rejects the parked dispatch and the queued one by name`, async () => {
      const engine = new KernelEngine(scripted([], true), '{}', silent(), 'whole');
      const waiting = Promise.allSettled([
        engine.evaluate('Main', { event: 'FIRST' }, { orbital: 'Main' }),
        engine.evaluate('Main', { event: 'SECOND' }, { orbital: 'Main' }),
      ]);
      engine[end]();
      const reasons = (await waiting).map((settled) => (settled.status === 'rejected' ? String(settled.reason) : 'fulfilled'));
      expect(reasons).toEqual([
        `Error: KernelEngine ${cause}: dispatch Main FIRST was still waiting`,
        `Error: KernelEngine ${cause}: dispatch Main SECOND was still waiting`,
      ]);
    }, 5000);
  }

  it('dispose rejects a row resolve whose store has not answered', async () => {
    const persistence: PersistenceAdapter = { ...untouchedPersistence(), list: () => never() };
    const engine = new KernelEngine(scripted([]), '{}', ports(persistence), 'whole');
    const page = engine.resolveRows(reference, { orbital: 'Main' });
    engine.dispose();
    await expect(page).rejects.toThrow('KernelEngine disposed: row resolve 7 was still waiting');
  }, 5000);

  it('control: a dispatch answered before dispose keeps its response', async () => {
    const engine = new KernelEngine(scripted([]), '{}', ports(fixtureRows('Ticket', ROWS)), 'whole');
    const response = await engine.evaluate('Main', { event: 'FIRST' }, { orbital: 'Main' });
    engine.dispose();
    expect(response.success).toBe(true);
  });
});
