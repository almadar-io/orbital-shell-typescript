/**
 * P-058 W19b-6: the host twin scenarios (`orbital-integration-tests/fixtures/host-twins/*.twin.json`) played on the web
 * host's kernel engine over the real wasm kernel, as `orbital-integration-tests/tests/it/host_twins.rs` plays them on the
 * Rust host and `hosts/node/test/runtime-parity/host-twin.test.ts` on the node host. Each step's expect is compared
 * exactly, key by key; a difference is a host defect (CLAUDE.md rule 8), never the scenario's.
 * The web twin lives with the web renderer: the engine, the persistence adapter and the wasm kernel are the ones it
 * runs; `orb` (ORB_BIN) lowers the scenario's `.lolo`; the runner sets ALMADAR_HOST_TWINS_DIR to the fixture folder. The wasm `Server` must answer `recordSchedule()` and
 * `recordedSchedule()` (JSON of the recorded entries). Skipped without the kernel and `orb`.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { installKernelEvaluator, isJsonObject, type EventRequest, type EventResponse, type JsonObject, type JsonValue, type KernelMemoryStoreExports, type OrbitalSchema } from '@almadar/core';
import { readLanguageBundle } from '@almadar/core/language-data';
import { KernelEngine } from '../src/kernel/engine.js';
import { InFlightCalls } from '../node_modules/@almadar/shell-runtime/dist/effects/in-flight-calls.js';
import { NativeMemoryPersistenceAdapter } from '../node_modules/@almadar/shell-runtime/dist/persistence/native-memory.js';
import { readDefsJson } from '../node_modules/@almadar/shell-runtime/dist/kernel/blobs.js';
import type { KernelHostPorts } from '../node_modules/@almadar/shell-runtime/dist/kernel/host.js';
import { openLocalKernel, type LocalKernelOptions } from '../src/runtime/index.js';

type OpenedEngine = ReturnType<typeof KernelEngine.open>;
type WebKernel = Parameters<typeof KernelEngine.open>[0];
type LoadedWasm = WebKernel & KernelMemoryStoreExports & { initSync(input: { module: WebAssembly.Module }): void; installLanguage(bundleJson: string): void };

const ORB = process.env['ORB_BIN'];
const WEB_ROOT = join(import.meta.dirname, '..');
const TWINS = process.env['ALMADAR_HOST_TWINS_DIR'] ?? '';
const KERNEL_DIR = process.env['ALMADAR_KERNEL_DIR'];
const resolveFromWeb = createRequire(join(WEB_ROOT, 'package.json')).resolve;

function kernelFiles(): { glue: string; wasm: string } {
  if (KERNEL_DIR !== undefined && KERNEL_DIR !== '') return { glue: join(KERNEL_DIR, 'pkg/orbital_wasm.js'), wasm: join(KERNEL_DIR, 'pkg/orbital_wasm_bg.wasm') };
  return { glue: resolveFromWeb('@almadar/kernel'), wasm: resolveFromWeb('@almadar/kernel/kernel.wasm') };
}

let loaded: Promise<LoadedWasm> | undefined;

/** The wasm kernel the web host loads, initialised once with the language the installed packages declare. */
function loadWasm(): Promise<LoadedWasm> {
  return (loaded ??= (async () => {
    const files = kernelFiles();
    const glue: LoadedWasm = await import(/* @vite-ignore */ pathToFileURL(files.glue).href);
    glue.initSync({ module: new WebAssembly.Module(readFileSync(files.wasm)) });
    glue.installLanguage(JSON.stringify(readLanguageBundle(WEB_ROOT)));
    installKernelEvaluator(glue);
    return glue;
  })());
}

function orbResolve(path: string, orb: string): Promise<OrbitalSchema> {
  return new Promise<OrbitalSchema>((done, fail) => {
    const child = spawn(orb, ['resolve', path], { cwd: TWINS, stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', fail);
    child.on('close', (code) => {
      if (code !== 0) {
        fail(new Error(`orb resolve ${path} exited ${code}: ${Buffer.concat(err).toString('utf8')}`));
        return;
      }
      const text = Buffer.concat(out).toString('utf8');
      try {
        done(readDefsJson<OrbitalSchema>(text));
      } catch (cause) {
        fail(new Error(`orb resolve ${path} wrote no program document: ${cause instanceof Error ? cause.message : String(cause)}`));
      }
    });
  });
}

function kernelAvailable(): boolean {
  try {
    return existsSync(kernelFiles().glue);
  } catch {
    return false;
  }
}

interface Step {
  do: 'boot' | 'mount' | 'dispatch' | 'wake' | 'endSession' | 'complete';
  viewer?: string;
  route?: string;
  trait?: string;
  event?: string;
  payload?: JsonObject;
  at?: number;
  expect: JsonObject;
}

interface Twin {
  id: string;
  program: string;
  clock: { start: number };
  steps: Step[];
}

function readTwin(file: string): Twin {
  return JSON.parse(readFileSync(join(TWINS, file), 'utf8'));
}

/** The refusal the kernel threw, as the one table answers it (EXEC-CALL-1): its `code` and `status`. */
function refusalOf(error: Error): JsonObject {
  const code: JsonValue = Reflect.get(error, 'code');
  const status: JsonValue = Reflect.get(error, 'status');
  if (typeof code !== 'string' || typeof status !== 'number') throw error;
  return { code, status };
}

/** The longest a quiet session is awaited to end. */
const BOUND_MS = 30_000;

class Played {
  private seen = 0;
  private now: number;
  private readonly live = new Map<string, number>();

  private constructor(
    private readonly engine: OpenedEngine,
    private readonly orbital: string,
    start: number,
  ) {
    this.now = start;
  }

  static async open(twin: Twin): Promise<Played> {
    if (ORB === undefined) throw new Error('ORB_BIN is not set');
    const kernel = await loadWasm();
    const schema = await orbResolve(join(TWINS, twin.program), ORB);
    const orbital = schema.orbitals[0]?.name;
    if (orbital === undefined) throw new Error(`${twin.program} declares no orbital`);
    const ports: KernelHostPorts = {
      persistence: new NativeMemoryPersistenceAdapter(new kernel.MemoryStore()),
      inFlightCalls: new InFlightCalls(),
      callService: async () => null,
      programEffect: () => undefined,
      servicePorts: (caller, _user, message) => ({ caller, message, inputs: () => [], readableEntities: () => [], dispatchInput: async () => { throw new Error('no input channel'); }, read: async () => [] }),
      deliverLive: () => undefined,
      deferCallOutcome: () => undefined,
      clockMoved: vi.fn(),
    };
    const engine = KernelEngine.open(kernel, schema, ports, 'split');
    engine.recordSchedule();
    return new Played(engine, orbital, twin.clock.start);
  }

  close(): void {
    for (const id of this.live.values()) this.engine.closeLiveStream(id);
    this.engine.dispose();
  }

  private run(orbital: string, request: EventRequest): Promise<EventResponse> {
    return this.engine.evaluate(orbital, request, { orbital, ...(request.clientId !== undefined ? { originClientId: request.clientId } : {}) });
  }

  /** The entries the schedule recorded since the last step, as the twin spells them (a turn's units and parking are the kernel's own measure). */
  private scheduleSince(): JsonObject[] {
    const recorded = this.engine.recordedSchedule();
    const fresh = recorded.filter((_, index) => index >= this.seen);
    this.seen = recorded.length;
    return fresh.map((entry) => Object.fromEntries(Object.entries(entry).filter(([name]) => name !== 'units' && name !== 'parked')));
  }

  private async sessionEnded(viewer: string): Promise<void> {
    const deadline = Date.now() + BOUND_MS;
    while (!this.engine.recordedSchedule().some((entry, index) => index >= this.seen && entry['message'] === 'end-session' && entry['key'] === viewer)) {
      if (Date.now() >= deadline) throw new Error(`${viewer}'s session never ended`);
      await new Promise((tick) => setTimeout(tick, 2));
    }
  }

  async step(step: Step): Promise<JsonObject> {
    const responses: EventResponse[] = [];
    let refusal: JsonObject | undefined;
    try {
      switch (step.do) {
        case 'boot': {
          for (const { orbital, request } of this.engine.bootRequests('server')) responses.push(await this.run(orbital, request));
          const first = this.engine.wake(this.now);
          if (Object.keys(first.ticks).length > 0) throw new Error('the tick timer\'s first pass only captures the clock');
          break;
        }
        case 'mount': {
          const viewer = step.viewer ?? failStep(step, 'a mount names its viewer');
          const route = step.route ?? failStep(step, 'a mount names its route');
          this.live.set(viewer, this.engine.openLiveStream(viewer, undefined));
          const seeds = this.engine.routeMounts(route);
          responses.push(await this.run(this.orbital, { event: 'INIT', payload: {}, mount: seeds, route, clientId: viewer }));
          break;
        }
        case 'dispatch': {
          const trait = step.trait ?? failStep(step, 'a dispatch names its trait');
          const event = step.event ?? failStep(step, 'a dispatch names its event');
          responses.push(await this.run(this.orbital, { event, payload: step.payload ?? {}, targetTrait: trait, ...(step.viewer !== undefined ? { clientId: step.viewer } : {}) }));
          break;
        }
        case 'wake': {
          this.now = step.at ?? failStep(step, 'a wake names its instant');
          const woke = this.engine.driveDue(this.now);
          for (const [orbital, requests] of Object.entries(woke.requests)) {
            for (const request of requests) responses.push(await this.run(orbital, request));
          }
          break;
        }
        case 'endSession': {
          const viewer = step.viewer ?? failStep(step, 'an end names its viewer');
          const id = this.live.get(viewer) ?? failStep(step, `${viewer}'s live stream is not open`);
          this.live.delete(viewer);
          this.engine.closeLiveStream(id);
          await this.sessionEnded(viewer);
          break;
        }
        default:
          throw new Error(`no runner for step \`${step.do}\``);
      }
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      refusal = refusalOf(error);
    }
    const { outcomes, emitted, rendered, states } = reported(responses);
    const actual: JsonObject = { outcomes, emitted, rendered };
    if (refusal !== undefined) actual['refusal'] = refusal;
    if (step.expect['states'] !== undefined || Object.keys(states).length > 0) actual['states'] = states;
    if (step.expect['nextWakeAt'] !== undefined) {
      const inMs = this.engine.nextWakeInMs(this.now);
      actual['nextWakeAt'] = inMs === undefined ? null : this.now + inMs;
    }
    actual['schedule'] = this.scheduleSince();
    return actual;
  }
}

function failStep(step: Step, what: string): never {
  throw new Error(`${step.do}: ${what}`);
}

/** What a step's responses report as every host reports them: the hops with their owner, emits, renders and states. */
function reported(responses: readonly EventResponse[]): { outcomes: JsonValue[]; emitted: JsonValue[]; rendered: JsonValue[]; states: { [trait: string]: string } } {
  const outcomes: JsonValue[] = [];
  const emitted: JsonValue[] = [];
  const rendered: JsonValue[] = [];
  const states: { [trait: string]: string } = {};
  for (const response of responses) {
    for (const hop of response.transitions ?? []) {
      outcomes.push({ trait: hop.trait, event: hop.event ?? null, from: hop.from, to: hop.to, fired: true, owner: hop.owner, crossing: hop.crossing });
      states[hop.trait] = hop.to;
    }
    for (const event of response.emittedEvents) emitted.push({ event: event.event, payload: event.payload ?? null });
    for (const { traitName, effect } of response.clientEffectsByTrait ?? []) {
      if (effect[0] === 'render-ui') rendered.push({ slot: effect[1], trait: traitName, content: effect[2] });
    }
  }
  return { outcomes, emitted, rendered, states };
}

/** `twin`'s steps played on the web host: each step's differences from its expect, labelled `<id>/<index>/web <do> \`<key>\``. */
async function play(twin: Twin): Promise<string[]> {
  const played = await Played.open(twin);
  const differences: string[] = [];
  try {
    for (const [index, step] of twin.steps.entries()) {
      const actual = await played.step(step);
      for (const key of new Set([...Object.keys(step.expect), ...Object.keys(actual)])) {
        const expected = step.expect[key];
        const got = actual[key];
        if (!isDeepStrictEqual(expected, got)) {
          differences.push(`${twin.id}/${index}/web ${step.do} \`${key}\`: expected ${expected === undefined ? 'nothing' : JSON.stringify(expected)} got ${got === undefined ? 'nothing' : JSON.stringify(got)}`);
        }
      }
    }
  } finally {
    played.close();
  }
  return differences;
}

const localProgram = (): OrbitalSchema => JSON.parse(JSON.stringify({
  name: 'local-host',
  typeContractVersion: 1,
  orbitals: [{
    name: 'Desk',
    entity: { name: 'Note', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{
      name: 'Beat',
      linkedEntity: 'Note',
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        transitions: [
          { from: 'idle', to: 'idle', event: 'INIT' },
          { from: 'idle', to: 'idle', event: 'LIST', effects: [['behavior/catalog', { paths: [] }, { emit: { success: 'LISTED', failure: 'UNLISTED' } }]] },
          { from: 'idle', to: 'idle', event: 'ASK', effects: [['call-service', 'feed', 'open', {}, { emit: { success: 'LISTED', failure: 'UNLISTED', onMessage: 'MESSAGE' } }]] },
          { from: 'idle', to: 'idle', event: 'LISTED' },
          { from: 'idle', to: 'idle', event: 'UNLISTED' },
          { from: 'idle', to: 'idle', event: 'MESSAGE' },
        ],
      },
      ticks: [{ name: 'beat', interval: 100, effects: [['set', '@entity.id', 'a']] }],
    }],
    pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Beat' }] }],
  }],
}));

describe.skipIf(!kernelAvailable())('a local store host answers only what it has', () => {
  async function local(callService?: LocalKernelOptions['callService']): Promise<OpenedEngine> {
    const kernel = await loadWasm();
    return openLocalKernel({
      kernel,
      schema: localProgram(),
      halves: 'whole',
      persistence: new NativeMemoryPersistenceAdapter(new kernel.MemoryStore()),
      clockMoved: () => undefined,
      ...(callService !== undefined ? { callService } : {}),
    });
  }

  /** The ticks due over two intervals: the first pass only captures the clock. */
  const fired = (engine: OpenedEngine): string[] => [1_000, 1_200].flatMap((at) => Object.values(engine.driveDue(at).requests).flat().map((request) => request.runTick?.tick ?? ''));

  const send = (engine: OpenedEngine, event: string): Promise<EventResponse> =>
    engine.evaluate('Desk', { event, payload: {}, targetTrait: 'Beat', clientId: 'tab-1' }, { orbital: 'Desk', originClientId: 'tab-1' });

  it('c85_an_offline_tick_fires_only_for_mounted_traits', async () => {
    const engine = await local();
    expect(fired(engine)).toEqual([]);
    engine.dispose();
  });

  it('control_c85_a_mounted_tick_fires', async () => {
    const engine = await local();
    await send(engine, 'INIT');
    expect(fired(engine)).toContain('beat');
    engine.dispose();
  });

  it('c85_a_local_host_refuses_a_program_effect_by_name', async () => {
    const engine = await local();
    await send(engine, 'INIT');
    expect(JSON.stringify(await send(engine, 'LIST'))).toContain('behavior/catalog: a local store host provides no program effects');
    engine.dispose();
  });

  it('c85_a_local_host_refuses_a_live_delivery', async () => {
    const refusals: string[] = [];
    const engine = await local(async (_service, _action, _params, context) => {
      try {
        context?.host?.message({});
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        refusals.push(error.message);
      }
      return {};
    });
    await send(engine, 'INIT');
    await send(engine, 'ASK');
    await vi.waitFor(() => expect(refusals).toEqual(['Beat.MESSAGE: a local store host takes no live delivery']));
    engine.dispose();
  });
});

describe('the host twin fixtures', () => {
  it('ALMADAR_HOST_TWINS_DIR names the fixture folder the runner sets', () => {
    expect(TWINS, 'ALMADAR_HOST_TWINS_DIR is not set').not.toBe('');
    expect(existsSync(join(TWINS, 'process-model.twin.json')), `${TWINS} holds no process-model.twin.json`).toBe(true);
  });
});

describe.skipIf(!kernelAvailable() || ORB === undefined || !existsSync(ORB))('host twins on the web host', () => {
  it('the process-model twin plays on the web host as recorded', async () => {
    const differences = await play(readTwin('process-model.twin.json'));
    expect(differences, `the web host differs from the twin:\n${differences.join('\n')}`).toEqual([]);
  });

  // Control: a twin expecting v2's count to reach 3 where the host reaches 2 is reported, naming the step and the key.
  it('control: a twin expecting what the host did not do names the step', async () => {
    const scenario = readTwin('process-model.twin.json');
    const emitted = scenario.steps[10]?.expect['emitted'];
    const first = Array.isArray(emitted) ? emitted[0] : undefined;
    const payload = first !== undefined && isJsonObject(first) ? first['payload'] : undefined;
    if (payload === undefined || !isJsonObject(payload)) throw new Error('step 10 expects no emit payload');
    payload['n'] = 3;
    const differences = await play(scenario);
    expect(differences).toHaveLength(1);
    expect(differences[0]).toMatch(/^process-model\/10\/web dispatch `emitted`/);
  });
});
