import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { perfGauge, addPerfSummarySink, type PerfSummary } from '../perf';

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
});
