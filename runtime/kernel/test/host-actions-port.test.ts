import { describe, expect, it, vi } from 'vitest';
import { answerRequest, consentFromRedirect, HostAskError, parseAudioScheduleCommands, parseConsentRequest, parseSignInRequest, performHostAnswer, performHostAsk, type HostAudioAsk, type KernelHostPorts } from '../src/kernel/host.js';
import { InFlightCalls } from '../src/effects/in-flight-calls.js';
import { installKernelEvaluator, lazyKernelExports, type JsonValue } from '@almadar/core';

/** The kernel's `readPickedFile`, scripted; every other member would load a kernel and throws. */
const pickedReads: { args: string; answer: string } = { args: '', answer: '' };
installKernelEvaluator({
  ...lazyKernelExports(() => { throw new Error('stub kernel module: only readPickedFile is expected'); }),
  readPickedFile: (argsJson) => {
    pickedReads.args = argsJson;
    return pickedReads.answer;
  },
});

function ports(hostActions?: KernelHostPorts['hostActions']): KernelHostPorts {
  return {
    persistence: {
      create: async () => { throw new Error('unexpected store call'); },
      update: async () => { throw new Error('unexpected store call'); },
      delete: async () => { throw new Error('unexpected store call'); },
      getById: async () => { throw new Error('unexpected store call'); },
      list: async () => { throw new Error('unexpected store call'); },
    },
    callService: async () => null,
    programEffect: () => undefined,
    inFlightCalls: new InFlightCalls(),
    servicePorts: () => { throw new Error('unexpected service call'); },
    deliverLive: () => undefined,
    deferCallOutcome: () => undefined,
    clockMoved: vi.fn(),
    ...(hostActions !== undefined ? { hostActions } : {}),
  };
}

const scope = { orbital: 'Main' };
const step = { key: 'footstep', source: '/sfx/step-2.ogg', volume: 0.8, loop: false, poolSize: 3, fadeMs: 0 };
const theme = { key: 'theme', source: '/music/theme.ogg', volume: 0.6, loop: true, poolSize: 1, fadeMs: 1500 };
const ask = (op: string, args: JsonValue[] = []) => ({ kind: 'substrate' as const, op, args, key: undefined, site: undefined });
const ok = { kind: 'substrate', result: { ok: null } };

describe('renderer-neutral audio and sign-out asks (twin of the Rust substrate-ask test)', () => {
  it('hands each audio ask to the host with the resolved play, the key or the fade length', async () => {
    const seen: HostAudioAsk[] = [];
    const host = ports({ audio: (a) => { seen.push(a); } });
    const asks: Array<[string, JsonValue[]]> = [['audio/play-sound', [step]], ['audio/stop-sound', ['footstep']], ['audio/stop-sound', []], ['audio/change-music', [theme]], ['audio/stop-music', [800]]];
    for (const [op, args] of asks) {
      expect(await answerRequest(host, ask(op, args), scope)).toEqual(ok);
    }
    expect(seen).toEqual([
      { op: 'audio/play-sound', play: step },
      { op: 'audio/stop-sound', key: 'footstep' },
      { op: 'audio/stop-sound', key: undefined },
      { op: 'audio/change-music', play: theme },
      { op: 'audio/stop-music', fadeMs: 800 },
    ]);
  });

  it('runs the host sign-out with no payload', async () => {
    let signedOut = 0;
    expect(await answerRequest(ports({ signOut: () => { signedOut += 1; } }), ask('auth/sign-out'), scope)).toEqual(ok);
    expect(signedOut).toBe(1);
  });

  it('control: a host with no audio or sign-out refuses each ask by name instead of doing nothing', async () => {
    const refused = await answerRequest(ports(), ask('audio/play-sound', [step]), scope);
    expect(refused).toEqual({ kind: 'unprovided' });
    const noSignOut = await answerRequest(ports({ audio: () => undefined }), ask('auth/sign-out'), scope);
    expect(noSignOut).toEqual({ kind: 'unprovided' });
  });

  it('no_host_failure: a kernel-found no-host failure carries kind unavailable (G-CROSS-600)', async () => {
    const noProgramHost = await answerRequest(ports(), ask('program/eval', []), scope);
    expect(noProgramHost).toEqual({ kind: 'unprovided' });
  });

  it('control: a bare key, a play missing a field, or a stop with no fade length is refused before the host hears it', async () => {
    const seen: HostAudioAsk[] = [];
    const host = ports({ audio: (a) => { seen.push(a); } });
    const bareKey = await answerRequest(host, ask('audio/play-sound', ['footstep']), scope);
    expect(bareKey).toMatchObject({ result: { error: { message: 'audio/play-sound takes one resolved AudioPlay { key, source, volume, loop, poolSize, fadeMs }' } } });
    const { source: _source, ...noSource } = theme;
    const partial = await answerRequest(host, ask('audio/change-music', [noSource]), scope);
    expect(partial).toMatchObject({ result: { error: { message: 'audio/change-music takes one resolved AudioPlay { key, source, volume, loop, poolSize, fadeMs }' } } });
    const noFade = await answerRequest(host, ask('audio/stop-music'), scope);
    expect(noFade).toMatchObject({ result: { error: { message: 'audio/stop-music takes one fade length in milliseconds' } } });
    expect(seen).toEqual([]);
  });
});

describe('a client host answers a `host-ask` client effect with the same actions (G-ORB-589)', () => {
  it('performs each ask with its arguments and answers ok', async () => {
    const seen: string[] = [];
    const actions = { audio: (a: HostAudioAsk) => { seen.push(a.op); }, signOut: () => { seen.push('sign-out'); } };
    expect(await performHostAsk(actions, 'auth/sign-out', [])).toEqual({ ok: null });
    expect(await performHostAsk(actions, 'audio/play-sound', [step])).toEqual({ ok: null });
    expect(seen).toEqual(['sign-out', 'audio/play-sound']);
  });

  it('a generic host/ask is answered by contract name with raw I/O, and an unanswered contract is unprovided', async () => {
    const actions = { contracts: { ClipboardWrite: async (payload: { text?: unknown }) => ({ written: payload.text === 'hi' }) } };
    expect(await performHostAnswer(actions, 'host/ask', ['ClipboardWrite', { text: 'hi' }])).toEqual({ ok: { written: true } });
    expect(await performHostAnswer(actions, 'host/ask', ['OpenExternalUrl', { url: 'https://x.test' }])).toEqual({ unprovided: 'host/ask' });
    expect(await performHostAnswer({}, 'host/ask', ['ClipboardWrite', { text: 'hi' }])).toEqual({ unprovided: 'host/ask' });
    expect(await performHostAnswer(actions, 'host/ask', ['ClipboardWrite'])).toEqual({ error: 'host/ask takes a contract name and its payload', kind: 'invalid' });
  });

  it('control: an ask the host cannot answer, or answers badly, is refused by name', async () => {
    expect(await performHostAsk(undefined, 'auth/sign-out', [])).toEqual({ unprovided: true });
    expect(await performHostAsk({}, 'audio/stop-music', [500])).toEqual({ unprovided: true });
    expect(await performHostAsk({ audio: () => undefined }, 'browser/clipboard-write', ['x'])).toEqual({ unprovided: true });
    expect(await performHostAnswer({}, 'browser/clipboard-write', ['x'])).toEqual({ unprovided: 'browser/clipboard-write' });
    expect(await performHostAnswer({}, 'kv/get', ['s', 'k'])).toEqual({ unprovided: 'kv/get' });
    expect(await performHostAsk({ signOut: () => { throw new Error('offline'); } }, 'auth/sign-out', [])).toEqual({ error: 'offline' });
  });
});

describe('auth/sign-in: the host ask whose answer returns to the asking trait (EXEC-DIST-13)', () => {

  it('the sign-in answer carries the ID token the host answered', async () => {
    expect(await performHostAnswer({ signIn: async () => ({ uid: 'u1', idToken: 'h.p.s' }) }, 'auth/sign-in', [{ method: 'google', viewer: false }])).toEqual({ ok: { uid: 'u1', idToken: 'h.p.s' } });
  });

  it('control: an answer without an ID token carries none', async () => {
    expect(await performHostAnswer({ signIn: async () => ({ uid: 'u1', email: 'a@b.c' }) }, 'auth/sign-in', [{ method: 'google' }])).toEqual({ ok: { uid: 'u1', email: 'a@b.c' } });
  });

  it('a google request with viewer false asks for a credential that does not become the viewer', () => {
    expect(parseSignInRequest([{ method: 'google', viewer: false }])).toEqual({ request: { method: 'google', viewer: false } });
  });

  it('control: a google request without viewer, or with viewer true, signs the viewer in as before', () => {
    expect(parseSignInRequest([{ method: 'google' }])).toEqual({ request: { method: 'google' } });
    expect(parseSignInRequest([{ method: 'google', viewer: true }])).toEqual({ request: { method: 'google' } });
  });

  it('a session request answers the viewer the host already has signed in, with no prompt', () => {
    expect(parseSignInRequest([{ method: 'session' }])).toEqual({ request: { method: 'session' } });
  });

  it('control: a session request takes no other field', () => {
    expect(parseSignInRequest([{ method: 'session', viewer: false }])).toEqual({ error: 'auth/sign-in: viewer is not a field of the session method' });
  });

  it('edge: viewer must be a boolean and belongs to the google method only', () => {
    expect(parseSignInRequest([{ method: 'google', viewer: 'no' }])).toEqual({ error: 'auth/sign-in: viewer is true or false' });
    expect(parseSignInRequest([{ method: 'email', email: 'a@b.c', password: 'pw', viewer: false }])).toEqual({ error: 'auth/sign-in: viewer is not a field of the email method' });
  });

  it('a persona request names the persona id and nothing else', () => {
    expect(parseSignInRequest([{ method: 'persona', persona: 'Person Id 1' }])).toEqual({ request: { method: 'persona', persona: 'Person Id 1' } });
  });

  it('a persona request without a persona id is refused', () => {
    const refused = { error: "auth/sign-in: persona takes the persona's id" };
    expect(parseSignInRequest([{ method: 'persona' }])).toEqual(refused);
    expect(parseSignInRequest([{ method: 'persona', persona: '' }])).toEqual(refused);
  });

  it('control: a persona request takes no other field', () => {
    expect(parseSignInRequest([{ method: 'persona', persona: 'p', email: 'a@b.c' }])).toEqual({ error: 'auth/sign-in: email is not a field of the persona method' });
  });

  it('an unknown method is refused by naming every method', () => {
    expect(parseSignInRequest([{ method: 'sms' }])).toEqual({ error: 'auth/sign-in: method must be google, email, emailLink, session or persona' });
  });

  it('parses each method to its one request and refuses every other shape by name', () => {
    expect(parseSignInRequest([{ method: 'google' }])).toEqual({ request: { method: 'google' } });
    expect(parseSignInRequest([{ method: 'email', email: 'a@b.c', password: 'pw' }])).toEqual({ request: { method: 'email', email: 'a@b.c', password: 'pw' } });
    expect(parseSignInRequest([{ method: 'emailLink', email: 'a@b.c', continueUrl: 'https://x/sign-in' }])).toEqual({ request: { method: 'emailLink', email: 'a@b.c', continueUrl: 'https://x/sign-in' } });
    expect(parseSignInRequest([{ method: 'emailLink', email: 'a@b.c', link: 'https://x/?oob=1' }])).toEqual({ request: { method: 'emailLink', email: 'a@b.c', link: 'https://x/?oob=1' } });
    for (const wrong of [[], [{ method: 'sms' }], [{ method: 'google', email: 'a@b.c' }], [{ method: 'email', email: 'a@b.c' }], [{ method: 'emailLink', email: 'a@b.c' }], [{ method: 'emailLink', email: 'a@b.c', continueUrl: 'u', link: 'l' }], [{ method: 'customToken', token: 't' }], [{ method: 'google' }, 'x']]) {
      expect('error' in parseSignInRequest(wrong)).toBe(true);
    }
  });

  it('answers a success with the viewer and the key, and a failure with { error, kind, key } on the declared routes', async () => {
    const ok = await performHostAnswer({ signIn: async () => ({ uid: 'u1', email: 'a@b.c' }) }, 'auth/sign-in', [{ method: 'google' }]);
    expect(ok).toEqual({ ok: { uid: 'u1', email: 'a@b.c' } });
    const denied = await performHostAnswer({ signIn: async () => { throw new HostAskError('denied', 'wrong password'); } }, 'auth/sign-in', [{ method: 'google' }]);
    expect(denied).toEqual({ error: 'wrong password', kind: 'denied' });
  });

  it('control: an outcome whose route the ask did not declare fires nothing, and a host with no sign-in fails unavailable', async () => {
    expect(await performHostAnswer({}, 'auth/sign-in', [{ method: 'google' }])).toEqual({ unprovided: 'auth/sign-in' });
    expect(await performHostAnswer({ signIn: async () => ({ sent: true }) }, 'auth/sign-in', [{ method: 'email' }])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer({ signIn: async () => ({ sent: true }) }, 'auth/sign-in', [{ method: 'emailLink', email: 'a@b.c', continueUrl: 'u' }])).toEqual({ ok: { sent: true } });
  });
});

describe('auth/consent: the host ask whose answer returns the redirect code and state (EXEC-DIST-13)', () => {
  const url = 'https://idp.example/authorize?state=s1';

  it('parses the one authorizeUrl request and refuses anything else before the host is asked', () => {
    expect(parseConsentRequest([{ authorizeUrl: url }])).toEqual({ request: { authorizeUrl: url } });
    for (const wrong of [[], [{}], [{ authorizeUrl: '' }], [{ authorizeUrl: 3 }], [{ authorizeUrl: url, extra: 'x' }], [{ authorizeUrl: url }, {}], ['text']]) {
      expect('error' in parseConsentRequest(wrong)).toBe(true);
    }
  });

  it('returns { code, state } on its success route and { error, kind } on its failure route', async () => {
    const ok = await performHostAnswer({ consent: async (request) => ({ code: 'c1', state: request.authorizeUrl.endsWith('s1') ? 's1' : 'other' }) }, 'auth/consent', [{ authorizeUrl: url }]);
    expect(ok).toEqual({ ok: { code: 'c1', state: 's1' } });
    const cancelled = await performHostAnswer({ consent: async () => { throw new HostAskError('cancelled', 'the viewer closed the window'); } }, 'auth/consent', [{ authorizeUrl: url }]);
    expect(cancelled).toEqual({ error: 'the viewer closed the window', kind: 'cancelled' });
  });

  it('reads only code and state from the final redirect URL, and a redirect without both is denied', () => {
    expect(consentFromRedirect('https://app.example/cb?code=c1&state=s1&scope=x')).toEqual({ code: 'c1', state: 's1' });
    expect(() => consentFromRedirect('https://app.example/cb?error=access_denied&state=s1')).toThrowError(expect.objectContaining({ kind: 'denied' }));
    expect(() => consentFromRedirect('https://app.example/cb?code=c1')).toThrowError(expect.objectContaining({ kind: 'denied' }));
    expect(() => consentFromRedirect('not a url')).toThrowError(expect.objectContaining({ kind: 'invalid' }));
  });

  it('control: a host with no consent fails unavailable, a bad request fails invalid, and sign-in still runs through signIn', async () => {
    expect(await performHostAnswer({}, 'auth/consent', [{ authorizeUrl: url }])).toEqual({ unprovided: 'auth/consent' });
    expect(await performHostAnswer({ consent: async () => ({ code: 'c', state: 's' }) }, 'auth/consent', [{}])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer({ signIn: async () => ({ uid: 'u1' }) }, 'auth/sign-in', [{ method: 'google' }])).toEqual({ ok: { uid: 'u1' } });
  });
});

describe('credential-connect on a host with no credential store (twin of the Rust bare-host test)', () => {
  it('answers unavailable with the kernel message, whatever secret ports it holds', async () => {
    const request = {
      kind: 'credentialConnect' as const,
      grant: { name: 'TOKEN', tokenEndpoint: 'https://auth.example/token', grant: 'authorization_code', code: 'single-use', redirectUri: 'https://app.example/cb', clientId: 'CLIENT', clientAuth: 'basic' as const, scopes: [] },
    };
    expect(await answerRequest(ports(), request, scope)).toEqual({ kind: 'unprovided' });
  });
});

describe('audio/schedule and audio/clock: host asks answered through performHostAnswer', () => {
  const startCommand = { start: { key: 'a', source: '/a.ogg', at: 2, offset: 1, rate: 1, gain: 0.5 } };

  it('hands the parsed commands to the host scheduler and answers ok', async () => {
    const seen: unknown[] = [];
    const actions = { audioSchedule: async (commands: readonly unknown[]) => { seen.push(...commands); } };
    expect(await performHostAnswer(actions, 'audio/schedule', [[startCommand, { stop: { key: 'a', at: 4 } }]])).toEqual({ ok: {} });
    expect(seen).toEqual([startCommand, { stop: { key: 'a', at: 4 } }]);
  });

  it('refuses a bad command invalid before the host is asked', async () => {
    let asked = 0;
    const actions = { audioSchedule: async () => { asked += 1; } };
    for (const args of [[], [[{ start: { key: 'a' } }]], [[{ stop: { key: 'a', at: 1 }, start: startCommand.start }]], [[{ ramp: { key: 'a', param: 'pan', value: 1, at: 1, endAt: 2, curve: 'linear' } }]]]) {
      expect(await performHostAnswer(actions, 'audio/schedule', args)).toMatchObject({ kind: 'invalid' });
    }
    expect(asked).toBe(0);
    expect('error' in parseAudioScheduleCommands([[{ stop: { key: 'a' } }]])).toBe(true);
  });

  it('a host with no scheduler or clock answers unavailable', async () => {
    expect(await performHostAnswer({}, 'audio/schedule', [[startCommand]])).toEqual({ unprovided: 'audio/schedule' });
    expect(await performHostAnswer(undefined, 'audio/clock', [])).toEqual({ unprovided: 'audio/clock' });
  });

  it('answers the clock with the audio and wall readings, and refuses arguments', async () => {
    const actions = { audioClock: async () => ({ audio: 3.5, wall: 99 }) };
    expect(await performHostAnswer(actions, 'audio/clock', [])).toEqual({ ok: { audio: 3.5, wall: 99 } });
    expect(await performHostAnswer(actions, 'audio/clock', [1])).toMatchObject({ kind: 'invalid' });
  });

  it('a HostAskError from the host keeps its kind, and a plain error is unavailable', async () => {
    const typed = { audioSchedule: async () => { throw new HostAskError('invalid', 'no voice a'); } };
    expect(await performHostAnswer(typed, 'audio/schedule', [[startCommand]])).toEqual({ error: 'no voice a', kind: 'invalid' });
    const plain = { audioClock: async () => { throw new Error('boom'); } };
    expect(await performHostAnswer(plain, 'audio/clock', [])).toEqual({ error: 'boom', kind: 'unavailable' });
  });

  it('control: performHostAsk refuses them by name, and play-sound still works', async () => {
    const seen: HostAudioAsk[] = [];
    const actions = { audio: (a: HostAudioAsk) => { seen.push(a); }, audioSchedule: async () => undefined };
    expect('error' in (await performHostAsk(actions, 'audio/schedule', [[startCommand]]))).toBe(true);
    expect('error' in (await performHostAsk(actions, 'audio/clock', []))).toBe(true);
    expect(await performHostAnswer(actions, 'audio/play-sound', [step])).toEqual({ ok: {} });
    expect(seen).toEqual([{ op: 'audio/play-sound', play: step }]);
  });

  describe('browser/read-file reads a picked file into bytes', () => {
    const picked = { name: 'kick.wav', size: 4, type: 'audio/wav', content: 'data:audio/wav;base64,AQIDBA==' };

    it('asks the kernel with the arguments and answers its bytes, name, size and type', async () => {
      const read = { ok: { data: 'AQIDBA==', name: 'kick.wav', size: 4, type: 'audio/wav' } };
      pickedReads.answer = JSON.stringify(read);
      expect(await performHostAnswer(undefined, 'browser/read-file', [picked])).toEqual(read);
      expect(pickedReads.args).toBe(JSON.stringify([picked]));
    });

    it('answers the kernel refusal of a value that is not a picked file as invalid', async () => {
      const refused = { error: 'not a picked file', kind: 'invalid' };
      pickedReads.answer = JSON.stringify(refused);
      expect(await performHostAnswer(undefined, 'browser/read-file', ['kick.wav'])).toEqual(refused);
    });

    it('answers the kernel refusal of content that holds no bytes as unavailable', async () => {
      const refused = { error: 'no bytes', kind: 'unavailable' };
      pickedReads.answer = JSON.stringify(refused);
      expect(await performHostAnswer(undefined, 'browser/read-file', [{ ...picked, content: 'plain text' }])).toEqual(refused);
    });

    it('control: performHostAsk refuses it by name', async () => {
      expect('error' in (await performHostAsk({}, 'browser/read-file', [picked]))).toBe(true);
    });
  });

  describe('program/host-ask relays a guest ask', () => {
    const ask = (op: string, args: JsonValue[] = []): string => JSON.stringify({ op, args, completion: { trait: 'Clock', success: 'TICKED' } });

    it('answers the inner ask through this host and writes the outcome as text', async () => {
      const outcome = await performHostAnswer({ audioClock: async () => ({ audio: 1.5, wall: 99 }) }, 'program/host-ask', [ask('audio/clock')]);
      expect(outcome).toEqual({ ok: { answer: JSON.stringify({ ok: { audio: 1.5, wall: 99 } }) } });
    });

    it('writes an inner refusal as text too, so the guest gets its failure route', async () => {
      const outcome = await performHostAnswer({}, 'program/host-ask', [ask('audio/clock')]);
      expect(outcome).toEqual({ ok: { answer: JSON.stringify({ unprovided: 'audio/clock' }) } });
    });

    it('refuses text no guest wrote and a nested relay as invalid', async () => {
      expect(await performHostAnswer({}, 'program/host-ask', ['not json'])).toMatchObject({ kind: 'invalid' });
      expect(await performHostAnswer({}, 'program/host-ask', [ask('program/host-ask')])).toMatchObject({ kind: 'invalid' });
      expect(await performHostAnswer({}, 'program/host-ask', [])).toMatchObject({ kind: 'invalid' });
    });
  });
});

describe('browser/open-file-picker: the OS picker answers the picked files, which browser/read-file reads (EXEC-DIST-13)', () => {
  const photo = { name: 'mama.jpg', size: 4, type: 'image/jpeg', lastModified: 1700000000000, content: 'data:image/jpeg;base64,AQIDBA==' };

  it('answers { result: { files } } with what the host picked, passing multiple and accept through', async () => {
    const asked: unknown[] = [];
    const actions = { openFilePicker: async (request: { multiple: boolean; accept: string }) => { asked.push(request); return [photo]; } };
    expect(await performHostAnswer(actions, 'browser/open-file-picker', [{ multiple: true, accept: 'image/*' }])).toEqual({ ok: { result: { files: [photo] } } });
    expect(asked).toEqual([{ multiple: true, accept: 'image/*' }]);
  });

  it('a picker with no options picks one file of any type', async () => {
    const asked: unknown[] = [];
    const actions = { openFilePicker: async (request: { multiple: boolean; accept: string }) => { asked.push(request); return [photo]; } };
    await performHostAnswer(actions, 'browser/open-file-picker', []);
    expect(asked).toEqual([{ multiple: false, accept: '' }]);
  });

  it('a picked file reads into bytes through browser/read-file', async () => {
    const read = { ok: { data: 'AQIDBA==', name: 'mama.jpg', size: 4, type: 'image/jpeg' } };
    pickedReads.answer = JSON.stringify(read);
    expect(await performHostAnswer(undefined, 'browser/read-file', [photo])).toEqual(read);
    expect(pickedReads.args).toBe(JSON.stringify([photo]));
  });

  it('a dismissed scan answers cancelled and a denied camera keeps its kind', async () => {
    const actions = { cameraCapture: async () => { throw new HostAskError('denied', 'camera permission refused'); }, scanCode: async () => { throw new HostAskError('cancelled', 'the scanner was closed'); } };
    expect(await performHostAnswer(actions, 'browser/scan-code', [{ facing: 'user', formats: [] }])).toEqual({ cancelled: true });
    expect(await performHostAnswer(actions, 'browser/camera-capture', [{ facing: 'user' }])).toEqual({ error: 'camera permission refused', kind: 'denied' });
  });

  it('control: a dismissed picker answers cancelled, and options of the wrong shape are invalid without asking', async () => {
    let asked = 0;
    const cancelled = { openFilePicker: async () => { asked += 1; throw new HostAskError('cancelled', 'the picker was closed'); } };
    expect(await performHostAnswer(cancelled, 'browser/open-file-picker', [{}])).toEqual({ error: 'the picker was closed', kind: 'cancelled' });
    expect(await performHostAnswer(cancelled, 'browser/open-file-picker', [{ multiple: 'yes' }])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer(cancelled, 'browser/open-file-picker', [{ accept: 3 }])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer(cancelled, 'browser/open-file-picker', [{}, {}])).toMatchObject({ kind: 'invalid' });
    expect(asked).toBe(1);
  });

  it('control: a host with no picker answers unavailable', async () => {
    expect(await performHostAnswer({}, 'browser/open-file-picker', [])).toEqual({ unprovided: 'browser/open-file-picker' });
  });
});

describe('browser/push-subscribe: the platform push service answers this device subscription, flat on the success payload (EXEC-DIST-13)', () => {
  it('answers a browser subscription as { kind: webpush, endpoint, p256dh, auth }', async () => {
    const webpush = { kind: 'webpush' as const, endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'BPk', auth: 'c2Vj' };
    expect(await performHostAnswer({ pushSubscribe: async () => webpush }, 'browser/push-subscribe', [])).toEqual({ ok: webpush });
  });

  it('answers a device token as { kind, token } for fcm and apns', async () => {
    expect(await performHostAnswer({ pushSubscribe: async () => ({ kind: 'fcm' as const, token: 'reg-1' }) }, 'browser/push-subscribe', [])).toEqual({ ok: { kind: 'fcm', token: 'reg-1' } });
    expect(await performHostAnswer({ pushSubscribe: async () => ({ kind: 'apns' as const, token: 'dev-1' }) }, 'browser/push-subscribe', [])).toEqual({ ok: { kind: 'apns', token: 'dev-1' } });
  });

  it('control: a refused permission answers its kind, and arguments are invalid without asking', async () => {
    let asked = 0;
    const denied = { pushSubscribe: async () => { asked += 1; throw new HostAskError('denied', 'notifications are blocked'); } };
    expect(await performHostAnswer(denied, 'browser/push-subscribe', [])).toEqual({ error: 'notifications are blocked', kind: 'denied' });
    expect(await performHostAnswer(denied, 'browser/push-subscribe', [{}])).toMatchObject({ kind: 'invalid' });
    expect(asked).toBe(1);
  });

  it('control: a host with no push service answers unavailable', async () => {
    expect(await performHostAnswer({}, 'browser/push-subscribe', [])).toEqual({ unprovided: 'browser/push-subscribe' });
  });
});

describe('a client kernel host-asks its page and its fetch (twin of exec_dist client_browser_host_ask)', () => {
  const facts = { available: true, hostname: 'orb.almadar.io', referrer: '', screenWidth: 1280, href: 'https://orb.almadar.io/' };

  it('answers page facts in the order asked from the page reader', async () => {
    const asked: string[][] = [];
    const outcome = await performHostAnswer({ pageFacts: (fields) => { asked.push([...fields]); return facts; } }, 'browser/page-facts', [['screenWidth', 'hostname']]);
    expect(asked).toEqual([['screenWidth', 'hostname']]);
    expect(outcome).toEqual({ ok: facts });
  });

  it('control: page facts with no page reader are unavailable, and a name outside the set is invalid', async () => {
    expect(await performHostAnswer({}, 'browser/page-facts', [['hostname']])).toEqual({ unprovided: 'browser/page-facts' });
    expect(await performHostAnswer({ pageFacts: () => facts }, 'browser/page-facts', [['cookie']])).toMatchObject({ kind: 'invalid' });
  });

  it('runs os/fetch through the host fetch and answers its record', async () => {
    const seen: JsonValue[][] = [];
    const outcome = await performHostAnswer({ osFetch: async (args) => { seen.push([...args]); return { ok: { status: 202, headers: [], body: '' } }; } }, 'os/fetch', ['POST', 'https://collector.example.test/e', { headers: [], body: '' }]);
    expect(seen).toEqual([['POST', 'https://collector.example.test/e', { headers: [], body: '' }]]);
    expect(outcome).toEqual({ ok: { status: 202, headers: [], body: '' } });
  });

  it('control: os/fetch with no host fetch is unavailable', async () => {
    expect(await performHostAnswer({}, 'os/fetch', ['GET', 'https://collector.example.test/e', {}])).toEqual({ unprovided: 'os/fetch' });
  });
});

describe('browser/clipboard-read and clipboard-write: the system clipboard answers the ask (R6)', () => {
  it('answers the clipboard text as { result: { text } }, and a write echoes the text it wrote', async () => {
    const written: string[] = [];
    const actions = { clipboardRead: async () => 'copied', clipboardWrite: async (text: string) => { written.push(text); } };
    expect(await performHostAnswer(actions, 'browser/clipboard-read', [])).toEqual({ ok: { result: { text: 'copied' } } });
    expect(await performHostAnswer(actions, 'browser/clipboard-write', ['schema'])).toEqual({ ok: { result: { text: 'schema' } } });
    expect(written).toEqual(['schema']);
  });

  it('control: a refused permission keeps its kind, and arguments of the wrong shape are invalid without asking', async () => {
    let asked = 0;
    const actions = { clipboardRead: async () => { asked += 1; throw new HostAskError('denied', 'clipboard permission refused'); }, clipboardWrite: async () => { asked += 1; } };
    expect(await performHostAnswer(actions, 'browser/clipboard-read', [])).toEqual({ error: 'clipboard permission refused', kind: 'denied' });
    expect(await performHostAnswer(actions, 'browser/clipboard-read', ['x'])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer(actions, 'browser/clipboard-write', [])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer(actions, 'browser/clipboard-write', [3])).toMatchObject({ kind: 'invalid' });
    expect(asked).toBe(1);
  });

  it('control: a host with no clipboard answers unavailable', async () => {
    expect(await performHostAnswer({}, 'browser/clipboard-read', [])).toEqual({ unprovided: 'browser/clipboard-read' });
    expect(await performHostAnswer({}, 'browser/clipboard-write', ['x'])).toEqual({ unprovided: 'browser/clipboard-write' });
  });
});

describe('browser/geolocation-current: the device position answers the ask (R6)', () => {
  const fix = { latitude: 46.05, longitude: 14.5, accuracy: 20 };

  it('answers { result: { latitude, longitude, accuracy } }, passing the options through', async () => {
    const asked: unknown[] = [];
    const actions = { geolocation: async (request: { enableHighAccuracy: boolean; timeout: number | null; maximumAge: number | null }) => { asked.push(request); return fix; } };
    expect(await performHostAnswer(actions, 'browser/geolocation-current', [{ enableHighAccuracy: true, timeout: 5000 }])).toEqual({ ok: { result: fix } });
    expect(await performHostAnswer(actions, 'browser/geolocation-current', [])).toEqual({ ok: { result: fix } });
    expect(asked).toEqual([{ enableHighAccuracy: true, timeout: 5000, maximumAge: null }, { enableHighAccuracy: false, timeout: null, maximumAge: null }]);
  });

  it('control: a refused permission keeps its kind, and options of the wrong shape are invalid without asking', async () => {
    let asked = 0;
    const actions = { geolocation: async () => { asked += 1; throw new HostAskError('denied', 'location permission refused'); } };
    expect(await performHostAnswer(actions, 'browser/geolocation-current', [])).toEqual({ error: 'location permission refused', kind: 'denied' });
    expect(await performHostAnswer(actions, 'browser/geolocation-current', [{ timeout: 'soon' }])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer(actions, 'browser/geolocation-current', [{ enableHighAccuracy: 'yes' }])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer(actions, 'browser/geolocation-current', [{}, {}])).toMatchObject({ kind: 'invalid' });
    expect(asked).toBe(1);
  });

  it('control: a host with no geolocation answers unavailable', async () => {
    expect(await performHostAnswer({}, 'browser/geolocation-current', [])).toEqual({ unprovided: 'browser/geolocation-current' });
  });
});

describe('browser/camera-capture and browser/scan-code: the camera answers flat on the success payload', () => {
  const photo = { dataUrl: 'data:image/jpeg;base64,eA==', mime: 'image/jpeg', width: 640, height: 480 };

  it('camera-capture answers the photo flat and passes the facing through', async () => {
    const asked: unknown[] = [];
    const actions = { cameraCapture: async (request: { facing: 'user' | 'environment' }) => { asked.push(request); return photo; } };
    expect(await performHostAnswer(actions, 'browser/camera-capture', [{ facing: 'environment' }])).toEqual({ ok: photo });
    expect(asked).toEqual([{ facing: 'environment' }]);
  });

  it('scan-code answers { text, format } and passes facing and formats through', async () => {
    const asked: unknown[] = [];
    const actions = { scanCode: async (request: { facing: 'user' | 'environment'; formats: readonly string[] }) => { asked.push(request); return { text: 'HELLO', format: 'qr_code' }; } };
    expect(await performHostAnswer(actions, 'browser/scan-code', [{ facing: 'user', formats: ['qr_code'] }])).toEqual({ ok: { text: 'HELLO', format: 'qr_code' } });
    expect(asked).toEqual([{ facing: 'user', formats: ['qr_code'] }]);
  });

  it('control: a dismissed camera or scan answers cancelled, other failures keep their kind, a wrong facing is invalid without asking, and a host with none is unprovided', async () => {
    let asked = 0;
    const actions = { cameraCapture: async () => { asked += 1; throw new HostAskError('cancelled', 'the camera was closed'); }, scanCode: async () => { asked += 1; throw new HostAskError('unavailable', 'no detector'); } };
    expect(await performHostAnswer(actions, 'browser/camera-capture', [{ facing: 'user' }])).toEqual({ cancelled: true });
    expect(await performHostAnswer(actions, 'browser/scan-code', [{ facing: 'user', formats: [] }])).toEqual({ error: 'no detector', kind: 'unavailable' });
    expect(await performHostAnswer(actions, 'browser/camera-capture', [{ facing: 'rear' }])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer(actions, 'browser/scan-code', [{ facing: 'user', formats: [1] }])).toMatchObject({ kind: 'invalid' });
    expect(asked).toBe(2);
    expect(await performHostAnswer({}, 'browser/camera-capture', [{ facing: 'user' }])).toEqual({ unprovided: 'browser/camera-capture' });
    expect(await performHostAnswer({}, 'browser/scan-code', [{ facing: 'user', formats: [] }])).toEqual({ unprovided: 'browser/scan-code' });
  });
});

describe('browser/beacon: the browser posts the text and answers how it went, flat on the success payload (R6)', () => {
  it('answers { sent, via, status, key } with the request key echoed, and null when the request names none', async () => {
    const asked: unknown[] = [];
    const actions = { beacon: async (url: string, text: string) => { asked.push([url, text]); return { via: 'queue' as const, status: null }; } };
    expect(await performHostAnswer(actions, 'browser/beacon', ['https://stats.example.com/e', { text: 'hit', key: 'b1' }])).toEqual({ ok: { sent: true, via: 'queue', status: null, key: 'b1' } });
    const fetched = { beacon: async () => ({ via: 'fetch' as const, status: 202 }) };
    expect(await performHostAnswer(fetched, 'browser/beacon', ['https://stats.example.com/e', { text: 'hit' }])).toEqual({ ok: { sent: true, via: 'fetch', status: 202, key: null } });
    expect(asked).toEqual([['https://stats.example.com/e', 'hit']]);
  });

  it('control: a request with no text, a url that is not text, or extra arguments is invalid without asking', async () => {
    let asked = 0;
    const actions = { beacon: async () => { asked += 1; return { via: 'queue' as const, status: null }; } };
    expect(await performHostAnswer(actions, 'browser/beacon', ['https://stats.example.com/e', {}])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer(actions, 'browser/beacon', [3, { text: 'hit' }])).toMatchObject({ kind: 'invalid' });
    expect(await performHostAnswer(actions, 'browser/beacon', ['https://stats.example.com/e', { text: 'hit' }, {}])).toMatchObject({ kind: 'invalid' });
    expect(asked).toBe(0);
  });

  it('control: a host with no beacon answers unavailable', async () => {
    expect(await performHostAnswer({}, 'browser/beacon', ['https://stats.example.com/e', { text: 'hit' }])).toEqual({ unprovided: 'browser/beacon' });
  });
});
