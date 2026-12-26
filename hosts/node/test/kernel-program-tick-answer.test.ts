// G-ORBITAL-SHELL-TYPESCRIPT-154 (twin of the Rust host's G-STD-249 test, EXEC-INBOUND awaited answer, EXEC-TICK-1): a hook whose answer
// comes from a `[background]` tick that names its state (`every ... in waiting`) stays open while that tick is pending, and answers 200 once the tick ran.
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { EmittedEvent, InboundAnswer } from '@almadar/core';
import { InboundWaits, KernelEngine } from '@almadar/shell-runtime';
import { KernelProgram, resolveProgramFile, type KernelProgramOptions } from '../src/index.js';
import { OrbitalServerRuntime } from '../src/runtime/OrbitalServerRuntime.js';
import { WakeClock } from '../src/wake-clock.js';
import { describeWithMemoryKernel, memoryKernel, nativeMemory } from './runtime-parity/helpers/native-memory.js';

const program = fileURLToPath(new URL('./fixtures/tick-answer/tick-answer.lolo', import.meta.url));
const options: KernelProgramOptions = { languageFrom: fileURLToPath(new URL('..', import.meta.url)), halves: 'whole' };

describe('the Node host after close', () => {
  it('clockMoved after close arms nothing', async () => {
    const open = vi.spyOn(KernelEngine, 'open');
    const nextWake = vi.spyOn(KernelEngine.prototype, 'nextWakeInMs');
    try {
      const p = await KernelProgram.open(await resolveProgramFile(program, process.cwd()), options);
      const ports = open.mock.calls[0]?.[2];
      if (ports === undefined) throw new Error('KernelProgram opened no engine');
      p.close();
      nextWake.mockClear();
      ports.clockMoved();
      expect(nextWake).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
      nextWake.mockRestore();
    }
  }, 20_000);
});

describe('the Node host and a hook answered by a background tick', () => {
  it('holds the delivery open until the tick that names its state answers it', async () => {
    const p = await KernelProgram.open(await resolveProgramFile(program, process.cwd()), options);
    try {
      expect(await p.deliverInbound('tick-echo', { headers: {}, rawBody: '{}' })).toEqual({ status: 200, body: '{"ticked":true}' });
    } finally {
      p.close();
    }
  }, 20_000);
});

describe('the Node host and two hooks open on the one wake timer', () => {
  it('answers both concurrent deliveries from the kernel-held settle, the host sleeping on no timer of its own', async () => {
    const p = await KernelProgram.open(await resolveProgramFile(program, process.cwd()), options);
    try {
      const answers = await Promise.all([
        p.deliverInbound('tick-echo', { headers: {}, rawBody: '{}' }),
        p.deliverInbound('tick-echo', { headers: {}, rawBody: '{}' }),
      ]);
      expect(answers).toEqual([{ status: 200, body: '{"ticked":true}' }, { status: 200, body: '{"ticked":true}' }]);
    } finally {
      p.close();
    }
  }, 20_000);
});

describeWithMemoryKernel('OrbitalServerRuntime.deliverInbound with a state-scoped background tick', () => {
  it('answers like KernelProgram: the same kernel path holds the delivery open and the one wake timer settles it', async () => {
    const runtime = new OrbitalServerRuntime({ kernel: await memoryKernel(), persistence: await nativeMemory(), debug: false });
    await runtime.register(await resolveProgramFile(program, process.cwd()));
    expect(await runtime.deliverInbound('tick-echo', { headers: {}, rawBody: '{}' })).toEqual({ status: 200, body: '{"ticked":true}' });
  }, 20_000);
});

describe('the Node host and a hook with only a tick that names no state', () => {
  it('does not wait on the perpetual tick: the delivery ends once no state-scoped tick is pending', async () => {
    const unscoped = fileURLToPath(new URL('./fixtures/tick-unscoped/tick-unscoped.lolo', import.meta.url));
    const p = await KernelProgram.open(await resolveProgramFile(unscoped, process.cwd()), options);
    try {
      const started = Date.now();
      const answer = await p.deliverInbound('tick-echo', { headers: {}, rawBody: '{}' });
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(answer.status).not.toBe(200);
    } finally {
      p.close();
    }
  }, 20_000);
});

type ClockKernel = Pick<KernelEngine, 'nextWakeInMs' | 'driveDue' | 'inboundSettle'>;

/** One wake that starts `ticks`, over a kernel holding delivery `n` for `answers[n]`; with no tick pending it closes the rest unanswered. */
function oneWake(answers: Record<number, string>, ticks: Record<string, Promise<EmittedEvent[]>>, tickPending: boolean) {
  const open = new Map(Object.entries(answers).map(([id, event]) => [Number(id), event]));
  let driven = false;
  const kernel: ClockKernel = {
    nextWakeInMs: () => (driven ? undefined : 0),
    driveDue: () => {
      driven = true;
      return { requests: { Main: Object.keys(ticks).map((event) => ({ event })) }, relayed: [], completions: [], nextWakeInMs: undefined };
    },
    inboundSettle: (emitted, _nowMs, failure) => {
      const settled: { id: number; answer: InboundAnswer }[] = [];
      for (const [id, event] of open) {
        if (emitted.some((e) => e.event === event)) settled.push({ id, answer: { status: 200, body: event } });
        else if (!tickPending) settled.push({ id, answer: failure === undefined ? { status: 504, body: 'unanswered' } : { status: 500, body: failure } });
      }
      for (const { id } of settled) open.delete(id);
      return settled;
    },
  };
  const waits = new InboundWaits(() => undefined);
  const clock = new WakeClock(
    () => kernel,
    (_orbital, request) => ticks[request.event],
    () => undefined,
    waits,
  );
  return { waits, clock };
}

describe('the Node host settles a wake once its ticks ended', () => {
  it('a failing tick leaves the delivery another tick answers, and fails the one left open', async () => {
    const later = new Promise<EmittedEvent[]>((resolve) => { setTimeout(() => resolve([{ event: 'FAST_DONE' }]), 20); });
    const broken = new Promise<EmittedEvent[]>((_resolve, reject) => { setTimeout(() => reject(new Error('tick broke')), 0); });
    // It may break before the wake that awaits it has fired.
    broken.catch(() => undefined);
    const { waits, clock } = oneWake({ 1: 'FAST_DONE', 2: 'BROKEN_DONE' }, { BROKEN: broken, FAST: later }, false);
    const fast = waits.wait(1);
    const failed = waits.wait(2);
    clock.arm();
    try {
      expect(await fast).toEqual({ status: 200, body: 'FAST_DONE' });
      expect(await failed).toEqual({ status: 500, body: 'tick broke' });
    } finally {
      clock.close();
    }
  }, 5_000);

  it('control: a wake with no tick due still settles, so a delivery no tick answers ends unanswered', async () => {
    const { waits, clock } = oneWake({ 1: 'NEVER' }, {}, false);
    const held = waits.wait(1);
    clock.arm();
    try {
      expect(await held).toEqual({ status: 504, body: 'unanswered' });
    } finally {
      clock.close();
    }
  }, 5_000);
});
