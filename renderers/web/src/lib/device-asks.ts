import { HostAskError, type BeaconSent, type GeolocationFix, type GeolocationRequest } from '@almadar/shell-runtime/kernel/host';

const denied = (error: Error): HostAskError => new HostAskError(error.name === 'NotAllowedError' ? 'denied' : 'unavailable', error.message);

/** `browser/clipboard-read` on the web: the clipboard's text; a refused permission answers `denied`. */
export async function readClipboard(): Promise<string> {
  if (typeof navigator === 'undefined' || navigator.clipboard === undefined) throw new HostAskError('unavailable', 'this browser has no clipboard');
  return navigator.clipboard.readText().catch((error: Error) => { throw denied(error); });
}

/** `browser/clipboard-write` on the web. */
export async function writeClipboard(text: string): Promise<void> {
  if (typeof navigator === 'undefined' || navigator.clipboard === undefined) throw new HostAskError('unavailable', 'this browser has no clipboard');
  return navigator.clipboard.writeText(text).catch((error: Error) => { throw denied(error); });
}

/** `browser/geolocation-current` on the web: one position fix; a refused permission answers `denied`, a fix past its timeout `timeout`. */
export function currentPosition(request: GeolocationRequest): Promise<GeolocationFix> {
  if (typeof navigator === 'undefined' || navigator.geolocation === undefined) return Promise.reject(new HostAskError('unavailable', 'this browser has no geolocation'));
  const options: PositionOptions = { enableHighAccuracy: request.enableHighAccuracy };
  if (request.timeout !== null) options.timeout = request.timeout;
  if (request.maximumAge !== null) options.maximumAge = request.maximumAge;
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }),
      (error) => reject(new HostAskError(error.code === error.PERMISSION_DENIED ? 'denied' : error.code === error.TIMEOUT ? 'timeout' : 'unavailable', error.message)),
      options,
    );
  });
}

/** `browser/beacon` on the web: the beacon queue first, then one keepalive cors fetch whose status is read and whose body never is. */
export async function sendBeacon(url: string, text: string): Promise<BeaconSent> {
  const body = new Blob([text], { type: 'text/plain' });
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function' && navigator.sendBeacon(url, body)) return { via: 'queue', status: null };
  const response = await fetch(url, { method: 'POST', body, keepalive: true, mode: 'cors', credentials: 'omit' }).catch((error: Error) => { throw new HostAskError('io', error.message); });
  return { via: 'fetch', status: response.status };
}
