import { HostAskError } from '@almadar/shell-runtime/kernel/host';

const PROBE: Record<'audioinput' | 'videoinput', MediaStreamConstraints> = { audioinput: { audio: true }, videoinput: { video: true } };

/** The id of the input of that kind named `device`; a browser may add the USB ids or the transport in brackets after the name. */
export async function namedInput(kind: 'audioinput' | 'videoinput', device: string): Promise<string> {
  let inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind);
  if (inputs.some((d) => d.label === '')) {
    // Names stay hidden until the person allows an input: ask once, close it at once, then read them.
    (await navigator.mediaDevices.getUserMedia(PROBE[kind])).getTracks().forEach((track) => track.stop());
    inputs = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === kind);
  }
  const found = inputs.find((d) => d.label === device || d.label.startsWith(`${device} (`));
  if (found === undefined) throw new HostAskError('not-found', `${device} is not connected`);
  return found.deviceId;
}

/** A `getUserMedia` refusal as a host ask's failure. */
export function mediaRefusal(error: Error | DOMException | string, unopened: string): HostAskError {
  if (error instanceof HostAskError) return error;
  const name = error instanceof DOMException ? error.name : '';
  return new HostAskError(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable', error instanceof Error ? error.message : unopened);
}

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
