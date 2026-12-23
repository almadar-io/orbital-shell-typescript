import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openAudioIn } from '../audio-in';

interface FakeInput { kind: string; deviceId: string; label: string }
interface AudioAsk { deviceId?: { exact: string } }

const FIFINE: FakeInput = { kind: 'audioinput', deviceId: 'usb-1', label: 'fifine Microphone (3142:0c88)' };
const HEADSET: FakeInput = { kind: 'audioinput', deviceId: 'bt-1', label: 'WH-1000XM5 (Bluetooth)' };
const DEFAULT_ENTRY: FakeInput = { kind: 'audioinput', deviceId: 'default', label: 'Default - fifine Microphone (3142:0c88)' };

let inputs: FakeInput[] = [];
let permitted = true;
let asks: AudioAsk[] = [];
let tracks: EventTarget[] = [];
let stopped = 0;

beforeEach(() => {
  permitted = true;
  asks = [];
  tracks = [];
  stopped = 0;
  vi.stubGlobal('navigator', {
    mediaDevices: {
      enumerateDevices: async () => inputs.map((d) => (permitted ? d : { ...d, deviceId: '', label: '' })),
      getUserMedia: async ({ audio }: { audio: AudioAsk | true }) => {
        permitted = true;
        asks.push(audio === true ? {} : audio);
        const track = Object.assign(new EventTarget(), { stop: () => { stopped += 1; } });
        tracks.push(track);
        return { getTracks: () => [track], getAudioTracks: () => [track] };
      },
    },
  });
  vi.stubGlobal('AudioContext', class {
    sampleRate = 48000;
    audioWorklet = { addModule: async () => undefined };
    createMediaStreamSource() { return { connect: () => undefined, disconnect: () => undefined }; }
    async close() { return undefined; }
  });
  vi.stubGlobal('AudioWorkletNode', class { port = { onmessage: null }; disconnect() { return undefined; } });
  vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });
});

afterEach(() => { vi.unstubAllGlobals(); });

const open = (device?: string, onEnded: () => void = () => undefined) => openAudioIn({ sampleRate: 48000, channels: 1, ...(device === undefined ? {} : { device }) }, () => undefined, onEnded);

describe('os/audio-in with a named device', () => {
  it('opens exactly the named microphone, whatever the system default is', async () => {
    inputs = [DEFAULT_ENTRY, HEADSET, FIFINE];
    await open('fifine Microphone');
    expect(asks.map((a) => a.deviceId)).toEqual([{ exact: 'usb-1' }]);
  });

  it('answers not-found and opens nothing when the named microphone is missing', async () => {
    inputs = [HEADSET];
    await expect(open('fifine Microphone')).rejects.toMatchObject({ kind: 'not-found', message: 'fifine Microphone is not connected' });
    expect(asks).toEqual([]);
  });

  it('does not take a microphone whose name only contains the asked one', async () => {
    inputs = [{ kind: 'audioinput', deviceId: 'x', label: 'Virtual fifine Microphone' }];
    await expect(open('fifine Microphone')).rejects.toMatchObject({ kind: 'not-found' });
  });

  it('asks for permission once when the names are hidden, closes that stream, then opens the named one', async () => {
    permitted = false;
    inputs = [HEADSET, FIFINE];
    await open('fifine Microphone');
    expect(asks.map((a) => a.deviceId)).toEqual([undefined, { exact: 'usb-1' }]);
    expect(stopped).toBe(1);
  });

  it('control: with no named device the system default is asked for', async () => {
    inputs = [HEADSET];
    await open();
    expect(asks.map((a) => a.deviceId)).toEqual([undefined]);
  });

  it('reports an open microphone that is unplugged', async () => {
    inputs = [FIFINE];
    const ended = vi.fn();
    await open('fifine Microphone', ended);
    expect(ended).not.toHaveBeenCalled();
    tracks[0]?.dispatchEvent(new Event('ended'));
    expect(ended).toHaveBeenCalledTimes(1);
  });
});
