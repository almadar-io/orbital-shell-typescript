import { BoundedCache } from '../core/lib/boundedCache';
import { HostAskError, type AudioClockAnswer, type AudioScheduleCommand } from '@almadar/shell-runtime/kernel/host';

interface Voice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  gainValue: number;
  rateValue: number;
  ended: boolean;
}

let context: AudioContext | undefined;
export const AUDIO_BUFFER_LIMIT = 32;
export const AUDIO_ENDED_VOICE_LIMIT = 64;
const buffers = new BoundedCache<string, Promise<AudioBuffer>>(AUDIO_BUFFER_LIMIT);
const voices = new Map<string, Voice>();
let declared = new Set<string>();
let inflight = 0;
let tail: Promise<void> = Promise.resolve();

function audioContext(): AudioContext | undefined {
  if (context !== undefined) return context;
  if (typeof AudioContext === 'undefined') return undefined;
  context = new AudioContext();
  return context;
}

/** Drops the context, the decoded sources and the voices (test isolation and host teardown). */
export function resetAudioScheduler(): void {
  context = undefined;
  buffers.clear();
  voices.clear();
  declared = new Set<string>();
  inflight = 0;
  tail = Promise.resolve();
}

function load(ctx: AudioContext, source: string): Promise<AudioBuffer> {
  const cached = buffers.get(source);
  if (cached !== undefined) return cached;
  const pending = (async () => {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`audio/schedule: ${source} did not load (${response.status})`);
    return ctx.decodeAudioData(await response.arrayBuffer());
  })();
  buffers.set(source, pending);
  pending.catch(() => buffers.delete(source));
  return pending;
}

/** Past the declared bound, the oldest voices that already ended are released; a voice still playing is never dropped. */
function releaseEndedVoices(): void {
  const ended = [...voices].filter(([, voice]) => voice.ended);
  for (const [key] of ended.slice(0, Math.max(0, ended.length - AUDIO_ENDED_VOICE_LIMIT))) voices.delete(key);
}

function begin(ctx: AudioContext, buffer: AudioBuffer, spec: { key: string; at: number; offset: number; duration?: number; rate: number; gain: number }): void {
  const previous = voices.get(spec.key);
  if (previous !== undefined) previous.source.stop(spec.at);
  const source = ctx.createBufferSource();
  const gain = ctx.createGain();
  source.buffer = buffer;
  source.playbackRate.value = spec.rate;
  gain.gain.value = spec.gain;
  source.connect(gain);
  gain.connect(ctx.destination);
  const voice: Voice = { source, gain, gainValue: spec.gain, rateValue: spec.rate, ended: false };
  voices.set(spec.key, voice);
  source.onended = () => {
    voice.ended = true;
    releaseEndedVoices();
  };
  if (spec.duration !== undefined) source.start(spec.at, spec.offset, spec.duration);
  else source.start(spec.at, spec.offset);
}

async function execute(ctx: AudioContext, commands: readonly AudioScheduleCommand[]): Promise<void> {
  try {
    await ctx.resume();
    const decoded = new Map<string, AudioBuffer>();
    for (const command of commands) {
      if ('start' in command && !decoded.has(command.start.source)) decoded.set(command.start.source, await load(ctx, command.start.source));
    }
    for (const command of commands) {
      if ('start' in command) {
        const buffer = decoded.get(command.start.source);
        if (buffer === undefined) throw new HostAskError('unavailable', `audio/schedule: ${command.start.source} was not decoded`);
        begin(ctx, buffer, command.start);
        continue;
      }
      const key = 'stop' in command ? command.stop.key : command.ramp.key;
      const voice = voices.get(key);
      if (voice === undefined) throw new HostAskError('invalid', `audio/schedule: no voice named ${key} was started`);
      if ('stop' in command) {
        if (!voice.ended) voice.source.stop(command.stop.at);
        voices.delete(key);
        continue;
      }
      if (voice.ended) continue;
      const { param, value, at, endAt, curve } = command.ramp;
      const target = param === 'gain' ? voice.gain.gain : voice.source.playbackRate;
      target.setValueAtTime(param === 'gain' ? voice.gainValue : voice.rateValue, at);
      if (curve === 'linear') target.linearRampToValueAtTime(value, endAt);
      else target.exponentialRampToValueAtTime(value, endAt);
      if (param === 'gain') voice.gainValue = value;
      else voice.rateValue = value;
    }
  } catch (error) {
    if (error instanceof HostAskError) throw error;
    throw new HostAskError('unavailable', error instanceof Error ? error.message : String(error));
  }
}

/**
 * `audio/schedule`: plays exactly the declared commands on the audio-clock timeline; any command it cannot honour fails the ask before anything plays.
 * A command is checked against the voices the asks accepted before it will have started (their buffers may still be loading), and the asks run one after another in the order they were accepted.
 */
export async function scheduleAudio(commands: readonly AudioScheduleCommand[]): Promise<void> {
  const ctx = audioContext();
  if (ctx === undefined) throw new HostAskError('unavailable', 'audio/schedule: this environment has no AudioContext');
  const known = inflight === 0 ? new Set(voices.keys()) : new Set(declared);
  for (const command of commands) {
    if ('start' in command) known.add(command.start.key);
    else if ('stop' in command) {
      if (!known.has(command.stop.key)) throw new HostAskError('invalid', `audio/schedule: no voice named ${command.stop.key} was started`);
      known.delete(command.stop.key);
    } else if (!known.has(command.ramp.key)) throw new HostAskError('invalid', `audio/schedule: no voice named ${command.ramp.key} was started`);
  }
  declared = known;
  inflight += 1;
  const run = tail.then(() => execute(ctx, commands));
  tail = run.then(() => undefined, () => undefined);
  try {
    await run;
  } finally {
    inflight -= 1;
  }
}

/** `audio/clock`: the audio clock and the wall clock (epoch ms on `performance.timeOrigin + performance.now()`, the canvas clock), read at one instant. */
export async function readAudioClock(): Promise<AudioClockAnswer> {
  const ctx = audioContext();
  if (ctx === undefined) throw new HostAskError('unavailable', 'audio/clock: this environment has no AudioContext');
  if (typeof ctx.getOutputTimestamp === 'function') {
    const { contextTime, performanceTime } = ctx.getOutputTimestamp();
    if (contextTime !== undefined && performanceTime !== undefined) return { audio: contextTime, wall: performance.timeOrigin + performanceTime };
  }
  return { audio: ctx.currentTime, wall: performance.timeOrigin + performance.now() };
}
