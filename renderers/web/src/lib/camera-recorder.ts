import type { JsonObject } from '@almadar/core';
import { HostAskError, type KernelHostActions } from '@almadar/shell-runtime/kernel/host';

import { mediaRefusal, namedInput, toBase64 } from './media-input';

/** The one open camera: its stream, the element its picture is read from, and the recording running on it. */
interface OpenCamera {
  media: MediaStream;
  picture: HTMLVideoElement;
  /** Set once the camera or its microphone went away. */
  lost: string | undefined;
  recording: { recorder: MediaRecorder; encoded: Blob[]; stopped: boolean; ended: boolean } | undefined;
}

let camera: OpenCamera | undefined;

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

function opened(): OpenCamera {
  if (camera === undefined) throw new HostAskError('invalid', 'no camera is open');
  if (camera.lost !== undefined) throw new HostAskError('unavailable', camera.lost);
  return camera;
}

function close(): boolean {
  if (camera === undefined) return false;
  if (camera.recording !== undefined && !camera.recording.stopped) camera.recording.recorder.stop();
  camera.media.getTracks().forEach((track) => track.stop());
  camera.picture.srcObject = null;
  camera = undefined;
  return true;
}

/** The camera contracts of the generic `host/ask` (EXEC-DIST-13b): one camera with its microphone, its live picture, and a recording handed over as it is encoded. */
export const cameraContracts: NonNullable<KernelHostActions['contracts']> = {
  CameraOpen: async (payload) => {
    if (typeof navigator === 'undefined' || navigator.mediaDevices?.getUserMedia === undefined || typeof document === 'undefined') throw new HostAskError('unavailable', 'this browser has no camera input');
    if (camera !== undefined && camera.lost === undefined) throw new HostAskError('invalid', 'a camera is already open');
    close();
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
    const picture = document.createElement('video');
    picture.muted = true;
    picture.playsInline = true;
    picture.srcObject = media;
    const open: OpenCamera = { media, picture, lost: undefined, recording: undefined };
    camera = open;
    media.getVideoTracks().forEach((track) => track.addEventListener('ended', () => { open.lost = `${cameraName} was disconnected`; }));
    media.getAudioTracks().forEach((track) => track.addEventListener('ended', () => { open.lost = `${microphoneName} was disconnected`; }));
    try {
      await picture.play();
    } catch (error) {
      if (camera === open) close();
      throw mediaRefusal(error instanceof Error ? error : String(error), 'the camera picture could not be shown');
    }
    const given = media.getVideoTracks()[0]?.getSettings();
    return { width: given?.width ?? picture.videoWidth, height: given?.height ?? picture.videoHeight, frameRate: given?.frameRate ?? size.frameRate };
  },
  CameraFrame: async (payload) => {
    const { picture } = opened();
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
    const open = opened();
    if (open.recording !== undefined && !open.recording.ended) throw new HostAskError('invalid', 'the camera is already recording');
    const type = text(payload, 'type', 'CameraRoll');
    if (typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported(type)) throw new HostAskError('unavailable', `this browser cannot record ${type}`);
    const recorder = new MediaRecorder(open.media, { mimeType: type, videoBitsPerSecond: amount(payload, 'bitsPerSecond', 'CameraRoll') });
    const recording: NonNullable<OpenCamera['recording']> = { recorder, encoded: [], stopped: false, ended: false };
    recorder.addEventListener('dataavailable', (event) => { if (event.data.size > 0) recording.encoded.push(event.data); });
    recorder.addEventListener('stop', () => { recording.stopped = true; });
    open.recording = recording;
    recorder.start(amount(payload, 'chunkMs', 'CameraRoll'));
    return { type: recorder.mimeType };
  },
  CameraTake: async () => {
    // A recording whose camera went away still hands over what it holds.
    const recording = camera?.recording;
    if (recording === undefined) throw new HostAskError('invalid', 'the camera has no recording');
    const ended = recording.stopped;
    const encoded = recording.encoded;
    recording.encoded = [];
    recording.ended = ended;
    return { data: encoded.length === 0 ? '' : toBase64(new Uint8Array(await new Blob(encoded).arrayBuffer())), ended };
  },
  CameraCut: async () => {
    const recording = camera?.recording;
    if (recording === undefined || recording.stopped) return { cut: false };
    if (recording.recorder.state !== 'inactive') recording.recorder.stop();
    return { cut: true };
  },
  CameraClose: async () => ({ closed: close() }),
};
