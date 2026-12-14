import { HostAskError, type CameraCaptureRequest, type CameraPhoto, type CodeScanRequest, type ScannedCode } from '@almadar/shell-runtime/kernel/host';

/** The part of the browser's `BarcodeDetector` this host uses. */
interface DetectedBarcode {
  rawValue: string;
  format: string;
}

interface BarcodeDetectorInstance {
  detect(image: ImageBitmapSource): Promise<readonly DetectedBarcode[]>;
}

interface BarcodeDetectorConstructor {
  new (options: { formats: string[] }): BarcodeDetectorInstance;
}

declare global {
  interface Window {
    BarcodeDetector?: BarcodeDetectorConstructor;
  }
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new HostAskError('failed', 'the photo could not be read')));
    reader.onerror = () => reject(new HostAskError('failed', 'the photo could not be read'));
    reader.readAsDataURL(file);
  });
}

function measure(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new HostAskError('failed', 'the photo is not an image'));
    image.src = dataUrl;
  });
}

/** One photo from the system camera through a detached file input; closing the camera answers `cancelled`. */
function takePhoto(facing: CameraCaptureRequest['facing']): Promise<File> {
  if (typeof document === 'undefined') return Promise.reject(new HostAskError('unavailable', 'this host has no document to open a camera from'));
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.setAttribute('capture', facing);
  return new Promise((resolve, reject) => {
    input.addEventListener('cancel', () => reject(new HostAskError('cancelled', 'the camera was closed')), { once: true });
    input.addEventListener('change', () => {
      const file = input.files?.item(0);
      if (file === null || file === undefined) return reject(new HostAskError('cancelled', 'no photo was taken'));
      resolve(file);
    }, { once: true });
    input.click();
  });
}

/** `browser/camera-capture` on the web: one photo from the system camera as a data URL with its size. */
export async function captureCamera(request: CameraCaptureRequest): Promise<CameraPhoto> {
  const file = await takePhoto(request.facing);
  const dataUrl = await readAsDataUrl(file);
  const { width, height } = await measure(dataUrl);
  return { dataUrl, mime: file.type, width, height };
}

/** `browser/scan-code` on the web: one photo from the camera read by `BarcodeDetector`; a browser without it answers `unavailable`, a photo with no code `failed`. */
export async function scanCamera(request: CodeScanRequest): Promise<ScannedCode> {
  const Detector = typeof window === 'undefined' ? undefined : window.BarcodeDetector;
  if (Detector === undefined) throw new HostAskError('unavailable', 'this browser has no barcode detector');
  const file = await takePhoto(request.facing);
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new HostAskError('failed', 'the photo could not be decoded');
  });
  const found = await new Detector({ formats: [...request.formats] }).detect(bitmap);
  const [first] = found;
  if (first === undefined) throw new HostAskError('failed', 'no code was found in the photo');
  return { text: first.rawValue, format: first.format };
}
