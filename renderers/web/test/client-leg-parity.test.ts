/**
 * Host twin of the client role (EXEC-DIST-2, -6, -10): the web host posts exactly what the native client kernel
 * planned. `orbital-core`'s `exec_dist::client_leg_parity` runs each case through the embedded kernel and a real host
 * and records, in `web-replay.json`, every kernel answer the web host received (dispatch and mount wires, shaped
 * stateful legs, folds, flights) and every request it posted. Here the kernel answers are replayed into
 * `createKernelClient`, so `planDispatch`, `sendLegs`, `settleMount` and `foldHostDispatch` decide what to post, and the
 * posts must be the recorded ones, in order, on both topologies.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { EventRequest, EventResponse } from '@almadar/core';
import type { AppliedWire, DispatchWire, MountSeed, MountWire } from '@almadar/core/kernel-wire';
import { createMemoryCircuitStore } from '@almadar/shell-runtime/client/circuit-store';
import { SessionEndedError, type EventTransport } from '@almadar/shell-runtime/client/EventTransport';
import { createKernelClient } from '../src/lib/kernel-client';
import { NO_CIRCUIT } from '../src/lib/circuit-surface';
import type { KernelInstance } from '../src/lib/kernel-wire';
import { kernelPlans } from './kernel-plan-stub';

interface Sent { orbital: string; request: EventRequest }
interface ShapedLeg { from: EventRequest; to: EventRequest }
/** `answers[i]` is `null` where the host refused the request as a session it does not hold (EXEC-DIST-9). */
interface KernelAnswers { statefulLegs: ShapedLeg[]; reseedLegs: EventRequest[]; folds: AppliedWire[]; flights: number[]; answers: Array<EventResponse | null>; sent: Sent[] }
type ReplayStep =
  | ({ kind: 'mount'; traits: string[]; wire: MountWire } & KernelAnswers)
  | ({ kind: 'dispatch'; trait: string; event: string; payload?: EventRequest['payload']; wire: DispatchWire } & KernelAnswers)
  | ({ kind: 'push'; orbital: string; request: EventRequest; response: EventResponse } & KernelAnswers)
  | { kind: 'host' };
interface ReplayCase { carrying: ReplayStep[]; stateful: ReplayStep[] }

const replayPath = fileURLToPath(new URL('./fixtures/web-replay.json', import.meta.url));

function readReplay(): Record<string, ReplayCase> {
  return JSON.parse(readFileSync(replayPath, 'utf8'));
}

function take<T>(queue: T[], what: string): T {
  const next = queue.shift();
  if (next === undefined) throw new Error(`the replay holds no more ${what}`);
  return next;
}

/** A kernel that answers each call with the next answer the native kernel gave the web host. */
function replayKernel(steps: readonly ReplayStep[]): KernelInstance {
  const answered = steps.flatMap((s) => (s.kind === 'host' ? [] : [s]));
  const dispatches = answered.flatMap((s) => (s.kind === 'dispatch' ? [s.wire] : []));
  const mounts = answered.flatMap((s) => (s.kind === 'mount' ? [s.wire] : []));
  const shaped = answered.flatMap((s) => s.statefulLegs);
  const reseeds = answered.flatMap((s) => s.reseedLegs);
  const folds = answered.flatMap((s) => s.folds);
  const flights = answered.flatMap((s) => s.flights);
  const refuse = (): never => { throw new Error('the replay does not answer this call'); };
  const mounted: { orbital: string; seeds: MountSeed[] }[] = [];
  const keep = (wire: MountWire): MountWire => {
    if (wire.failed !== null) return wire;
    for (const ran of wire.seeds) {
      let entry = mounted.find((m) => m.orbital === ran.orbital);
      if (entry === undefined) {
        entry = { orbital: ran.orbital, seeds: [] };
        mounted.push(entry);
      }
      const event = ran.seed.event;
      if (event !== 'INIT' && event !== 'LOAD' && event !== '$MOUNT') throw new Error(`a mount seed ran ${event}, not a lifecycle event`);
      if (!entry.seeds.some((s) => s.trait === ran.seed.trait)) entry.seeds.push({ trait: ran.seed.trait, event });
    }
    return wire;
  };
  return {
    dispatch: () => JSON.stringify(take(dispatches, 'dispatch wires')),
    dispatchMount: () => JSON.stringify(keep(take(mounts, 'mount wires'))),
    statefulLeg: (legJson: string) => {
      const next = take(shaped, 'stateful legs');
      expect(JSON.parse(legJson)).toEqual(next.from);
      return JSON.stringify(next.to);
    },
    foldInOrder: () => JSON.stringify({ status: 'applied', fold: take(folds, 'folds') }),
    openFlight: () => take(flights, 'flights'),
    endFlight: () => true,
    nextFold: () => undefined,
    heldReleased: () => '[]',
    blobsReleased: () => '[]',
    mount: () => undefined,
    getState: () => '',
    dispatchMode: () => JSON.stringify('persistedAwaited'),
    hostDispatchMode: () => JSON.stringify('persistedAwaited'),
    registerLazy: refuse, leaveMount: refuse, installGpu: refuse, dispatchHeld: refuse, dropHeldPayload: refuse,
    // The transcription records the legs `remount` reseeds; the empty `$MOUNT` and the `$FRAMES` leg are the kernel's fixed shape.
    ...kernelPlans((seedsJson: string) => (seedsJson === '[]' ? JSON.stringify({ event: '', mount: [], framesProtocol: 2, clientId: CLIENT }) : JSON.stringify(take(reseeds, 'reseed legs'))), () => mounted),
    framesResync: () => undefined,
    deliverEmitToListeners: refuse, deliverOriginEmit: refuse, framesSince: refuse, restore: refuse, seedLocale: refuse,
    tick: refuse, frame: refuse, framePause: refuse, frameResume: refuse, tickCount: refuse,
    sessionTheme: () => undefined, sessionLocale: () => undefined, seedIdentity: () => false, sessionIdentity: () => undefined, traitConfig: refuse,
    setViewerLocale: refuse, setHostFansOut: refuse, setRecordEntityAfter: refuse, setHopEffects: refuse,
    setTraceOn: refuse, takeTrace: refuse, setTraceCost: refuse, takeTraceViews: refuse, setFrameEffectResults: refuse,
    bootMounts: refuse, routeMounts: refuse, pageCircuit: refuse, contractQuery: refuse,
    enter: refuse, leave: refuse, setTraitOnScreen: refuse, seed: refuse, free: refuse,
  };
}

/** The client the native replay plans for (exec_dist::client_leg_parity `CLIENT`): the kernel names it on every leg. */
const CLIENT = 'tab';

async function replay(steps: readonly ReplayStep[], carriesCircuitState: boolean): Promise<Sent[]> {
  const sent: Sent[] = [];
  const answers = steps.flatMap((s) => (s.kind === 'host' ? [] : s.answers));
  const transport: EventTransport = {
    register: async () => ({ success: true, carriesCircuitState }),
    unregister: async () => undefined,
    send: async (orbital, request) => {
      sent.push({ orbital, request });
      const answer = take(answers, 'host answers');
      if (answer === null) throw new SessionEndedError('the session was never set up: mount first');
      return answer;
    },
  };
  const client = createKernelClient({
    instance: Promise.resolve(replayKernel(steps)),
    store: createMemoryCircuitStore(),
    traitIndex: NO_CIRCUIT,
    transport,
    topology: Promise.resolve({ carriesCircuitState }),
  });
  for (const step of steps) {
    if (step.kind === 'mount') await client.dispatchMount(step.traits.map((trait): MountSeed => ({ trait, event: 'INIT' })));
    else if (step.kind === 'dispatch') await client.dispatch({ event: step.event, targetTrait: step.trait, ...(step.payload !== undefined ? { payload: step.payload } : {}) });
    else if (step.kind === 'push') await client.foldHostDispatch(step.request, step.response, step.orbital);
  }
  expect(answers).toEqual([]);
  return sent;
}

const recorded = (steps: readonly ReplayStep[]): Sent[] => steps.flatMap((s) => (s.kind === 'host' ? [] : s.sent));
const cases = Object.entries(readReplay());

describe('the web host posts the legs the native client kernel planned (exec_dist::client_leg_parity)', () => {
  it('replays at least one case', () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  for (const [name, topologies] of cases) {
    it(`${name}: to a host that carries the circuit state`, async () => {
      expect(await replay(topologies.carrying, true)).toEqual(recorded(topologies.carrying));
    });

    it(`${name}: to a host that holds the circuit state`, async () => {
      expect(await replay(topologies.stateful, false)).toEqual(recorded(topologies.stateful));
    });
  }

  it('control: a stateful host replay posted as to a carrying host differs where the kernel planned a stateful leg', async () => {
    const shop = cases.find(([name]) => name === 'shop-stateful-leg');
    if (shop === undefined) throw new Error('the replay has no shop-stateful-leg case');
    const steps = shop[1].stateful.filter((s) => s.kind === 'dispatch' && s.event === 'OPEN');
    expect(recorded(steps)).not.toEqual([]);
    await expect(replay(steps, true)).rejects.toThrow();
  });
});
