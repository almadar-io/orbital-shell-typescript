/** Decoders for what the kernel hands back as JSON: the generated decoders of `@almadar/core/kernel-wire`, which throw naming the failing path. */
import {
  decodeEventRequest,
  decodeEventResponse,
  decodeFiredTick,
  decodeHeldGpuCompletion,
  decodeIoAnswerWire,
  decodeIoRequestWire,
  decodeLiveBroadcastItem,
  decodeNextWire,
  decodeResolveProgressWire,
  decodeServerProgressWire,
} from '@almadar/core/kernel-wire';
import type { EventRequest, EventResponse, JsonValue } from '@almadar/core';
import type { DeferredCallOutcome } from './host.js';
import type { FiredByOrbital, IoAnswerWire, NextWire, ResolveProgressWire, ServerProgressWire } from './wire.js';
import type { HeldGpuCompletion, LiveBroadcastItem } from '@almadar/core/kernel-wire';

export { decodeIoRequestWire as decodeRequest };

export function decodeProgress(json: string): ServerProgressWire {
  return decodeServerProgressWire(JSON.parse(json));
}

export function decodeResponse(json: string): EventResponse {
  return decodeEventResponse(JSON.parse(json));
}

export function decodeAnswer(json: string): IoAnswerWire {
  return decodeIoAnswerWire(JSON.parse(json));
}

export function decodeHeldCompletion(json: string): HeldGpuCompletion | null {
  const value: JsonValue = JSON.parse(json);
  return value === null ? null : decodeHeldGpuCompletion(value);
}

export function decodeNext(json: string): NextWire | null {
  const value: JsonValue = JSON.parse(json);
  return value === null ? null : decodeNextWire(value);
}

export function decodeResolveProgress(json: string): ResolveProgressWire {
  return decodeResolveProgressWire(JSON.parse(json));
}

/** The `{ orbital, request }` a deferred outcome starts. */
export function decodeOrbitalRequest(item: JsonValue, what: string): DeferredCallOutcome {
  const fields = item !== null && typeof item === 'object' && !Array.isArray(item) ? item : undefined;
  const request = fields?.['request'];
  const orbital = fields?.['orbital'];
  if (typeof orbital !== 'string' || request === undefined) throw new Error(`${what}: not { orbital, request }: ${JSON.stringify(item)}`);
  return { orbital, request: decodeEventRequest(request) };
}

/** One wake of the kernel's clock (`EmbeddedServer::wake`). */
export interface KernelWake {
  ticks: FiredByOrbital;
  relayed: LiveBroadcastItem[];
  /** The deferred calls a reply or a timeout released (EXEC-AGENT-1), each the request the host starts. */
  completions: DeferredCallOutcome[];
  nextWakeInMs: number | undefined;
}

export function decodeWake(json: string): KernelWake {
  const value: JsonValue = JSON.parse(json);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('wake: the kernel answered a non-object');
  const ticks = value['ticks'];
  if (ticks === null || ticks === undefined || typeof ticks !== 'object' || Array.isArray(ticks)) throw new Error('wake.ticks: the kernel answered a non-object');
  const byOrbital: FiredByOrbital = {};
  for (const [orbital, fired] of Object.entries(ticks)) {
    if (!Array.isArray(fired)) throw new Error(`wake.ticks: the kernel answered a non-list for orbital ${orbital}`);
    byOrbital[orbital] = fired.map(decodeFiredTick);
  }
  const relayed = value['relayed'];
  if (!Array.isArray(relayed)) throw new Error('wake.relayed: the kernel answered a non-list');
  const completions = value['completions'];
  if (!Array.isArray(completions)) throw new Error('wake.completions: the kernel answered a non-list');
  const next = value['nextWakeInMs'];
  if (next !== null && typeof next !== 'number') throw new Error('wake.nextWakeInMs: the kernel answered a non-number');
  return { ticks: byOrbital, relayed: relayed.map(decodeLiveBroadcastItem), completions: completions.map((item) => decodeOrbitalRequest(item, 'wake.completions')), nextWakeInMs: next ?? undefined };
}

/** One drive of the kernel's clock (`EmbeddedServer::drive_due`): what the host evaluates, and when to wake next. */
export interface KernelDrive {
  requests: Record<string, EventRequest[]>;
  relayed: LiveBroadcastItem[];
  completions: DeferredCallOutcome[];
  nextWakeInMs: number | undefined;
}

export function decodeDriveDue(json: string): KernelDrive {
  const value: JsonValue = JSON.parse(json);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('driveDue: the kernel answered a non-object');
  const requests = value['requests'];
  if (requests === null || requests === undefined || typeof requests !== 'object' || Array.isArray(requests)) throw new Error('driveDue.requests: the kernel answered a non-object');
  const byOrbital: Record<string, EventRequest[]> = {};
  for (const [orbital, list] of Object.entries(requests)) {
    if (!Array.isArray(list)) throw new Error(`driveDue.requests: the kernel answered a non-list for orbital ${orbital}`);
    byOrbital[orbital] = list.map((item) => decodeEventRequest(item));
  }
  const relayed = value['relayed'];
  if (!Array.isArray(relayed)) throw new Error('driveDue.relayed: the kernel answered a non-list');
  const completions = value['completions'];
  if (!Array.isArray(completions)) throw new Error('driveDue.completions: the kernel answered a non-list');
  const next = value['nextWakeInMs'];
  if (next !== null && typeof next !== 'number') throw new Error('driveDue.nextWakeInMs: the kernel answered a non-number');
  return { requests: byOrbital, relayed: relayed.map(decodeLiveBroadcastItem), completions: completions.map((item) => decodeOrbitalRequest(item, 'driveDue.completions')), nextWakeInMs: next ?? undefined };
}

/** One `[background]` tick waiting on the state its trait is in. */
export interface PendingBackgroundTick {
  trait: string;
  tick: string;
}

export function decodePendingBackgroundTicks(json: string): PendingBackgroundTick[] {
  const value: JsonValue = JSON.parse(json);
  if (!Array.isArray(value)) throw new Error('pendingBackgroundTicks: the kernel answered a non-list');
  return value.map((item) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) throw new Error('pendingBackgroundTicks: the kernel answered a non-object item');
    const trait = item['trait'];
    const tick = item['tick'];
    if (typeof trait !== 'string' || typeof tick !== 'string') throw new Error('pendingBackgroundTicks: an item lacks its trait or tick');
    return { trait, tick };
  });
}
