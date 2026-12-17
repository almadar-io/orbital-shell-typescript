/**
 * Renderer-agnostic perf instrumentation.
 *
 * Contains the timing ring + mark/measure primitives used by runtime-side
 * schema prep and other framework-free work. React-specific consumption hooks
 * stay in `@almadar/ui/lib/perf` and read this shared ring.
 *
 * Gated behind `createLogger('almadar:perf:canvas')` so production builds
 * (LOG_LEVEL >= WARN) skip the work.
 *
 * @packageDocumentation
 */

import { createLogger, isLogLevelEnabled } from '@almadar/logger';

export const PERF_NAMESPACE = 'almadar:perf:canvas';

const log = createLogger(PERF_NAMESPACE);

/**
 * Perf metadata values are local instrumentation scalars. There is no
 * corresponding @almadar/core concept, so this local fallback type replaces
 * the previous Record<string, unknown> while keeping the surface concrete.
 */
export type PerfDetailValue = string | number | boolean | null | undefined;

export interface PerfDetail {
  readonly [key: string]: PerfDetailValue;
}

export interface PerfEntry {
  readonly name: string;
  readonly durationMs: number;
  readonly ts: number;
  readonly detail?: Readonly<PerfDetail>;
}

const RING_SIZE = 50;
const ring: PerfEntry[] = [];
let writeIdx = 0;

const subscribers = new Set<() => void>();
let notifyScheduled = false;
let revision = 0;
let cachedSnapshot: readonly PerfEntry[] = [];
let cachedRevision = -1;

function scheduleNotify(): void {
  if (notifyScheduled) return;
  notifyScheduled = true;
  queueMicrotask(() => {
    notifyScheduled = false;
    revision++;
    for (const fn of subscribers) fn();
  });
}

function push(entry: PerfEntry): void {
  if (ring.length < RING_SIZE) {
    ring.push(entry);
  } else {
    ring[writeIdx] = entry;
  }
  writeIdx = (writeIdx + 1) % RING_SIZE;
  scheduleNotify();
}

/** The page's measuring mode from its query: `?perf=1` times the host, `?perf=steps` also traces each kernel step. */
export function perfModeOf(search: string): { enabled: boolean; steps: boolean } {
  const mode = new URLSearchParams(search).get('perf');
  return { enabled: mode === '1' || mode === 'steps', steps: mode === 'steps' };
}

// Read once, it never changes while the page lives.
const pageMode = perfModeOf(typeof location !== 'undefined' ? location.search : '');
const perfMode: boolean = pageMode.enabled;

/** The page asked for the kernel's per-step table as well (`?perf=steps`). */
export function perfStepsEnabled(): boolean {
  return pageMode.steps;
}

function isEnabled(): boolean {
  // Namespace gate (log config), the probe switch `__ALMADAR_PERF__` or the page's measuring mode — the
  // last two enable timing + aggregation WITHOUT the per-entry debug lines,
  // so a probe run doesn't recreate the console firehose it's measuring.
  return (
    perfMode ||
    isLogLevelEnabled('DEBUG', PERF_NAMESPACE) ||
    (globalThis as { __ALMADAR_PERF__?: boolean }).__ALMADAR_PERF__ === true
  );
}

/** True while phases are timed: a host reads it before doing work that only feeds the timing. */
export function perfEnabled(): boolean {
  return isEnabled();
}

/** Per-entry debug lines only when the namespace itself is enabled. */
function isVerbose(): boolean {
  return isLogLevelEnabled('DEBUG', PERF_NAMESPACE);
}

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/**
 * Start a phase. Returns an opaque token; pass to {@link perfEnd}.
 * Returns -1 when the namespace is gated off.
 */
export function perfStart(name: string): number {
  if (!isEnabled()) return -1;
  if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
    try { performance.mark(`${name}-start`); } catch { /* ignore */ }
  }
  return now();
}

export function perfEnd(name: string, startToken: number, detail?: PerfDetail): void {
  if (startToken < 0 || !isEnabled()) return;
  const endTs = now();
  const durationMs = endTs - startToken;
  if (typeof performance !== 'undefined' && typeof performance.measure === 'function') {
    try {
      performance.mark(`${name}-end`);
      performance.measure(name, `${name}-start`, `${name}-end`);
    } catch { /* ignore */ }
  }
  push({ name, durationMs, ts: endTs, detail });
  aggregate(name, durationMs);
  if (isVerbose()) log.debug(name, () => ({ durationMs, ...(detail ?? {}) }));
}

/** Synchronous wrapper that times a fn end-to-end. */
export function perfTime<T>(name: string, fn: () => T, detail?: PerfDetail): T {
  const t = perfStart(name);
  try {
    return fn();
  } finally {
    perfEnd(name, t, detail);
  }
}

/** Async wrapper — the tick/effect paths are async end-to-end. */
export async function perfTimeAsync<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
  const t = perfStart(name);
  try {
    return await fn();
  } finally {
    perfEnd(name, t);
  }
}

/** Record a non-duration scalar (queue depth, entries/pass) into the summary. */
export function perfGauge(name: string, value: number): void {
  if (!isEnabled()) return;
  aggregate(name, value);
}

// Aggregation: per-phase buckets dumped as one sorted `[PROFILE] summary`
// line 5s after a window's first sample (WARN so it survives quiet-by-default log configs — the
// probe is opt-in, so the line is signal, not noise).
interface PerfBucket {
  count: number;
  totalMs: number;
  maxMs: number;
  samples: number[];
}
const buckets = new Map<string, PerfBucket>();
let dumpTimer: ReturnType<typeof setTimeout> | null = null;
const SUMMARY_MS = 5000;
let windowStart = now();

/** One phase of a summary window: every sample of the window is kept, so the percentiles are exact. */
export interface PerfSummaryRow {
  readonly name: string;
  readonly count: number;
  readonly totalMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
}

export interface PerfSummary {
  readonly windowMs: number;
  readonly rows: readonly PerfSummaryRow[];
}

const summarySinks = new Set<(summary: PerfSummary) => void>();

/** Hands every summary window to `sink`, beside any other sink; returns the function that removes it. */
export function addPerfSummarySink(sink: (summary: PerfSummary) => void): () => void {
  summarySinks.add(sink);
  return () => {
    summarySinks.delete(sink);
  };
}

function aggregate(name: string, ms: number): void {
  const b = buckets.get(name);
  if (b) {
    b.count++;
    b.totalMs += ms;
    if (ms > b.maxMs) b.maxMs = ms;
    b.samples.push(ms);
  } else {
    buckets.set(name, { count: 1, totalMs: ms, maxMs: ms, samples: [ms] });
  }
  if (dumpTimer === null) {
    windowStart = now();
    dumpTimer = setTimeout(dumpSummary, SUMMARY_MS);
    if (typeof dumpTimer === 'object' && 'unref' in dumpTimer) dumpTimer.unref();
  }
}

function percentile(sorted: readonly number[], p: number): number {
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0;
}

function round2(ms: number): number {
  return Math.round(ms * 100) / 100;
}

function dumpSummary(): void {
  dumpTimer = null;
  const end = now();
  const windowMs = Math.round(end - windowStart);
  windowStart = end;
  if (buckets.size === 0) return;
  const rows: PerfSummaryRow[] = [...buckets.entries()]
    .map(([name, b]) => {
      const sorted = [...b.samples].sort((x, y) => x - y);
      return {
        name,
        count: b.count,
        totalMs: round2(b.totalMs),
        p50Ms: round2(percentile(sorted, 0.5)),
        p95Ms: round2(percentile(sorted, 0.95)),
        maxMs: round2(b.maxMs),
      };
    })
    .sort((a, b) => b.totalMs - a.totalMs);
  log.warn('[PROFILE] summary', { phases: JSON.stringify(rows) });
  buckets.clear();
  for (const sink of summarySinks) sink({ windowMs, rows });
}

/** Snapshot in insertion order (oldest first). Stable identity until next push. */
function getPerfSnapshot(): readonly PerfEntry[] {
  if (ring.length < RING_SIZE) return ring.slice();
  return [...ring.slice(writeIdx), ...ring.slice(0, writeIdx)];
}

function getSnapshot(): readonly PerfEntry[] {
  if (cachedRevision !== revision) {
    cachedSnapshot = getPerfSnapshot();
    cachedRevision = revision;
  }
  return cachedSnapshot;
}

function subscribe(fn: () => void): () => void {
  subscribers.add(fn);
  return () => { subscribers.delete(fn); };
}

/** Push a pre-computed entry (e.g. React.Profiler callback). */
export function pushPerfEntry(entry: PerfEntry): void {
  if (!isEnabled()) return;
  push(entry);
}

/** Clear the ring and notify subscribers. */
export function clearPerf(): void {
  ring.length = 0;
  writeIdx = 0;
  scheduleNotify();
}

/**
 * Primitives a renderer-specific hook (e.g. React's `useSyncExternalStore`)
 * uses to consume the perf ring.
 */
export const perfStore = {
  subscribe,
  getSnapshot,
};

/** One long animation frame as the browser reports it (`long-animation-frame`, 50 ms or more). */
export interface LongFrame {
  readonly startTime: number;
  readonly duration: number;
  readonly renderStart: number;
  readonly blockingDuration: number;
  readonly scripts: readonly { readonly duration: number }[];
}

/** Where stalls are read from: the browser's long frames and the page's visibility changes. */
export interface StallSources {
  onLongFrame(listener: (entry: LongFrame) => void): () => void;
  onVisibility(listener: (state: 'hidden' | 'visible', at: number) => void): () => void;
}

/** A `long-animation-frame` timing entry; the DOM lib does not type it yet. */
interface LongFrameEntry extends PerformanceEntry {
  readonly renderStart?: number;
  readonly blockingDuration?: number;
  readonly scripts?: readonly { readonly duration: number }[];
}

function isLongFrameEntry(entry: PerformanceEntry): entry is LongFrameEntry {
  return entry.entryType === 'long-animation-frame';
}

/** The browser's sources; a browser without long-animation-frame entries reports no frames. */
export function browserStallSources(): StallSources {
  return {
    onLongFrame(listener) {
      if (typeof PerformanceObserver === 'undefined' || !PerformanceObserver.supportedEntryTypes?.includes('long-animation-frame')) {
        return () => undefined;
      }
      const observer = new PerformanceObserver((list) => {
        for (const frame of list.getEntries()) {
          if (!isLongFrameEntry(frame)) continue;
          listener({
            startTime: frame.startTime,
            duration: frame.duration,
            renderStart: frame.renderStart ?? 0,
            blockingDuration: frame.blockingDuration ?? 0,
            scripts: frame.scripts ?? [],
          });
        }
      });
      observer.observe({ type: 'long-animation-frame', buffered: false });
      return () => observer.disconnect();
    },
    onVisibility(listener) {
      if (typeof document === 'undefined') return () => undefined;
      const changed = (): void => listener(document.visibilityState === 'hidden' ? 'hidden' : 'visible', now());
      document.addEventListener('visibilitychange', changed);
      return () => document.removeEventListener('visibilitychange', changed);
    },
  };
}

/**
 * While timing, reports each long frame split into script, rendering and the time no page work accounts for
 * (the GPU, the compositor, garbage collection), and how long the page was hidden; answers the function that stops.
 */
export function observeFrameStalls(sources: StallSources = browserStallSources()): () => void {
  let hiddenAt: number | null = null;
  const stopFrames = sources.onLongFrame((entry) => {
    const script = entry.scripts.reduce((sum, s) => sum + s.duration, 0);
    const render = entry.renderStart > 0 ? entry.startTime + entry.duration - entry.renderStart : 0;
    perfGauge('stall.frame', entry.duration);
    perfGauge('stall.script', script);
    perfGauge('stall.render', render);
    perfGauge('stall.unaccounted', Math.max(0, entry.duration - script - render));
    perfGauge('stall.blocking', entry.blockingDuration);
  });
  const stopVisibility = sources.onVisibility((state, at) => {
    if (state === 'hidden') {
      hiddenAt = at;
    } else if (hiddenAt !== null) {
      perfGauge('page.hidden', at - hiddenAt);
      hiddenAt = null;
    }
  });
  return () => {
    stopFrames();
    stopVisibility();
  };
}

let stallWatchers = 0;
let stopStallWatch: (() => void) | null = null;

/** One stall observer for the page however many hosts ask for it; answers the function that lets go of it. */
export function watchFrameStalls(): () => void {
  stallWatchers += 1;
  if (stopStallWatch === null) stopStallWatch = observeFrameStalls();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    stallWatchers -= 1;
    if (stallWatchers === 0 && stopStallWatch !== null) {
      stopStallWatch();
      stopStallWatch = null;
    }
  };
}

/** The kernel's stages of the last dispatch (`Kernel.dispatchStages`): its run, its answer encode and the answer's size. */
interface DispatchStages {
  readonly runNs: number;
  readonly encodeNs: number;
  readonly bytes: number;
  /** Reading what the host posted in since the last answer; absent from a direct dispatch. */
  readonly readNs?: number;
}

/** Record a dispatch's kernel stages as three aggregates; nothing when perf is off or the kernel has no meter. */
export function perfDispatchStages(stagesJson: string | undefined): void {
  if (stagesJson === undefined || !isEnabled()) return;
  const stages: DispatchStages = JSON.parse(stagesJson);
  aggregate('kernel.run', stages.runNs / 1e6);
  aggregate('kernel.encode', stages.encodeNs / 1e6);
  aggregate('kernel.answerKB', stages.bytes / 1024);
  if (stages.readNs !== undefined) aggregate('kernel.read', stages.readNs / 1e6);
}

/** What the last canvas frame reading already counted: pipelines made and GPU completions seen. */
export interface CanvasFrameSeen {
  materials: number;
  gpuDone: number;
  targets: number;
  pixels: number;
}

const GPU_KIND = ['canvas.gpu.plain', 'canvas.gpu.targets', 'canvas.gpu.shaders', 'canvas.gpu.both'] as const;

/** Gauges one canvas frame's timings, `[acquireMs, encodeMs, gpuDoneCount, lastGpuMs, materialsMade]`, counting a GPU completion and new pipelines once. */
export function perfCanvasFrame(timings: Float64Array, seen: CanvasFrameSeen): CanvasFrameSeen {
  if (!isEnabled()) return seen;
  const [acquire = 0, encode = 0, gpuDone = 0, gpuMs = 0, materials = 0, targets = 0, pixels = 0, gpuKind = 0] = timings;
  aggregate('canvas.acquire', acquire);
  aggregate('canvas.encode', encode);
  if (gpuDone > seen.gpuDone) {
    aggregate('canvas.gpu', gpuMs);
    aggregate(GPU_KIND[gpuKind] ?? 'canvas.gpu.plain', gpuMs);
  }
  if (materials > seen.materials) aggregate('canvas.materialsMade', materials - seen.materials);
  if (targets > seen.targets) {
    aggregate('canvas.targetsPainted', targets - seen.targets);
    aggregate('canvas.targetMpx', (pixels - seen.pixels) / 1_000_000);
  }
  return {
    materials: Math.max(materials, seen.materials),
    gpuDone: Math.max(gpuDone, seen.gpuDone),
    targets: Math.max(targets, seen.targets),
    pixels: Math.max(pixels, seen.pixels),
  };
}
