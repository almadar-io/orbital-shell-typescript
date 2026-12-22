import { describe, expect, it } from 'vitest';
import { connectIssuerAuth, readAuthDeclaration, IssuerDeclarationSchema, IssuerAuthError, type IssuerAuthDeps } from '../src/auth/issuer.js';

const b64 = (value: object): string => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jwt = (claims: object): string => `${b64({ alg: 'ES256', typ: 'JWT' })}.${b64(claims)}.sig`;
const user = { uid: 'u1', email: 'a@b.c', emailVerified: true, name: 'Ann' };
const answer = (n: number) => ({ idToken: jwt({ sub: 'u1', aud: 'kflow', n }), refreshToken: `r${n}`, expiresIn: 3600, user });

interface Call { path: string; body: Record<string, string> }
function harness(replies: Array<{ status: number; body: object }>, start = 1_000_000) {
  const calls: Call[] = [];
  const store = new Map<string, string>();
  const clock = { t: start };
  const queue = [...replies];
  const fakeFetch: typeof fetch = async (input, init) => {
    calls.push({ path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) });
    const next = queue.shift();
    if (next === undefined) throw new Error('no reply queued');
    return new Response(JSON.stringify(next.body), { status: next.status });
  };
  const deps: IssuerAuthDeps = {
    fetch: fakeFetch,
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
    onStorage: () => () => undefined,
    now: () => clock.t,
    googleIdToken: async () => 'google-token',
    location: { href: 'https://app.test/' },
  };
  const config = { issuer: 'https://auth.test/', app: 'kflow', googleClientId: 'cid' };
  return { calls, store, clock, deps, config, make: () => connectIssuerAuth(config, deps) };
}

describe('issuer without Google', () => {
  it('a declaration without googleClientId parses and offers no Google', () => {
    expect(IssuerDeclarationSchema.parse({ issuer: 'http://localhost:3001', app: 'kflow' }).googleClientId).toBeUndefined();
    const { googleClientId: _omitted, ...password } = harness([]).config;
    expect(connectIssuerAuth(password, harness([]).deps).offersGoogle).toBe(false);
    expect(harness([]).make().offersGoogle).toBe(true);
  });

  it('an empty googleClientId is refused with a message naming the field', () => {
    const parsed = IssuerDeclarationSchema.safeParse({ issuer: 'http://localhost:3001', app: 'kflow', googleClientId: '' });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toContain('googleClientId must be a non-empty');
  });

  it('google sign-in with no client id fails typed and never asks Google or the issuer', async () => {
    const h = harness([]);
    const auth = connectIssuerAuth({ issuer: h.config.issuer, app: h.config.app }, { ...h.deps, googleIdToken: async () => { throw new Error('asked Google'); } });
    await expect(auth.signInWithGoogle()).rejects.toMatchObject({ code: 'auth/operation-not-allowed' });
    expect(h.calls).toEqual([]);
  });
});

describe('issuer sign-in endpoints', () => {
  it('google posts the Google ID token and hands back our JWT', async () => {
    const h = harness([{ status: 200, body: answer(1) }]);
    const auth = h.make();
    const signed = await auth.signInWithGoogle();
    expect(h.calls[0]).toEqual({ path: '/v1/google', body: { app: 'kflow', idToken: 'google-token' } });
    expect(signed.uid).toBe('u1');
    expect(signed.claims.aud).toBe('kflow');
    expect(await auth.idToken()).toBe(answer(1).idToken);
    expect((await auth.currentUser())?.uid).toBe('u1');
  });

  it('password sign-in and sign-up post their bodies; sign-up carries the name', async () => {
    const h = harness([{ status: 200, body: answer(1) }, { status: 200, body: answer(2) }]);
    const auth = h.make();
    await auth.signInWithEmail('a@b.c', 'pw');
    await auth.signUpWithEmail('a@b.c', 'pw', 'Ann');
    expect(h.calls[0]).toEqual({ path: '/v1/password/sign-in', body: { app: 'kflow', email: 'a@b.c', password: 'pw' } });
    expect(h.calls[1]).toEqual({ path: '/v1/password/sign-up', body: { app: 'kflow', email: 'a@b.c', password: 'pw', name: 'Ann' } });
  });

  it('a persona sign-in posts the persona id and adopts the answered session', async () => {
    const h = harness([{ status: 200, body: answer(1) }]);
    const auth = h.make();
    const signed = await auth.signInAsPersona('Person Id 1');
    expect(h.calls[0]).toEqual({ path: '/v1/persona-sign-in', body: { app: 'kflow', id: 'Person Id 1' } });
    expect(signed.uid).toBe('u1');
    expect(await auth.idToken()).toBe(answer(1).idToken);
    expect((await auth.currentUser())?.uid).toBe('u1');
  });

  it('a persona sign-in on an issuer with personas off is refused and signs nobody in', async () => {
    const h = harness([{ status: 404, body: { error: 'not-found' } }]);
    const auth = h.make();
    await expect(auth.signInAsPersona('Person Id 1')).rejects.toMatchObject({ code: 'auth/not-found', message: '/v1/persona-sign-in answered 404: not-found' });
    expect(await auth.currentUser()).toBeNull();
  });

  it('wrong credentials and a reset-required account carry the codes hostSignIn maps', async () => {
    const h = harness([{ status: 401, body: { error: 'wrong-credentials' } }, { status: 403, body: { error: 'password-reset-required' } }]);
    const auth = h.make();
    await expect(auth.signInWithEmail('a@b.c', 'x')).rejects.toMatchObject({ code: 'auth/invalid-credential' });
    await expect(auth.signInWithEmail('a@b.c', 'x')).rejects.toMatchObject({ code: 'auth/password-reset-required' });
    expect(await auth.currentUser()).toBeNull();
  });

  it('a declared issuer error reads as a sentence a person can act on', async () => {
    const h = harness([{ status: 401, body: { error: 'wrong-credentials' } }, { status: 409, body: { error: 'email-taken' } }]);
    const auth = h.make();
    await expect(auth.signInWithEmail('a@b.c', 'x')).rejects.toMatchObject({ code: 'auth/invalid-credential', message: 'Wrong email or password.' });
    await expect(auth.signUpWithEmail('a@b.c', 'pw', 'Ann')).rejects.toMatchObject({ code: 'auth/email-already-in-use', message: 'An account with this email already exists.' });
  });

  it('CONTROL: an error the issuer does not declare keeps its route, status and name', async () => {
    const h = harness([{ status: 500, body: { error: 'store' } }]);
    await expect(h.make().signInWithEmail('a@b.c', 'x')).rejects.toMatchObject({ code: 'auth/internal-error', message: '/v1/password/sign-in answered 500: store' });
  });

  it('email link: send, then complete from a link, then strip the params from the page URL', async () => {
    const h = harness([{ status: 200, body: { sent: true } }, { status: 200, body: answer(1) }]);
    const replaced: string[] = [];
    const auth = connectIssuerAuth(h.config, { ...h.deps, location: { href: 'https://app.test/p?authCode=c1&email=a%40b.c' }, replaceUrl: (u) => replaced.push(u) });
    await auth.sendSignInLinkToEmail('a@b.c', 'https://app.test/p');
    expect(h.calls[0]).toEqual({ path: '/v1/link/send', body: { app: 'kflow', email: 'a@b.c', continueUrl: 'https://app.test/p' } });
    const link = 'https://app.test/p?authCode=c1&email=a%40b.c';
    expect(auth.isSignInWithEmailLink(link)).toBe(true);
    await auth.signInWithEmailLink('a@b.c', link);
    expect(h.calls[1]).toEqual({ path: '/v1/link/complete', body: { app: 'kflow', email: 'a@b.c', code: 'c1' } });
    expect(replaced).toEqual(['https://app.test/p']);
  });

  it('a refused email link is stripped from the page URL, its other parameters kept; one the issuer never answered stays', async () => {
    const link = 'https://app.test/login?returnTo=%2Fvault&authCode=c1&email=a%40b.c';
    const completing = async (status: number): Promise<string[]> => {
      const h = harness([{ status, body: { error: 'spent' } }]);
      const replaced: string[] = [];
      const auth = connectIssuerAuth(h.config, { ...h.deps, location: { href: link }, replaceUrl: (u) => replaced.push(u) });
      await expect(auth.signInWithEmailLink('a@b.c', link)).rejects.toThrow();
      return replaced;
    };
    expect(await completing(400)).toEqual(['https://app.test/login?returnTo=%2Fvault']);
    expect(await completing(503)).toEqual([]);
  });

  it('control: a link without authCode is not a sign-in link; a set=1 link is a set-password link, not a sign-in one', () => {
    const auth = harness([]).make();
    expect(auth.isSignInWithEmailLink('https://app.test/p?email=a%40b.c')).toBe(false);
    expect(auth.isSignInWithEmailLink('https://app.test/p?authCode=c&email=a%40b.c&set=1')).toBe(false);
    expect(auth.setPasswordLinkEmail('https://app.test/p?authCode=c&email=a%40b.c&set=1')).toBe('a@b.c');
  });

  it('control: a sign-in link, or a set=1 link with no code, names no set-password email', () => {
    const auth = harness([]).make();
    expect(auth.setPasswordLinkEmail('https://app.test/p?authCode=c&email=a%40b.c')).toBeNull();
    expect(auth.setPasswordLinkEmail('https://app.test/p?email=a%40b.c&set=1')).toBeNull();
  });

  it('set-password completion posts the code and password and signs in', async () => {
    const h = harness([{ status: 200, body: answer(1) }]);
    const auth = h.make();
    await auth.completePasswordSet('a@b.c', 'https://app.test/p?authCode=c9&email=a%40b.c&set=1', 'new-pw');
    expect(h.calls[0]).toEqual({ path: '/v1/password/set', body: { app: 'kflow', email: 'a@b.c', code: 'c9', password: 'new-pw' } });
    expect((await auth.currentUser())?.uid).toBe('u1');
  });

  it('a rejected link code is auth/invalid-action-code', async () => {
    const h = harness([{ status: 400, body: { error: 'invalid-code' } }]);
    await expect(h.make().signInWithEmailLink('a@b.c', 'https://app.test/p?authCode=bad&email=a%40b.c')).rejects.toMatchObject({ code: 'auth/invalid-action-code' });
  });

  it('googleCredential leaves the page viewer signed out and revokes its session; the device one hands the refresh token over', async () => {
    const h = harness([{ status: 200, body: answer(1) }, { status: 200, body: { ok: true } }, { status: 200, body: answer(2) }]);
    const auth = h.make();
    const cred = await auth.googleCredential();
    expect(cred.idToken).toBe(answer(1).idToken);
    expect(h.calls[1]).toEqual({ path: '/v1/sign-out', body: { refreshToken: 'r1' } });
    expect(await auth.currentUser()).toBeNull();
    const device = await auth.googleDeviceCredential();
    expect(device.refreshToken).toBe('r2');
    expect(h.calls).toHaveLength(3);
    expect(await auth.currentUser()).toBeNull();
  });

  it('sign-out clears the session and posts the refresh token', async () => {
    const h = harness([{ status: 200, body: answer(1) }, { status: 200, body: { ok: true } }]);
    const auth = h.make();
    await auth.signInWithEmail('a@b.c', 'pw');
    await auth.signOut();
    expect(h.calls[1]).toEqual({ path: '/v1/sign-out', body: { refreshToken: 'r1' } });
    expect(await auth.idToken()).toBeUndefined();
    expect(h.store.size).toBe(0);
  });
});

describe('issuer session lifetime', () => {
  it('rotates the refresh token once the ID token is near expiry and persists the new pair', async () => {
    const h = harness([{ status: 200, body: answer(1) }, { status: 200, body: answer(2) }]);
    const auth = h.make();
    await auth.signInWithEmail('a@b.c', 'pw');
    expect(await auth.idToken()).toBe(answer(1).idToken);
    h.clock.t += 3_560_000;
    expect(await auth.idToken()).toBe(answer(2).idToken);
    expect(h.calls[1]).toEqual({ path: '/v1/refresh', body: { app: 'kflow', refreshToken: 'r1' } });
    expect(JSON.parse(h.store.get('almadar-auth:kflow') ?? '{}').refreshToken).toBe('r2');
  });

  it('concurrent reads share one refresh', async () => {
    const h = harness([{ status: 200, body: answer(1) }, { status: 200, body: answer(2) }]);
    const auth = h.make();
    await auth.signInWithEmail('a@b.c', 'pw');
    h.clock.t += 3_600_000;
    const [a, b] = await Promise.all([auth.idToken(), auth.idToken()]);
    expect(a).toBe(b);
    expect(h.calls.filter((c) => c.path === '/v1/refresh')).toHaveLength(1);
  });

  it('a 401 on refresh signs the user out and tells listeners', async () => {
    const h = harness([{ status: 200, body: answer(1) }, { status: 401, body: { error: 'invalid-refresh-token' } }]);
    const auth = h.make();
    const seen: Array<string | null> = [];
    auth.onUserChanged((u) => seen.push(u === null ? null : u.uid));
    await auth.signInWithEmail('a@b.c', 'pw');
    h.clock.t += 3_600_000;
    expect(await auth.idToken()).toBeUndefined();
    expect(await auth.currentUser()).toBeNull();
    expect(h.store.size).toBe(0);
    expect(seen).toContain('u1');
    expect(seen.at(-1)).toBeNull();
  });

  it('control: a 500 on refresh is an error and keeps the session', async () => {
    const h = harness([{ status: 200, body: answer(1) }, { status: 500, body: { error: 'boom' } }]);
    const auth = h.make();
    await auth.signInWithEmail('a@b.c', 'pw');
    h.clock.t += 3_600_000;
    await expect(auth.idToken()).rejects.toMatchObject({ code: 'auth/internal-error' });
    expect((await auth.currentUser())?.uid).toBe('u1');
  });

  it('restores a saved session after a reload and reports it to a new listener', async () => {
    const h = harness([{ status: 200, body: answer(1) }]);
    await h.make().signInWithEmail('a@b.c', 'pw');
    const again = h.make();
    const seen = await new Promise<string | null>((resolve) => again.onUserChanged((u) => resolve(u === null ? null : u.uid)));
    expect(seen).toBe('u1');
  });

  it('control: with no saved session a listener hears null', async () => {
    const seen = await new Promise<string | null>((resolve) => harness([]).make().onUserChanged((u) => resolve(u === null ? null : u.uid)));
    expect(seen).toBeNull();
  });
});

describe('readAuthDeclaration', () => {
  const serve = (status: number, body: object): typeof fetch => async () => new Response(JSON.stringify(body), { status });

  it('reads the issuer declaration', async () => {
    const declaration = { issuer: 'https://auth.next.almadar.io', app: 'kflow', googleClientId: 'cid' };
    expect(await readAuthDeclaration(serve(200, declaration))).toEqual({ mode: 'issuer', declaration });
  });

  it('a 404 chooses Firebase', async () => {
    expect(await readAuthDeclaration(serve(404, {}))).toEqual({ mode: 'none' });
  });

  it('a 500 is an error, never a fallback', async () => {
    await expect(readAuthDeclaration(serve(500, {}))).rejects.toMatchObject({ code: 'auth/internal-error' });
  });

  it('a malformed declaration is an error', async () => {
    await expect(readAuthDeclaration(serve(200, { issuer: 'x' }))).rejects.toThrow();
  });
});

describe('issuer session shared by tabs', () => {
  function twoTabs(reply: (call: Call, store: Map<string, string>) => { status: number; body: object }) {
    const calls: Call[] = [];
    const store = new Map<string, string>();
    const clock = { t: 1_000_000 };
    const watchers = new Set<{ tab: number; listener: (key: string | null) => void }>();
    const tab = (n: number): IssuerAuthDeps => ({
      fetch: async (input, init) => {
        const call = { path: new URL(String(input)).pathname, body: JSON.parse(String(init?.body)) };
        calls.push(call);
        const next = reply(call, store);
        return new Response(JSON.stringify(next.body), { status: next.status });
      },
      storage: {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => {
          store.set(k, v);
          for (const w of [...watchers]) if (w.tab !== n) w.listener(k);
        },
        removeItem: (k) => {
          store.delete(k);
          for (const w of [...watchers]) if (w.tab !== n) w.listener(k);
        },
      },
      onStorage: (listener) => {
        const entry = { tab: n, listener };
        watchers.add(entry);
        return () => void watchers.delete(entry);
      },
      now: () => clock.t,
      googleIdToken: async () => 'google-token',
      location: { href: 'https://app.test/' },
    });
    const config = { issuer: 'https://auth.test/', app: `kflow-${Math.random()}`, googleClientId: 'cid' };
    store.set(`almadar-auth:${config.app}`, JSON.stringify({ idToken: answer(1).idToken, refreshToken: 'r1', expiresAt: clock.t + 3_600_000, user }));
    return { calls, store, clock, key: `almadar-auth:${config.app}`, open: (n: number) => connectIssuerAuth(config, tab(n)) };
  }

  const rotating = () => {
    let live = 'r1';
    let n = 1;
    return (call: Call): { status: number; body: object } => {
      if (call.path !== '/v1/refresh') return { status: 200, body: { ok: true } };
      if (call.body.refreshToken !== live) return { status: 401, body: { error: 'invalid-refresh-token' } };
      n += 1;
      live = `r${n}`;
      return { status: 200, body: answer(n) };
    };
  };

  it('two tabs refreshing at once post one refresh and both keep the rotated pair', async () => {
    const h = twoTabs(rotating());
    const first = h.open(1);
    const second = h.open(2);
    const heard: Array<string | null> = [];
    second.onUserChanged((u) => heard.push(u === null ? null : u.uid));
    h.clock.t += 3_600_000;
    const [a, b] = await Promise.all([first.idToken(), second.idToken()]);
    expect(a).toBe(answer(2).idToken);
    expect(b).toBe(answer(2).idToken);
    expect(h.calls.filter((c) => c.path === '/v1/refresh')).toHaveLength(1);
    expect(heard).not.toContain(null);
  });

  it('a tab whose held refresh token another tab rotated mid-request keeps the stored pair, not a sign-out', async () => {
    const h = twoTabs((call, store) => {
      if (call.body.refreshToken !== 'r1') return { status: 500, body: { error: 'unexpected' } };
      store.set(h.key, JSON.stringify({ idToken: answer(3).idToken, refreshToken: 'r3', expiresAt: h.clock.t + 3_600_000, user }));
      return { status: 401, body: { error: 'invalid-refresh-token' } };
    });
    const tab = h.open(1);
    h.clock.t += 3_600_000;
    expect(await tab.idToken()).toBe(answer(3).idToken);
    expect((await tab.currentUser())?.uid).toBe('u1');
  });

  it('control: a 401 with no newer pair stored still signs the tab out', async () => {
    const h = twoTabs(() => ({ status: 401, body: { error: 'invalid-refresh-token' } }));
    const tab = h.open(1);
    h.clock.t += 3_600_000;
    expect(await tab.idToken()).toBeUndefined();
    expect(h.store.has(h.key)).toBe(false);
  });

  it('a tab follows another tab: a rotated pair is read without a request, a sign-out is heard', async () => {
    const h = twoTabs(rotating());
    const first = h.open(1);
    const second = h.open(2);
    const heard: Array<string | null> = [];
    second.onUserChanged((u) => heard.push(u === null ? null : u.uid));
    h.clock.t += 3_600_000;
    await first.idToken();
    expect(await second.idToken()).toBe(answer(2).idToken);
    expect(h.calls.filter((c) => c.path === '/v1/refresh')).toHaveLength(1);
    await first.signOut();
    expect(await second.currentUser()).toBeNull();
    expect(heard.at(-1)).toBeNull();
  });
});
