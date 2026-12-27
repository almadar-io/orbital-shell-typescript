// EXEC-DIST-9: the client kernel is told whether the page is out of sight, or going for good.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMemoryCircuitStore } from '../src/index.js';
import { createKernelClient } from '../src/lib/kernel-client';
import { recordingKernel } from './ui/helpers/recording-kernel';

class FakeDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  show(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

class FakeWindow extends EventTarget {
  hide(persisted: boolean): void {
    this.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));
  }
}

async function openedPage() {
  const doc = new FakeDocument();
  const page = new FakeWindow();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', page);
  const posted: string[] = [];
  const { kernel } = recordingKernel((message) => { posted.push(message); return []; });
  createKernelClient({
    instance: Promise.resolve(kernel),
    store: createMemoryCircuitStore([]),
    registered: () => new Promise(() => undefined),
    clientId: 'test',
  }).open({ kind: 'location', path: '/notes' });
  await vi.waitFor(() => expect(posted.some((message) => message.includes('"location"'))).toBe(true));
  const presence = (): object[] => posted.map((message) => JSON.parse(message)).filter((message) => message.kind === 'presence');
  return { doc, page, presence };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the presence a client kernel hears', () => {
  it('a visible page closed is leaving; what follows is the kernel\'s to judge', async () => {
    const { doc, page, presence } = await openedPage();
    page.hide(false);
    expect(presence()).toEqual([{ kind: 'presence', away: true, leaving: true }]);
  });

  it('a hidden page closed is leaving', async () => {
    const { doc, page, presence } = await openedPage();
    doc.show('hidden');
    page.hide(false);
    expect(presence()).toEqual([{ kind: 'presence', away: true, leaving: false }, { kind: 'presence', away: true, leaving: true }]);
  });

  it('control: a page kept to come back is only away', async () => {
    const { doc, page, presence } = await openedPage();
    page.hide(true);
    doc.show('hidden');
    expect(presence()).toEqual([{ kind: 'presence', away: true, leaving: false }]);
  });
});
