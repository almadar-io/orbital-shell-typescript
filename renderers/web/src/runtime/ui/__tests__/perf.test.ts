import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { perfGauge, addPerfSummarySink, observeFrameStalls, perfDispatchStages, perfCanvasFrame, perfModeOf, type CanvasFrameSeen, type PerfSummary, type StallSources, type LongFrame } from '../perf';

describe('perf summary windows', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { __ALMADAR_PERF__?: boolean }).__ALMADAR_PERF__ = true;
  });
  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { __ALMADAR_PERF__?: boolean }).__ALMADAR_PERF__ = false;
  });

  it('hands a window with every phase and its exact percentiles to the sink', () => {
    const windows: PerfSummary[] = [];
    const remove = addPerfSummarySink((summary) => windows.push(summary));
    for (let i = 1; i <= 20; i++) perfGauge('canvas.render', i);
    perfGauge('kernel.dispatch', 3);
    vi.advanceTimersByTime(5000);
    remove();
    expect(windows).toHaveLength(1);
    const render = windows[0]?.rows.find((row) => row.name === 'canvas.render');
    expect(render).toEqual({ name: 'canvas.render', count: 20, totalMs: 210, p50Ms: 10, p95Ms: 19, maxMs: 20 });
    expect(windows[0]?.rows.map((row) => row.name)).toEqual(['canvas.render', 'kernel.dispatch']);
  });

  it('control: a window with nothing timed reaches no sink', () => {
    const windows: PerfSummary[] = [];
    perfGauge('canvas.frame', 1);
    vi.advanceTimersByTime(5000);
    const remove = addPerfSummarySink((summary) => windows.push(summary));
    vi.advanceTimersByTime(5000);
    remove();
    expect(windows).toHaveLength(0);
  });

  it('every sink gets the window, and a removed one gets no more', () => {
    const first: PerfSummary[] = [];
    const second: PerfSummary[] = [];
    const removeFirst = addPerfSummarySink((summary) => first.push(summary));
    const removeSecond = addPerfSummarySink((summary) => second.push(summary));
    perfGauge('frame.gap', 16);
    vi.advanceTimersByTime(5000);
    removeFirst();
    perfGauge('frame.gap', 16);
    vi.advanceTimersByTime(5000);
    removeSecond();
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(2);
  });

  it('P-086: the stages of a port answer land as the run, encode, read and answer-size rows', () => {
    const windows: PerfSummary[] = [];
    const remove = addPerfSummarySink((summary) => windows.push(summary));
    perfDispatchStages(JSON.stringify({ runNs: 2_000_000, encodeNs: 1_000_000, bytes: 2048, readNs: 500_000 }));
    vi.advanceTimersByTime(5000);
    remove();
    const total = (name: string) => windows[0]?.rows.find((row) => row.name === name)?.totalMs;
    expect([total('kernel.run'), total('kernel.encode'), total('kernel.read'), total('kernel.answerKB')]).toEqual([2, 1, 0.5, 2]);
  });

  it('control: a kernel without a meter adds no stage rows', () => {
    const windows: PerfSummary[] = [];
    const remove = addPerfSummarySink((summary) => windows.push(summary));
    perfDispatchStages(undefined);
    vi.advanceTimersByTime(5000);
    remove();
    expect(windows).toHaveLength(0);
  });
});

describe('frame stalls the page did not time', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { __ALMADAR_PERF__?: boolean }).__ALMADAR_PERF__ = true;
  });
  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { __ALMADAR_PERF__?: boolean }).__ALMADAR_PERF__ = false;
  });

  function windowRows(run: (sources: StallSourcesFake) => void): Map<string, number> {
    const windows: PerfSummary[] = [];
    const remove = addPerfSummarySink((summary) => windows.push(summary));
    const sources = new StallSourcesFake();
    const stop = observeFrameStalls(sources);
    run(sources);
    vi.advanceTimersByTime(5000);
    stop();
    remove();
    return new Map((windows[0]?.rows ?? []).map((row) => [row.name, row.maxMs]));
  }

  it('splits a long frame into its script, its rendering and the time nothing on the page accounts for', () => {
    const rows = windowRows((s) => s.frame({ startTime: 100, duration: 4000, renderStart: 3700, blockingDuration: 120, scripts: [{ duration: 60 }, { duration: 40 }] }));
    expect(rows.get('stall.frame')).toBe(4000);
    expect(rows.get('stall.script')).toBe(100);
    expect(rows.get('stall.render')).toBe(400);
    expect(rows.get('stall.unaccounted')).toBe(3500);
    expect(rows.get('stall.blocking')).toBe(120);
  });

  it('edge: a long frame that never reached rendering puts all of its non-script time as unaccounted', () => {
    const rows = windowRows((s) => s.frame({ startTime: 0, duration: 300, renderStart: 0, blockingDuration: 0, scripts: [{ duration: 50 }] }));
    expect(rows.get('stall.render')).toBe(0);
    expect(rows.get('stall.unaccounted')).toBe(250);
  });

  it('a page hidden and shown again reports how long it was hidden', () => {
    const rows = windowRows((s) => {
      s.visibility('hidden', 1000);
      s.visibility('visible', 7000);
    });
    expect(rows.get('page.hidden')).toBe(6000);
  });

  it('control: with no long frame and no hiding, the window carries no stall rows', () => {
    const rows = windowRows((s) => {
      perfGauge('canvas.frame', 1);
      s.visibility('visible', 50);
    });
    expect([...rows.keys()]).toEqual(['canvas.frame']);
  });

  it('control: after stopping, frames are no longer counted', () => {
    const windows: PerfSummary[] = [];
    const remove = addPerfSummarySink((summary) => windows.push(summary));
    const sources = new StallSourcesFake();
    observeFrameStalls(sources)();
    sources.frame({ startTime: 0, duration: 900, renderStart: 0, blockingDuration: 0, scripts: [] });
    vi.advanceTimersByTime(5000);
    remove();
    expect(windows).toHaveLength(0);
  });
});

class StallSourcesFake implements StallSources {
  private frames: ((entry: LongFrame) => void) | null = null;
  private shown: ((state: 'hidden' | 'visible', at: number) => void) | null = null;
  onLongFrame(listener: (entry: LongFrame) => void): () => void {
    this.frames = listener;
    return () => { this.frames = null; };
  }
  onVisibility(listener: (state: 'hidden' | 'visible', at: number) => void): () => void {
    this.shown = listener;
    return () => { this.shown = null; };
  }
  frame(entry: LongFrame): void {
    this.frames?.(entry);
  }
  visibility(state: 'hidden' | 'visible', at: number): void {
    this.shown?.(state, at);
  }
}

describe('a dispatch split into its kernel stages', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { __ALMADAR_PERF__?: boolean }).__ALMADAR_PERF__ = true;
  });
  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { __ALMADAR_PERF__?: boolean }).__ALMADAR_PERF__ = false;
  });

  function rowsAfter(stages: string | undefined): Map<string, number> {
    const windows: PerfSummary[] = [];
    const remove = addPerfSummarySink((summary) => windows.push(summary));
    perfGauge('kernel.dispatch', 9);
    perfDispatchStages(stages);
    vi.advanceTimersByTime(5000);
    remove();
    return new Map((windows[0]?.rows ?? []).map((row) => [row.name, row.maxMs]));
  }

  it('reports reading the host text, the kernel run and the answer encode in ms and the answer size in KB', () => {
    const rows = rowsAfter(JSON.stringify({ readNs: 500_000, runNs: 7_000_000, encodeNs: 1_500_000, bytes: 2048 }));
    expect(rows.get('kernel.read')).toBe(0.5);
    expect(rows.get('kernel.run')).toBe(7);
    expect(rows.get('kernel.encode')).toBe(1.5);
    expect(rows.get('kernel.answerKB')).toBe(2);
  });

  it('control: a kernel without a meter reports no stages', () => {
    const rows = rowsAfter(undefined);
    expect([...rows.keys()]).toEqual(['kernel.dispatch']);
  });
});

describe('canvas frame timings', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as { __ALMADAR_PERF__?: boolean }).__ALMADAR_PERF__ = true;
  });
  afterEach(() => {
    vi.useRealTimers();
    (globalThis as { __ALMADAR_PERF__?: boolean }).__ALMADAR_PERF__ = false;
  });

  function windowAfter(frames: Float64Array[]): { rows: Map<string, { count: number; maxMs: number }>; seen: CanvasFrameSeen } {
    const windows: PerfSummary[] = [];
    const remove = addPerfSummarySink((summary) => windows.push(summary));
    let seen: CanvasFrameSeen = { materials: 0, gpuDone: 0, targets: 0, pixels: 0 };
    for (const timings of frames) seen = perfCanvasFrame(timings, seen);
    vi.advanceTimersByTime(5000);
    remove();
    return { rows: new Map((windows[0]?.rows ?? []).map((row) => [row.name, { count: row.count, maxMs: row.maxMs }])), seen };
  }

  it('reports the texture wait, the encode, the GPU completion and the pipelines made since the last frame', () => {
    const { rows, seen } = windowAfter([Float64Array.of(2, 7, 1, 31, 3)]);
    expect(rows.get('canvas.acquire')).toEqual({ count: 1, maxMs: 2 });
    expect(rows.get('canvas.encode')).toEqual({ count: 1, maxMs: 7 });
    expect(rows.get('canvas.gpu')).toEqual({ count: 1, maxMs: 31 });
    expect(rows.get('canvas.materialsMade')).toEqual({ count: 1, maxMs: 3 });
    expect(seen).toEqual({ materials: 3, gpuDone: 1, targets: 0, pixels: 0 });
  });

  it('files a frame\'s GPU time under what that frame did: painted targets, new shaders, both or neither', () => {
    const { rows, seen } = windowAfter([
      Float64Array.of(1, 5, 1, 900, 0, 2, 3_000_000, 1),
      Float64Array.of(1, 5, 2, 1200, 4, 2, 3_000_000, 2),
      Float64Array.of(1, 5, 3, 1500, 6, 3, 4_000_000, 3),
    ]);
    expect(rows.get('canvas.gpu.targets')).toEqual({ count: 1, maxMs: 900 });
    expect(rows.get('canvas.gpu.shaders')).toEqual({ count: 1, maxMs: 1200 });
    expect(rows.get('canvas.gpu.both')).toEqual({ count: 1, maxMs: 1500 });
    expect(rows.get('canvas.targetsPainted')).toEqual({ count: 2, maxMs: 2 });
    expect(rows.get('canvas.targetMpx')).toEqual({ count: 2, maxMs: 3 });
    expect(seen).toEqual({ materials: 6, gpuDone: 3, targets: 3, pixels: 4_000_000 });
  });

  it('control: a frame that painted no target and made no shader is filed as plain', () => {
    const { rows } = windowAfter([Float64Array.of(1, 5, 1, 20, 0, 0, 0, 0)]);
    expect(rows.get('canvas.gpu.plain')).toEqual({ count: 1, maxMs: 20 });
    expect(rows.has('canvas.gpu.targets')).toBe(false);
    expect(rows.has('canvas.targetsPainted')).toBe(false);
  });

  it('control: a GPU completion already reported and no new pipeline are not counted again', () => {
    const { rows } = windowAfter([Float64Array.of(2, 7, 1, 31, 3), Float64Array.of(1, 4, 1, 31, 3)]);
    expect(rows.get('canvas.acquire')?.count).toBe(2);
    expect(rows.get('canvas.gpu')?.count).toBe(1);
    expect(rows.get('canvas.materialsMade')?.count).toBe(1);
  });
});

describe('the measuring mode a page was opened in', () => {
  it('?perf=1 measures host timings only', () => {
    expect(perfModeOf('?perf=1')).toEqual({ enabled: true, steps: false });
  });
  it('?perf=steps also asks for the kernel step table', () => {
    expect(perfModeOf('?perf=steps')).toEqual({ enabled: true, steps: true });
  });
  it('control: no perf parameter, or another value, measures nothing', () => {
    expect(perfModeOf('')).toEqual({ enabled: false, steps: false });
    expect(perfModeOf('?perf=0&x=1')).toEqual({ enabled: false, steps: false });
  });
});
