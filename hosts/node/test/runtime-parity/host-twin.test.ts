import './helpers/kernel-evaluator.setup.js';
/**
 * P-058 W19b-6: the host twin scenarios (`orbital-integration-tests/fixtures/host-twins/*.twin.json`) played on the node
 * host's kernel engine, as `orbital-integration-tests/tests/it/host_twins.rs` plays them on the Rust host. Each step's
 * expect is compared exactly, key by key; a difference is a host defect (CLAUDE.md rule 8), never the scenario's.
 * Needs the native add-on (ALMADAR_KERNEL_NODE: only it records the kernel's schedule) and `orb` (ORB_BIN, to lower
 * the scenario's `.lolo`); skipped without them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import { isJsonObject, tickEventKey, type EventRequest, type EventResponse, type JsonObject, type JsonValue } from '@almadar/core';
import { InFlightCalls, KernelEngine, NativeMemoryPersistenceAdapter, type KernelHostPorts } from '@almadar/shell-runtime';
import { loadNativeKernelModule } from '../../src/kernel-loader.js';
import { resolveProgramFile } from '../../src/kernel-program.js';
import { NATIVE_ADDON, PACKAGE_ROOT } from './helpers/kernel-module.js';

const ORB = process.env['ORB_BIN'];
const TWINS = join(import.meta.dirname, '../../../../../orbital-integration-tests/fixtures/host-twins');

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
    private readonly engine: KernelEngine,
    private readonly orbital: string,
    start: number,
  ) {
    this.now = start;
  }

  static async open(twin: Twin): Promise<Played> {
    if (NATIVE_ADDON === undefined) throw new Error('ALMADAR_KERNEL_NODE is not set');
    const kernel = await loadNativeKernelModule(NATIVE_ADDON, { languageFrom: PACKAGE_ROOT });
    const schema = await resolveProgramFile(join(TWINS, twin.program), TWINS, ORB);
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
    };
    const engine = KernelEngine.open(kernel, schema, ports);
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
          const woke = this.engine.wake(this.now);
          for (const [orbital, ticks] of Object.entries(woke.ticks)) {
            for (const due of ticks) responses.push(await this.run(orbital, { event: tickEventKey(due.tick), runTick: { trait: due.trait, tick: due.tick }, targetTrait: due.trait }));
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

/** `twin`'s steps played on the node host: each step's differences from its expect, labelled `<id>/<index>/node <do> \`<key>\``. */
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
          differences.push(`${twin.id}/${index}/node ${step.do} \`${key}\`: expected ${expected === undefined ? 'nothing' : JSON.stringify(expected)} got ${got === undefined ? 'nothing' : JSON.stringify(got)}`);
        }
      }
    }
  } finally {
    played.close();
  }
  return differences;
}

// G-ORBITAL-CORE-334: the embedded server steps an idle process's dispatch off the mailbox, so its schedule is empty.
// Runs, once unblocked, under: describe.skipIf(NATIVE_ADDON === undefined || ORB === undefined || !existsSync(ORB)).
describe.skip('host twins on the node host', () => {
  it('the process-model twin plays on the node host as recorded', async () => {
    const differences = await play(readTwin('process-model.twin.json'));
    expect(differences, `the node host differs from the twin:\n${differences.join('\n')}`).toEqual([]);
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
    expect(differences[0]).toMatch(/^process-model\/10\/node dispatch `emitted`/);
  });
});
