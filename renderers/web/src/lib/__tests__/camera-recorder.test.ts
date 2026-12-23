import { Blob as WholeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JsonObject } from '@almadar/core';
import { cameraContracts } from '../camera-recorder';

const OPEN: JsonObject = { camera: 'MX Brio', microphone: 'fifine Microphone', width: 1920, height: 1080, frameRate: 30, voiceProcessing: false };
const ROLL: JsonObject = { type: 'video/mp4', bitsPerSecond: 1000, chunkMs: 500 };
const INPUTS = [
  { kind: 'videoinput', deviceId: 'cam-0', label: 'MacBook Pro Camera' },
  { kind: 'videoinput', deviceId: 'cam-1', label: 'MX Brio (046d:0944)' },
  { kind: 'audioinput', deviceId: 'mic-0', label: 'MX Brio (046d:0944)' },
  { kind: 'audioinput', deviceId: 'mic-1', label: 'fifine Microphone (3142:0c88)' },
];

class FakeRecorder extends EventTarget {
  static last: FakeRecorder;
  static isTypeSupported(type: string): boolean { return type === 'video/mp4'; }
  state = 'inactive';
  mimeType: string;
  constructor(_media: object, options: { mimeType: string }) { super(); this.mimeType = options.mimeType; FakeRecorder.last = this; }
  start(): void { this.state = 'recording'; }
  give(text: string): void { this.dispatchEvent(Object.assign(new Event('dataavailable'), { data: new Blob([text]) })); }
  stop(): void { this.state = 'inactive'; this.give('end'); this.dispatchEvent(new Event('stop')); }
}

let inputs = INPUTS;
let asks: MediaStreamConstraints[] = [];
let videoTrack: EventTarget & { stop: () => void };
let stopped = 0;

const ask = (contract: string, payload: JsonObject = {}): Promise<JsonObject> => cameraContracts[contract](payload);

beforeEach(() => {
  inputs = INPUTS;
  asks = [];
  stopped = 0;
  const track = () => Object.assign(new EventTarget(), { stop: () => { stopped += 1; }, getSettings: () => ({ width: 1920, height: 1080, frameRate: 30 }) });
  vi.stubGlobal('navigator', { mediaDevices: {
    enumerateDevices: async () => inputs,
    getUserMedia: async (constraints: MediaStreamConstraints) => {
      asks.push(constraints);
      const video = track();
      const audio = track();
      videoTrack = video;
      return { getTracks: () => [video, audio], getVideoTracks: () => [video], getAudioTracks: () => [audio] };
    },
  } });
  vi.stubGlobal('document', { createElement: () => ({ play: async () => undefined, srcObject: null, videoWidth: 1920, videoHeight: 1080 }) });
  vi.stubGlobal('Blob', WholeBlob);
  vi.stubGlobal('MediaRecorder', FakeRecorder);
});

afterEach(async () => { await ask('CameraClose'); vi.unstubAllGlobals(); });

describe('the camera contracts on the web', () => {
  it('opens exactly the named camera with the named microphone', async () => {
    expect(await ask('CameraOpen', OPEN)).toEqual({ width: 1920, height: 1080, frameRate: 30 });
    expect(asks).toEqual([{
      video: { deviceId: { exact: 'cam-1' }, width: 1920, height: 1080, frameRate: 30 },
      audio: { deviceId: { exact: 'mic-1' }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    }]);
  });

  it('answers not-found and opens nothing when the camera is missing', async () => {
    inputs = INPUTS.filter((d) => d.deviceId !== 'cam-1');
    await expect(ask('CameraOpen', OPEN)).rejects.toMatchObject({ kind: 'not-found', message: 'MX Brio is not connected' });
    expect(asks).toEqual([]);
  });

  it('hands over what was encoded since the last ask, once, and ends after the cut', async () => {
    await ask('CameraOpen', OPEN);
    await ask('CameraRoll', ROLL);
    FakeRecorder.last.give('one');
    FakeRecorder.last.give('two');
    expect(await ask('CameraTake')).toEqual({ data: btoa('onetwo'), ended: false });
    expect(await ask('CameraTake')).toEqual({ data: '', ended: false });
    expect(await ask('CameraCut')).toEqual({ cut: true });
    expect(await ask('CameraTake')).toEqual({ data: btoa('end'), ended: true });
  });

  it('records again after a take ended, and refuses a second recording while one runs', async () => {
    await ask('CameraOpen', OPEN);
    await ask('CameraRoll', ROLL);
    await expect(ask('CameraRoll', ROLL)).rejects.toMatchObject({ kind: 'invalid' });
    await ask('CameraCut');
    await ask('CameraTake');
    expect(await ask('CameraRoll', ROLL)).toEqual({ type: 'video/mp4' });
  });

  it('refuses a format the browser cannot record', async () => {
    await ask('CameraOpen', OPEN);
    await expect(ask('CameraRoll', { ...ROLL, type: 'video/none' })).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('says which device went away, and still hands over the take it holds', async () => {
    await ask('CameraOpen', OPEN);
    await ask('CameraRoll', ROLL);
    FakeRecorder.last.give('kept');
    videoTrack.dispatchEvent(new Event('ended'));
    await expect(ask('CameraFrame', { width: 640, quality: 0.7 })).rejects.toMatchObject({ kind: 'unavailable', message: 'MX Brio was disconnected' });
    expect(await ask('CameraTake')).toEqual({ data: btoa('kept'), ended: false });
  });

  it('closes both tracks, and closing nothing says so', async () => {
    await ask('CameraOpen', OPEN);
    expect(await ask('CameraClose')).toEqual({ closed: true });
    expect(stopped).toBe(2);
    expect(await ask('CameraClose')).toEqual({ closed: false });
  });
});
