// G-ORBITAL-SHELL-TYPESCRIPT-154 (twin of the Rust host's G-STD-249 test, EXEC-INBOUND awaited answer, EXEC-TICK-1): a hook whose answer
// comes from a `[background]` tick that names its state (`every ... in waiting`) stays open while that tick is pending, and answers 200 once the tick ran.
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { EmittedEvent } from '@almadar/core';
import { KernelEngine } from '@almadar/shell-runtime';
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

type Settle = { emitted: readonly { event: string }[]; failure: string | undefined };

/** One wake that starts `ticks`; `settled` is what the host then hands the kernel. */
function oneWake(ticks: Record<string, Promise<EmittedEvent[]>>) {
  let driven = false;
  let told: (settle: Settle) => void = () => undefined;
  const settled = new Promise<Settle>((resolve) => { told = resolve; });
  const kernel: ClockKernel = {
    nextWakeInMs: () => (driven ? undefined : 0),
    driveDue: () => {
      driven = true;
      return { requests: { Main: Object.keys(ticks).map((event) => ({ event })) }, relayed: [], completions: [], nextWakeInMs: undefined };
    },
    inboundSettle: (emitted, _nowMs, failure) => { told({ emitted, failure }); },
  };
  const clock = new WakeClock(
    () => kernel,
    (_orbital, request) => ticks[request.event],
    () => undefined,
  );
  return { settled, clock };
}

describe('the Node host settles a wake once its ticks ended', () => {
  it('hands the kernel what the ended ticks emitted and why one failed', async () => {
    const later = new Promise<EmittedEvent[]>((resolve) => { setTimeout(() => resolve([{ event: 'FAST_DONE' }]), 20); });
    const broken = new Promise<EmittedEvent[]>((_resolve, reject) => { setTimeout(() => reject(new Error('tick broke')), 0); });
    // It may break before the wake that awaits it has fired.
    broken.catch(() => undefined);
    const { settled, clock } = oneWake({ BROKEN: broken, FAST: later });
    clock.arm();
    try {
      expect(await settled).toEqual({ emitted: [{ event: 'FAST_DONE' }], failure: 'tick broke' });
    } finally {
      clock.close();
    }
  }, 5_000);

  it('control: a wake with no tick due still settles', async () => {
    const { settled, clock } = oneWake({});
    clock.arm();
    try {
      expect(await settled).toEqual({ emitted: [], failure: undefined });
    } finally {
      clock.close();
    }
  }, 5_000);
});
