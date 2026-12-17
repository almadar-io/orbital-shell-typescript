// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createMemoryCircuitStore } from '@almadar/shell-runtime/client/circuit-store';
import { createKernelClient } from '../src/lib/kernel-client';
import { NO_CIRCUIT } from '../src/lib/circuit-surface';
import type { KernelInstance } from '../src/lib/kernel-wire';

interface Ticks {
  count: number;
  frames: number;
}

function tickingKernel(ticks: Ticks, mountsTicks: number): KernelInstance {
  const refuse = (): never => { throw new Error('not used by this test'); };
  return {
    dispatch: refuse, installGpu: refuse, keepScenes: refuse, dispatchHeld: refuse, dropHeldPayload: refuse,
    dispatchMount: refuse, openFlight: refuse, foldInOrder: refuse, nextFold: () => undefined, endFlight: () => true, dispatchStages: () => undefined, heldReleased: () => '[]', blobsReleased: () => '[]', foldBase: refuse,
    statefulLeg: refuse, reseedLeg: refuse, mount: refuse,
    enter: () => { ticks.count = mountsTicks; return JSON.stringify({ seeds: [], left: [] }); },
    leave: refuse, leaveMount: refuse, registerLazy: refuse, deliverEmitToListeners: refuse, deliverOriginEmit: refuse,
    getState: () => 'idle', dispatchMode: () => JSON.stringify('hybridClientOnly'), hostDispatchMode: refuse,
    restore: refuse, framesSince: () => JSON.stringify({ from: 0, to: 0, ops: [] }), tick: refuse,
    frame: () => { ticks.frames += 1; return undefined; },
    framePause: () => undefined, frameResume: () => undefined, tickCount: () => ticks.count,
    sessionTheme: () => undefined, sessionLocale: () => undefined, seedLocale: () => false, seedIdentity: () => false, sessionIdentity: () => undefined, traitConfig: refuse, setViewerLocale: refuse, setHostFansOut: refuse, setRecordEntityAfter: refuse, setHopEffects: refuse, setTraceOn: () => undefined,
    takeTrace: () => '[]', setTraceCost: () => undefined, setTraceSteps: () => undefined, takeTraceViews: () => '[]', setFrameEffectResults: refuse, bootMounts: refuse, routeMounts: refuse, pageCircuit: refuse, contractQuery: refuse,
    setTraitOnScreen: refuse, seed: refuse, free: refuse,
  };
}

const settle = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise((done) => setTimeout(done, 0)); };

/** A frame scheduler the test steps by hand: `step()` runs every frame requested so far. */
function manualFrames(): { schedule: (callback: (nowMs: number) => void) => () => void; step: () => void } {
  let pending: Array<(nowMs: number) => void> = [];
  let now = 0;
  return {
    schedule: (callback) => { pending.push(callback); return () => { pending = pending.filter((c) => c !== callback); }; },
    step: () => { const due = pending; pending = []; now += 16; due.forEach((c) => c(now)); },
  };
}

describe('kernel client — the tick clock follows the ticks a page mounts', () => {
  it('a clock started before a page enters runs that page\'s ticks once it enters', async () => {
    const ticks: Ticks = { count: 0, frames: 0 };
    const client = createKernelClient({ instance: Promise.resolve(tickingKernel(ticks, 2)), store: createMemoryCircuitStore(), traitIndex: NO_CIRCUIT, topology: Promise.resolve({ carriesCircuitState: false }) });
    const frames = manualFrames();
    const stop = client.startFrames(() => undefined, frames.schedule);
    await settle();
    frames.step();
    expect(ticks.frames, 'no ticks are mounted yet, so no frame runs').toBe(0);
    await client.enter('/ar', 'StoryAR', ['StoryARSurface']);
    await settle();
    frames.step();
    await settle();
    expect(ticks.frames, 'the page that entered brought ticks, so the clock runs them').toBeGreaterThan(0);
    stop();
  });

  it('control: a clock started while ticks are mounted runs them without a page entering', async () => {
    const ticks: Ticks = { count: 1, frames: 0 };
    const client = createKernelClient({ instance: Promise.resolve(tickingKernel(ticks, 1)), store: createMemoryCircuitStore(), traitIndex: NO_CIRCUIT, topology: Promise.resolve({ carriesCircuitState: false }) });
    const frames = manualFrames();
    const stop = client.startFrames(() => undefined, frames.schedule);
    await settle();
    frames.step();
    await settle();
    expect(ticks.frames).toBeGreaterThan(0);
    stop();
  });

  it('control: a stopped clock stays stopped when a page enters', async () => {
    const ticks: Ticks = { count: 0, frames: 0 };
    const client = createKernelClient({ instance: Promise.resolve(tickingKernel(ticks, 2)), store: createMemoryCircuitStore(), traitIndex: NO_CIRCUIT, topology: Promise.resolve({ carriesCircuitState: false }) });
    const frames = manualFrames();
    const stop = client.startFrames(() => undefined, frames.schedule);
    await settle();
    stop();
    await client.enter('/ar', 'StoryAR', ['StoryARSurface']);
    await settle();
    frames.step();
    await settle();
    expect(ticks.frames).toBe(0);
  });
});
