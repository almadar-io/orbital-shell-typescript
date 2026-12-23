import { describe, expect, it, vi } from 'vitest';
import type { EventPayload } from '@almadar/core';
import { answerHostAsk, registerHostSignOut, webHostActions } from '../host-actions';
import { answerAudioAsk } from '../audio-out';

describe('web host actions', () => {
  it('answers the audio asks on the shell audio, installed with no registration, and routes sign-out to what the shell installed', () => {
    expect(webHostActions.audio).toBe(answerAudioAsk);
    let signedOut = 0;
    const offSignOut = registerHostSignOut(() => { signedOut += 1; });
    void webHostActions.signOut?.();
    expect(signedOut).toBe(1);
    offSignOut();
    expect(webHostActions.signOut).toBeUndefined();
  });

  it('control: a stale cleanup does not remove a newer installation', () => {
    const first = registerHostSignOut(() => undefined);
    const second = (): void => undefined;
    const offSecond = registerHostSignOut(second);
    first();
    expect(webHostActions.signOut).toBe(second);
    offSecond();
  });

  it('answers OpenExternalUrl by whether a window opened, with the opener cut', async () => {
    const child: Window = Object.create(window);
    Object.defineProperty(child, 'opener', { value: window, writable: true });
    const open = vi.spyOn(window, 'open').mockReturnValueOnce(child).mockReturnValueOnce(null);
    const ask = webHostActions.contracts?.['OpenExternalUrl'];
    expect(await ask?.({ url: 'https://x.test' })).toEqual({ opened: true });
    expect(child.opener).toBeNull();
    expect(await ask?.({ url: 'https://x.test' })).toEqual({ opened: false });
    open.mockRestore();
  });
});

describe('a finished host ask is reported to the client kernel, which alone decides what it means', () => {
  it('reports a completed auth/sign-out as succeeded, after the installed sign-out ran', async () => {
    const order: string[] = [];
    const off = registerHostSignOut(() => { order.push('signed-out'); });
    await answerHostAsk('auth/sign-out', [], undefined, undefined, undefined, (op, succeeded) => { order.push(`${op}:${succeeded}`); });
    off();
    expect(order).toEqual(['signed-out', 'auth/sign-out:true']);
  });

  it('control: a sign-out that throws is reported as not succeeded', async () => {
    const reports: Array<[string, boolean]> = [];
    const off = registerHostSignOut(() => { throw new Error('provider down'); });
    await answerHostAsk('auth/sign-out', [], undefined, undefined, undefined, (op, succeeded) => { reports.push([op, succeeded]); });
    off();
    expect(reports).toEqual([['auth/sign-out', false]]);
  });

  it('control: a host with no sign-out installed reports not succeeded', async () => {
    const reports: Array<[string, boolean]> = [];
    await answerHostAsk('auth/sign-out', [], undefined, undefined, undefined, (op, succeeded) => { reports.push([op, succeeded]); });
    expect(reports).toEqual([['auth/sign-out', false]]);
  });
});

describe('os/audio-in on the web host: a microphone stream keyed by its call, answered on its success or failure route', () => {
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

  it('answers invalid when the call has no key or no onMessage route to stream frames to', async () => {
    const seen: { event: string; payload: EventPayload }[] = [];
    const dispatch = async (_trait: string, event: string, payload: EventPayload): Promise<void> => { seen.push({ event, payload }); };
    await answerHostAsk('os/audio-in', [], { trait: 'Mic', success: 'MIC_OPEN', failure: 'MIC_FAILED' }, dispatch);
    expect(seen).toEqual([{ event: 'MIC_FAILED', payload: { error: 'os/audio-in streams only with a key, an onMessage route and a dispatch', kind: 'invalid' } }]);
  });

  it('answers invalid when the ask omits sampleRate and channels, and opens nothing', async () => {
    const seen: { event: string; payload: EventPayload }[] = [];
    const dispatch = async (_trait: string, event: string, payload: EventPayload): Promise<void> => { seen.push({ event, payload }); };
    await answerHostAsk('os/audio-in', [{}], { trait: 'Mic', key: 'mic-bare', success: 'MIC_OPEN', failure: 'MIC_FAILED', onMessage: 'MIC_FRAME' }, dispatch);
    await settle();
    expect(seen).toEqual([{ event: 'MIC_FAILED', payload: { error: 'os/audio-in needs numeric sampleRate and channels', kind: 'invalid', key: 'mic-bare' } }]);
  });

  it('answers unavailable, under its key, where the host has no microphone input', async () => {
    const seen: { event: string; payload: EventPayload }[] = [];
    const dispatch = async (_trait: string, event: string, payload: EventPayload): Promise<void> => { seen.push({ event, payload }); };
    await answerHostAsk('os/audio-in', [{ sampleRate: 16000, channels: 1 }], { trait: 'Mic', key: 'mic', success: 'MIC_OPEN', failure: 'MIC_FAILED', onMessage: 'MIC_FRAME' }, dispatch);
    await settle();
    expect(seen).toEqual([{ event: 'MIC_FAILED', payload: { error: 'this browser has no microphone input', kind: 'unavailable', key: 'mic' } }]);
  });

  it('control: cancel-call of a key with no open microphone closes nothing and answers nothing', async () => {
    const seen: string[] = [];
    await answerHostAsk('cancel-call', ['mic'], undefined, async (_trait, event) => { seen.push(event); });
    expect(seen).toEqual([]);
  });
});

describe('os/video-decode and os/video-feed on the web host: a keyed decoder fed samples, frames back on its onMessage route', () => {
  const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
  const collect = (): { seen: { event: string; payload: EventPayload }[]; dispatch: (trait: string, event: string, payload: EventPayload) => Promise<void> } => {
    const seen: { event: string; payload: EventPayload }[] = [];
    return { seen, dispatch: async (_trait, event, payload) => { seen.push({ event, payload }); } };
  };
  const route = { trait: 'Clip', key: 'clip', success: 'DECODER_OPEN', failure: 'DECODER_FAILED', onMessage: 'VIDEO_FRAME' };

  it('answers invalid for a config that is not { codec, description, codedWidth, codedHeight }', async () => {
    const { seen, dispatch } = collect();
    await answerHostAsk('os/video-decode', [{ codec: 'avc1.42E01E' }], route, dispatch);
    expect(seen).toEqual([{ event: 'DECODER_FAILED', payload: { error: 'os/video-decode: config is { codec, description, codedWidth, codedHeight }', kind: 'invalid', key: 'clip' } }]);
  });

  it('answers unavailable where the host has no video decoder', async () => {
    const { seen, dispatch } = collect();
    await answerHostAsk('os/video-decode', [{ codec: 'avc1.42E01E', description: 'AQID', codedWidth: 64, codedHeight: 64 }], route, dispatch);
    await settle();
    expect(seen).toEqual([{ event: 'DECODER_FAILED', payload: { error: 'this browser has no video decoder', kind: 'unavailable', key: 'clip' } }]);
  });

  it('control: feeding a key with no open decoder answers invalid and decodes nothing', async () => {
    const { seen, dispatch } = collect();
    await answerHostAsk('os/video-feed', ['nope', { data: 'AQID', timestamp: 0, key: true }], { trait: 'Clip', success: 'FED', failure: 'FEED_FAILED' }, dispatch);
    expect(seen).toEqual([{ event: 'FEED_FAILED', payload: { error: 'os/video-feed: no video decoder is open under that key', kind: 'invalid' } }]);
  });
});

describe('a host answer is addressed to the asking row beside its payload, never inside it', () => {
  const feed = async (entityId: string | undefined): Promise<Array<[EventPayload, string | undefined]>> => {
    const seen: Array<[EventPayload, string | undefined]> = [];
    await answerHostAsk(
      'os/video-feed',
      ['nope', { data: 'AQID', timestamp: 0, key: true }],
      { trait: 'Clip', success: 'FED', failure: 'FEED_FAILED', ...(entityId === undefined ? {} : { entityId }) },
      async (_trait, _event, payload, row) => { seen.push([payload, row]); },
    );
    return seen;
  };
  const refused = { error: 'os/video-feed: no video decoder is open under that key', kind: 'invalid' };

  it('c68_a_host_answer_for_a_keyed_row_steps_that_row', async () => {
    expect(await feed('r1')).toStrictEqual([[refused, 'r1']]);
  });

  it('control_c68_a_host_answer_with_no_row_steps_the_default_row', async () => {
    expect(await feed(undefined)).toStrictEqual([[refused, undefined]]);
  });
});
