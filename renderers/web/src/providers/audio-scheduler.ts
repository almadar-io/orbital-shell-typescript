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
const tails = new Map<string, Promise<void>>();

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
  tails.clear();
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

function keyOf(command: AudioScheduleCommand): string {
  if ('start' in command) return command.start.key;
  return 'stop' in command ? command.stop.key : command.ramp.key;
}

/** Loads at once, then applies the ask after the earlier asks that name one of its keys. */
async function execute(ctx: AudioContext, commands: readonly AudioScheduleCommand[], before: readonly Promise<void>[]): Promise<void> {
  try {
    const resumed = ctx.resume();
    const sources = new Set(commands.flatMap((command) => ('start' in command ? [command.start.source] : [])));
    const loading = Promise.all([...sources].map(async (source): Promise<[string, AudioBuffer]> => [source, await load(ctx, source)]));
    await Promise.allSettled([resumed, loading, ...before]);
    await resumed;
    const decoded = new Map(await loading);
    for (const command of commands) {
      if ('start' in command) {
        const buffer = decoded.get(command.start.source);
        if (buffer === undefined) throw new HostAskError('unavailable', `audio/schedule: ${command.start.source} was not decoded`);
        begin(ctx, buffer, command.start);
        continue;
      }
      const key = keyOf(command);
      const voice = voices.get(key);
      if (voice === undefined) continue;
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

/** `audio/schedule`: plays exactly the declared commands on the audio-clock timeline, per key in the order they were asked; a stop or ramp for a key with no voice is a no-op. */
export async function scheduleAudio(commands: readonly AudioScheduleCommand[]): Promise<void> {
  const ctx = audioContext();
  if (ctx === undefined) throw new HostAskError('unavailable', 'audio/schedule: this environment has no AudioContext');
  const keys = new Set(commands.map(keyOf));
  const run = execute(ctx, commands, [...keys].flatMap((key) => tails.get(key) ?? []));
  const release = (): void => {
    for (const key of keys) if (tails.get(key) === tail) tails.delete(key);
  };
  const tail: Promise<void> = run.then(release, release);
  for (const key of keys) tails.set(key, tail);
  await run;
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
