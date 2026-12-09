import { afterEach, describe, expect, it, vi } from 'vitest';
import { HostAskError } from '@almadar/shell-runtime/kernel/host';
import { captureCamera, scanCamera } from '../camera';

afterEach(() => {
  vi.unstubAllGlobals();
});

async function refusal(run: () => Promise<unknown>): Promise<HostAskError> {
  try {
    await run();
  } catch (error) {
    if (error instanceof HostAskError) return error;
    throw error;
  }
  throw new Error('the ask was expected to refuse');
}

interface FakeInput {
  type: string;
  accept: string;
  attributes: Record<string, string>;
  files: { item: (index: number) => File | null } | null;
  listeners: Record<string, () => void>;
  setAttribute: (name: string, value: string) => void;
  addEventListener: (name: string, listener: () => void) => void;
  click: () => void;
}

function stubCamera(outcome: 'photo' | 'dismissed' | 'empty'): FakeInput {
  const photo = new File(['x'], 'p.jpg', { type: 'image/jpeg' });
  const input: FakeInput = {
    type: '',
    accept: '',
    attributes: {},
    files: null,
    listeners: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    addEventListener(name, listener) {
      this.listeners[name] = listener;
    },
    click() {
      if (outcome === 'dismissed') this.listeners['cancel']?.();
      else {
        this.files = { item: () => (outcome === 'photo' ? photo : null) };
        this.listeners['change']?.();
      }
    },
  };
  vi.stubGlobal('document', { createElement: () => input });
  return input;
}

function stubImageReading(): void {
  class FakeReader {
    result: string | ArrayBuffer | null = null;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    readAsDataURL(): void {
      this.result = 'data:image/jpeg;base64,eA==';
      this.onload?.();
    }
  }
  class FakeImage {
    naturalWidth = 640;
    naturalHeight = 480;
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    set src(_value: string) {
      this.onload?.();
    }
  }
  vi.stubGlobal('FileReader', FakeReader);
  vi.stubGlobal('Image', FakeImage);
}

describe('browser/camera-capture on the web', () => {
  it('answers the photo as a data URL with its mime and size, asking the requested camera', async () => {
    const input = stubCamera('photo');
    stubImageReading();
    expect(await captureCamera({ facing: 'environment' })).toEqual({ dataUrl: 'data:image/jpeg;base64,eA==', mime: 'image/jpeg', width: 640, height: 480 });
    expect(input.attributes['capture']).toBe('environment');
    expect(input.accept).toBe('image/*');
  });

  it('answers cancelled when the viewer dismisses the camera', async () => {
    stubCamera('dismissed');
    expect((await refusal(() => captureCamera({ facing: 'user' }))).kind).toBe('cancelled');
  });

  it('control: a camera that returns no photo is cancelled, not an empty photo', async () => {
    stubCamera('empty');
    expect((await refusal(() => captureCamera({ facing: 'user' }))).kind).toBe('cancelled');
  });
});

describe('browser/scan-code on the web', () => {
  it('answers unavailable in a browser with no BarcodeDetector, before opening the camera', async () => {
    const input = stubCamera('photo');
    vi.stubGlobal('window', {});
    const error = await refusal(() => scanCamera({ facing: 'environment', formats: ['qr_code'] }));
    expect(error.kind).toBe('unavailable');
    expect(input.listeners['change']).toBeUndefined();
  });

  it('answers the first detected code with the formats it was given', async () => {
    stubCamera('photo');
    const formats: string[][] = [];
    class Detector {
      constructor(options: { formats: string[] }) {
        formats.push(options.formats);
      }
      async detect(): Promise<{ rawValue: string; format: string }[]> {
        return [{ rawValue: 'HELLO', format: 'qr_code' }];
      }
    }
    vi.stubGlobal('window', { BarcodeDetector: Detector });
    vi.stubGlobal('createImageBitmap', async () => ({}));
    expect(await scanCamera({ facing: 'environment', formats: ['qr_code'] })).toEqual({ text: 'HELLO', format: 'qr_code' });
    expect(formats).toEqual([['qr_code']]);
  });

  it('control: a photo with no code answers failed', async () => {
    stubCamera('photo');
    class Detector {
      async detect(): Promise<never[]> {
        return [];
      }
    }
    vi.stubGlobal('window', { BarcodeDetector: Detector });
    vi.stubGlobal('createImageBitmap', async () => ({}));
    expect((await refusal(() => scanCamera({ facing: 'user', formats: [] }))).kind).toBe('failed');
  });
});
