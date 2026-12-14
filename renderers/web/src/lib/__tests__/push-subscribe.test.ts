import { afterEach, describe, expect, it, vi } from 'vitest';
import { HostAskError } from '@almadar/shell-runtime/kernel/host';
import { webPushSubscribe } from '../push-subscribe';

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
  throw new Error('the subscription was expected to refuse');
}

describe('browser/push-subscribe on the web', () => {
  it('reports unavailable in a browser with no Push API', async () => {
    vi.stubGlobal('PushManager', undefined);
    const error = await refusal(webPushSubscribe(''));
    expect(error.kind).toBe('unavailable');
  });

  it('reports denied when the user refuses notification permission, before touching the worker', async () => {
    const register = vi.fn();
    vi.stubGlobal('PushManager', class {});
    vi.stubGlobal('Notification', { requestPermission: async () => 'denied' });
    vi.stubGlobal('navigator', { serviceWorker: { register, ready: Promise.resolve({}) } });
    const error = await refusal(webPushSubscribe(''));
    expect(error.kind).toBe('denied');
    expect(register).not.toHaveBeenCalled();
  });
});
