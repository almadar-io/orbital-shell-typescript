import type { JsonObject } from '@almadar/core';
import { HostAskError, type KernelHostActions } from '@almadar/shell-runtime/kernel/host';

import { mediaRefusal, namedInput, toBase64 } from './media-input';

/** One open picture (a camera, or an area of this page): its stream, the element it is read from, and the recording running on it. */
interface OpenCamera {
  media: MediaStream;
  picture: HTMLVideoElement;
  /** Set once the camera or its microphone went away. */
  lost: string | undefined;
  recording: { recorder: MediaRecorder; encoded: Blob; stopped: boolean; ended: boolean } | undefined;
}

const cameras = new Map<string, OpenCamera>();

/** Region Capture, which the DOM types do not carry yet. */
interface CroppableTrack extends MediaStreamTrack { cropTo(target: object): Promise<void> }
declare const CropTarget: { fromElement(element: Element): Promise<object> } | undefined;

const croppable = (track: MediaStreamTrack | undefined): track is CroppableTrack => track !== undefined && 'cropTo' in track;

function text(payload: JsonObject, field: string, contract: string): string {
  const value = payload[field];
  if (typeof value !== 'string') throw new HostAskError('invalid', `${contract} takes a text ${field}`);
  return value;
}

function amount(payload: JsonObject, field: string, contract: string): number {
  const value = payload[field];
  if (typeof value !== 'number') throw new HostAskError('invalid', `${contract} takes a number ${field}`);
  return value;
}

function opened(id: string): OpenCamera {
  const camera = cameras.get(id);
  if (camera === undefined) throw new HostAskError('invalid', `no camera ${id} is open`);
  if (camera.lost !== undefined) throw new HostAskError('unavailable', camera.lost);
  return camera;
}

function close(id: string): boolean {
  const camera = cameras.get(id);
  if (camera === undefined) return false;
  if (camera.recording !== undefined && !camera.recording.stopped) camera.recording.recorder.stop();
  camera.media.getTracks().forEach((track) => track.stop());
  camera.picture.srcObject = null;
  cameras.delete(id);
  return true;
}

function readyToOpen(id: string): void {
  const open = cameras.get(id);
  if (open !== undefined && open.lost === undefined) throw new HostAskError('invalid', `the camera ${id} is already open`);
  close(id);
}

/** Keeps the stream open under `id` and shows its picture; `names` says what went away when a track ends. */
async function show(id: string, media: MediaStream, names: { video: string; audio: string }, frameRate: number): Promise<{ width: number; height: number; frameRate: number }> {
  const picture = document.createElement('video');
  picture.muted = true;
  picture.playsInline = true;
  picture.srcObject = media;
  const open: OpenCamera = { media, picture, lost: undefined, recording: undefined };
  cameras.set(id, open);
  media.getVideoTracks().forEach((track) => track.addEventListener('ended', () => { open.lost = `${names.video} was disconnected`; }));
  media.getAudioTracks().forEach((track) => track.addEventListener('ended', () => { open.lost = `${names.audio} was disconnected`; }));
  try {
    await picture.play();
  } catch (error) {
    if (cameras.get(id) === open) close(id);
    throw mediaRefusal(error instanceof Error ? error : String(error), 'the camera picture could not be shown');
  }
  const given = media.getVideoTracks()[0]?.getSettings();
  return { width: given?.width ?? picture.videoWidth, height: given?.height ?? picture.videoHeight, frameRate: given?.frameRate ?? frameRate };
}

/** The camera contracts of the generic `host/ask` (EXEC-DIST-13b): a named camera with its microphone, or an area of this page, each under its own id, with its live picture and a recording handed over as it is encoded. */
export const cameraContracts: NonNullable<KernelHostActions['contracts']> = {
  CameraOpen: async (payload) => {
    if (typeof navigator === 'undefined' || navigator.mediaDevices?.getUserMedia === undefined || typeof document === 'undefined') throw new HostAskError('unavailable', 'this browser has no camera input');
    const id = text(payload, 'id', 'CameraOpen');
    readyToOpen(id);
    const cameraName = text(payload, 'camera', 'CameraOpen');
    const microphoneName = text(payload, 'microphone', 'CameraOpen');
    const processed = payload['voiceProcessing'] === true;
    const size = { width: amount(payload, 'width', 'CameraOpen'), height: amount(payload, 'height', 'CameraOpen'), frameRate: amount(payload, 'frameRate', 'CameraOpen') };
    let media: MediaStream;
    try {
      const cameraId = await namedInput('videoinput', cameraName);
      const microphoneId = await namedInput('audioinput', microphoneName);
      media = await navigator.mediaDevices.getUserMedia({
        video: { deviceId: { exact: cameraId }, width: size.width, height: size.height, frameRate: size.frameRate },
        audio: { deviceId: { exact: microphoneId }, echoCancellation: processed, noiseSuppression: processed, autoGainControl: processed },
      });
    } catch (error) {
      throw mediaRefusal(error instanceof Error ? error : String(error), 'the camera could not be opened');
    }
    return show(id, media, { video: cameraName, audio: microphoneName }, size.frameRate);
  },
  ScreenOpen: async (payload) => {
    if (typeof navigator === 'undefined' || navigator.mediaDevices?.getDisplayMedia === undefined || typeof document === 'undefined' || typeof CropTarget === 'undefined') throw new HostAskError('unavailable', 'this browser cannot film an area of the page');
    const id = text(payload, 'id', 'ScreenOpen');
    readyToOpen(id);
    const region = text(payload, 'region', 'ScreenOpen');
    const frameRate = amount(payload, 'frameRate', 'ScreenOpen');
    const area = [...document.querySelectorAll('[aria-label]')].find((element) => element.getAttribute('aria-label') === region);
    if (area === undefined) throw new HostAskError('not-found', `${region} is not on the page`);
    let media: MediaStream | undefined;
    try {
      const options: DisplayMediaStreamOptions & { preferCurrentTab: boolean; selfBrowserSurface: 'include' } = { video: { frameRate }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' };
      media = await navigator.mediaDevices.getDisplayMedia(options);
      const track = media.getVideoTracks()[0];
      if (!croppable(track)) throw new HostAskError('unavailable', 'choose this tab: only an area of this page can be filmed');
      await track.cropTo(await CropTarget.fromElement(area));
    } catch (error) {
      media?.getTracks().forEach((track) => track.stop());
      throw mediaRefusal(error instanceof Error ? error : String(error), 'the screen could not be filmed');
    }
    return show(id, media, { video: 'The screen', audio: 'The screen sound' }, frameRate);
  },
  CameraFrame: async (payload) => {
    const { picture } = opened(text(payload, 'id', 'CameraFrame'));
    const width = amount(payload, 'width', 'CameraFrame');
    if (picture.videoWidth === 0) throw new HostAskError('unavailable', 'the camera has no picture yet');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = Math.round((width * picture.videoHeight) / picture.videoWidth);
    const drawing = canvas.getContext('2d');
    if (drawing === null) throw new HostAskError('unavailable', 'this browser cannot draw the camera picture');
    drawing.drawImage(picture, 0, 0, canvas.width, canvas.height);
    return { image: canvas.toDataURL('image/jpeg', amount(payload, 'quality', 'CameraFrame')) };
  },
  CameraRoll: async (payload) => {
    const open = opened(text(payload, 'id', 'CameraRoll'));
    if (open.recording !== undefined && !open.recording.ended) throw new HostAskError('invalid', 'the camera is already recording');
    const type = text(payload, 'type', 'CameraRoll');
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported(type)) throw new HostAskError('unavailable', `this browser cannot record ${type}`);
    const recorder = new MediaRecorder(open.media, { mimeType: type, videoBitsPerSecond: amount(payload, 'bitsPerSecond', 'CameraRoll') });
    const recording: NonNullable<OpenCamera['recording']> = { recorder, encoded: new Blob(), stopped: false, ended: false };
    recorder.addEventListener('dataavailable', (event) => { recording.encoded = new Blob([recording.encoded, event.data]); });
    recorder.addEventListener('stop', () => { recording.stopped = true; });
    open.recording = recording;
    recorder.start(amount(payload, 'chunkMs', 'CameraRoll'));
    return { type: recorder.mimeType };
  },
  CameraTake: async (payload) => {
    const maxBytes = amount(payload, 'maxBytes', 'CameraTake');
    // A recording whose camera went away still hands over what it holds.
    const recording = cameras.get(text(payload, 'id', 'CameraTake'))?.recording;
    if (recording === undefined) throw new HostAskError('invalid', 'the camera has no recording');
    const piece = recording.encoded.slice(0, maxBytes);
    recording.encoded = recording.encoded.slice(maxBytes);
    recording.ended = recording.stopped && recording.encoded.size === 0;
    const { ended } = recording;
    return { data: toBase64(new Uint8Array(await piece.arrayBuffer())), ended };
  },
  CameraCut: async (payload) => {
    const recording = cameras.get(text(payload, 'id', 'CameraCut'))?.recording;
    if (recording === undefined || recording.stopped) return { cut: false };
    if (recording.recorder.state !== 'inactive') recording.recorder.stop();
    return { cut: true };
  },
  CameraClose: async (payload) => ({ closed: close(text(payload, 'id', 'CameraClose')) }),
};
