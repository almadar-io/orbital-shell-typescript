import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { perfGauge, perfDispatchStages, addPerfSummarySink, type PerfSummary } from '../perf';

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
