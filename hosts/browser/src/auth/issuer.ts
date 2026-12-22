import { z } from 'zod';
import { JsonValueSchema, type JsonObject } from '@almadar/core';
import type { BrowserAuth, SignedInUser } from './index.js';

/** The declaration the publisher writes to `/__/auth.json` when the app signs in on our own issuer. */
export const IssuerDeclarationSchema = z.object({
  issuer: z.string().min(1),
  app: z.string().min(1),
  /** Absent when the issuer signs in by password only: no Google provider is offered. Present means a non-empty client id. */
  googleClientId: z.string().min(1, 'googleClientId must be a non-empty Google client id, or omitted when the app has no Google sign-in').optional(),
});
export type IssuerDeclaration = z.infer<typeof IssuerDeclarationSchema>;

export interface IssuerAuthConfig extends IssuerDeclaration {
  /** Where the session lives: `local` (survives reloads, the default) or `memory` (this page only). */
  persistence?: 'local' | 'memory';
}

/** A sign-in surface on our issuer. */
export type IssuerAuth = BrowserAuth;

/** The Google Identity Services call the sign-in needs: resolves a Google ID token or rejects with an `IssuerAuthError`. */
export type GoogleIdTokenSource = (clientId: string) => Promise<string>;

export interface IssuerAuthDeps {
  fetch?: typeof fetch;
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  now?: () => number;
  googleIdToken?: GoogleIdTokenSource;
  /** The page URL, read for the link completion cleanup; undefined off a page. */
  location?: { href: string };
  replaceUrl?: (url: string) => void;
  /** The lock the tabs sharing a stored session take turns under to rotate its refresh token; `navigator.locks` on a page. */
  locks?: Pick<LockManager, 'request'>;
  /** Hears another tab write a stored key (the page's `storage` event); returns the unsubscribe. */
  onStorage?: (listener: (key: string | null) => void) => () => void;
}

/** A failure carrying an `auth/<kind>` `code`, which `hostSignIn` maps to a failure kind. */
export class IssuerAuthError extends Error {
  readonly code: string;
  readonly status: number | undefined;
  constructor(code: string, message: string, status?: number) {
    super(message);
    this.name = 'IssuerAuthError';
    this.code = code;
    this.status = status;
  }
}

const UserSchema = z.object({
  uid: z.string(),
  email: z.string().optional(),
  emailVerified: z.boolean().optional(),
  name: z.string().optional(),
  picture: z.string().optional(),
});
const SessionAnswerSchema = z.object({
  idToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number(),
  user: UserSchema,
});
const StoredSessionSchema = z.object({
  idToken: z.string(),
  refreshToken: z.string(),
  expiresAt: z.number(),
  user: UserSchema,
});
const ErrorBodySchema = z.object({ error: z.string() });
const ClaimsSchema = z.record(z.string(), JsonValueSchema);

type StoredSession = z.infer<typeof StoredSessionSchema>;

const REFRESH_MARGIN_MS = 60_000;
const MAX_TIMER_MS = 2_147_483_647;

const ISSUER_ERRORS: Readonly<Record<string, { code: string; message: string }>> = {
  'wrong-credentials': { code: 'auth/invalid-credential', message: 'Wrong email or password.' },
  'password-reset-required': { code: 'auth/password-reset-required', message: 'This account needs a new password: we emailed you a link to set one.' },
  'email-taken': { code: 'auth/email-already-in-use', message: 'An account with this email already exists.' },
  'invalid-refresh-token': { code: 'auth/invalid-refresh-token', message: 'Your session has ended: sign in again.' },
};

function decodeClaims(idToken: string): JsonObject {
  const payload = idToken.split('.')[1];
  if (payload === undefined) throw new IssuerAuthError('auth/invalid-credential', 'The issuer answered an ID token that is not a JWT');
  const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
  const bytes = Uint8Array.from(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '=')), (c) => c.charCodeAt(0));
  return ClaimsSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
}

function toSignedIn(session: StoredSession): SignedInUser {
  const { user } = session;
  return {
    uid: user.uid,
    ...(user.email !== undefined ? { email: user.email } : {}),
    ...(user.name !== undefined ? { name: user.name } : {}),
    ...(user.picture !== undefined ? { photoURL: user.picture } : {}),
    claims: decodeClaims(session.idToken),
  };
}

const GSI_URL = 'https://accounts.google.com/gsi/client';

interface GsiNotification {
  isNotDisplayed(): boolean;
  isSkippedMoment(): boolean;
  isDismissedMoment(): boolean;
  getNotDisplayedReason?(): string;
  getSkippedReason?(): string;
  getDismissedReason?(): string;
}
interface GsiId {
  initialize(options: { client_id: string; callback: (response: { credential: string }) => void; cancel_on_tap_outside?: boolean }): void;
  prompt(listener: (notification: GsiNotification) => void): void;
}
interface GsiWindow {
  google?: { accounts?: { id?: GsiId } };
}

function loadGsi(): Promise<GsiId> {
  const existing = (globalThis as GsiWindow).google?.accounts?.id;
  if (existing !== undefined) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GSI_URL;
    script.async = true;
    script.onload = () => {
      const id = (globalThis as GsiWindow).google?.accounts?.id;
      if (id === undefined) reject(new IssuerAuthError('auth/operation-not-allowed', 'Google Identity Services loaded without its sign-in API'));
      else resolve(id);
    };
    script.onerror = () => reject(new IssuerAuthError('auth/network-request-failed', 'Google Identity Services could not be loaded'));
    document.head.appendChild(script);
  });
}

/** Google Identity Services: the account chooser answers a Google ID token. */
export const gisIdToken: GoogleIdTokenSource = async (clientId) => {
  const id = await loadGsi();
  return new Promise<string>((resolve, reject) => {
    id.initialize({ client_id: clientId, callback: (response) => resolve(response.credential), cancel_on_tap_outside: false });
    id.prompt((notification) => {
      if (notification.isDismissedMoment() && notification.getDismissedReason?.() === 'credential_returned') return;
      if (notification.isDismissedMoment()) reject(new IssuerAuthError('auth/popup-closed-by-user', 'The Google sign-in was closed'));
      else if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
        const reason = notification.getNotDisplayedReason?.() ?? notification.getSkippedReason?.() ?? 'not shown';
        reject(new IssuerAuthError('auth/popup-blocked', `Google sign-in was not shown: ${reason}`));
      }
    });
  });
};

function parseLink(link: string): { code: string | null; email: string | null; set: boolean } {
  const params = new URL(link).searchParams;
  return { code: params.get('authCode'), email: params.get('email'), set: params.get('set') === '1' };
}

export function connectIssuerAuth(config: IssuerAuthConfig, deps: IssuerAuthDeps = {}): IssuerAuth {
  const doFetch = deps.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const now = deps.now ?? Date.now;
  const googleIdToken = deps.googleIdToken ?? gisIdToken;
  const storageKey = `almadar-auth:${config.app}`;
  const storage = config.persistence === 'memory' ? undefined : (deps.storage ?? globalThis.localStorage);
  const origin = config.issuer.replace(/\/+$/, '');
  const locks = storage === undefined ? undefined : (deps.locks ?? globalThis.navigator.locks);
  const onStorage = storage === undefined ? undefined : (deps.onStorage ?? ((listener: (key: string | null) => void) => {
    const heard = (event: StorageEvent): void => listener(event.key);
    window.addEventListener('storage', heard);
    return () => window.removeEventListener('storage', heard);
  }));

  let session: StoredSession | null = null;
  let refreshing: Promise<StoredSession | null> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<{ listener: (user: SignedInUser | null) => void; onError: ((error: Error) => void) | undefined }>();

  const stored = (): StoredSession | null => {
    if (storage === undefined) return null;
    const raw = storage.getItem(storageKey);
    if (raw === null) return null;
    const parsed = StoredSessionSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
    storage.removeItem(storageKey);
    return null;
  };
  session = stored();

  const post = async <T extends z.ZodType>(path: string, body: object, schema: T): Promise<z.infer<T>> => {
    let res: Response;
    try {
      res = await doFetch(`${origin}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    } catch (error) {
      throw new IssuerAuthError('auth/network-request-failed', error instanceof Error ? error.message : String(error));
    }
    if (!res.ok) {
      const parsed = ErrorBodySchema.safeParse(await res.json().catch(() => null));
      const name = parsed.success ? parsed.data.error : `status-${res.status}`;
      const linkStep = path === '/v1/link/complete' || path === '/v1/password/set';
      const declared = ISSUER_ERRORS[name];
      const code = declared?.code ?? (linkStep && res.status < 500 ? 'auth/invalid-action-code' : res.status >= 500 ? 'auth/internal-error' : `auth/${name}`);
      throw new IssuerAuthError(code, declared?.message ?? `${path} answered ${res.status}: ${name}`, res.status);
    }
    return schema.parse(await res.json());
  };

  const emit = (): void => {
    const current = session;
    for (const { listener, onError } of [...listeners]) {
      if (current === null) listener(null);
      else {
        try {
          listener(toSignedIn(current));
        } catch (error) {
          onError?.(error instanceof Error ? error : new Error(String(error)));
        }
      }
    }
  };

  const schedule = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (session === null) return;
    const delay = Math.min(Math.max(session.expiresAt - REFRESH_MARGIN_MS - now(), 0), MAX_TIMER_MS);
    timer = setTimeout(() => {
      void refresh().catch((error: unknown) => {
        for (const { onError } of [...listeners]) onError?.(error instanceof Error ? error : new Error(String(error)));
      });
    }, delay);
  };

  const keep = (answer: z.infer<typeof SessionAnswerSchema>): StoredSession => ({
    idToken: answer.idToken,
    refreshToken: answer.refreshToken,
    expiresAt: now() + answer.expiresIn * 1000,
    user: answer.user,
  });

  const setSession = (next: StoredSession | null): void => {
    session = next;
    if (storage !== undefined) {
      if (next === null) storage.removeItem(storageKey);
      else storage.setItem(storageKey, JSON.stringify(next));
    }
    schedule();
    emit();
  };

  const adopt = (answer: z.infer<typeof SessionAnswerSchema>): SignedInUser => {
    const next = keep(answer);
    const user = toSignedIn(next);
    setSession(next);
    return user;
  };

  /** The pair another tab stored after this one read `held`: the tabs share one session, so it is this tab's too. */
  const rotatedElsewhere = (held: StoredSession): StoredSession | null => {
    const shared = stored();
    return shared !== null && shared.refreshToken !== held.refreshToken ? shared : null;
  };

  const rotate = async (): Promise<StoredSession | null> => {
    const held = session;
    if (held === null) return null;
    const newer = rotatedElsewhere(held);
    const current = newer ?? held;
    if (current.expiresAt - REFRESH_MARGIN_MS > now()) {
      if (newer !== null) setSession(newer);
      return current;
    }
    try {
      const answer = await post('/v1/refresh', { app: config.app, refreshToken: current.refreshToken }, SessionAnswerSchema);
      const next = keep(answer);
      setSession(next);
      return next;
    } catch (error) {
      if (error instanceof IssuerAuthError && error.status === 401) {
        const rotated = rotatedElsewhere(current);
        setSession(rotated);
        return rotated;
      }
      throw error;
    }
  };

  function refresh(): Promise<StoredSession | null> {
    if (session === null) return Promise.resolve(null);
    refreshing ??= (locks === undefined ? rotate() : locks.request(storageKey, rotate)).finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  onStorage?.((key) => {
    if (key !== null && key !== storageKey) return;
    const shared = stored();
    if (shared?.refreshToken === session?.refreshToken) return;
    session = shared;
    schedule();
    emit();
  });

  const sessionAnswer = (path: string, body: object): Promise<z.infer<typeof SessionAnswerSchema>> => post(path, body, SessionAnswerSchema);

  const stripLinkParams = (link: string): void => {
    const here = deps.location?.href ?? (typeof window === 'undefined' ? undefined : window.location.href);
    if (here === undefined || here !== link) return;
    const url = new URL(link);
    for (const name of ['authCode', 'email', 'set']) url.searchParams.delete(name);
    (deps.replaceUrl ?? ((next) => window.history.replaceState(null, '', next)))(url.toString());
  };

  const googleAnswer = async (): Promise<z.infer<typeof SessionAnswerSchema>> => {
    if (config.googleClientId === undefined) throw new IssuerAuthError('auth/operation-not-allowed', 'This app does not sign in with Google');
    return sessionAnswer('/v1/google', { app: config.app, idToken: await googleIdToken(config.googleClientId) });
  };

  schedule();

  return {
    offersGoogle: config.googleClientId !== undefined,
    async currentUser() {
      return session ? toSignedIn(session) : null;
    },
    async signInWithEmail(email, password) {
      return adopt(await sessionAnswer('/v1/password/sign-in', { app: config.app, email, password }));
    },
    async signUpWithEmail(email, password, displayName) {
      return adopt(await sessionAnswer('/v1/password/sign-up', { app: config.app, email, password, ...(displayName !== undefined ? { name: displayName } : {}) }));
    },
    async signInAsPersona(id) {
      return adopt(await sessionAnswer('/v1/persona-sign-in', { app: config.app, id }));
    },
    async signInWithGoogle() {
      return adopt(await googleAnswer());
    },
    async googleCredential() {
      const answer = await googleAnswer();
      const next = keep(answer);
      const user = toSignedIn(next);
      await post('/v1/sign-out', { refreshToken: answer.refreshToken }, z.unknown());
      return { user, idToken: answer.idToken };
    },
    async googleDeviceCredential() {
      const answer = await googleAnswer();
      return { user: toSignedIn(keep(answer)), idToken: answer.idToken, refreshToken: answer.refreshToken };
    },
    async sendSignInLinkToEmail(email, returnUrl) {
      await post('/v1/link/send', { app: config.app, email, continueUrl: returnUrl }, z.unknown());
    },
    isSignInWithEmailLink(link) {
      const { code, email, set } = parseLink(link);
      return code !== null && email !== null && !set;
    },
    setPasswordLinkEmail(link) {
      const { code, email, set } = parseLink(link);
      return code !== null && set ? email : null;
    },
    async signInWithEmailLink(email, link) {
      const { code, set } = parseLink(link);
      if (code === null) throw new IssuerAuthError('auth/invalid-action-code', 'The link carries no authCode');
      if (set) throw new IssuerAuthError('auth/password-reset-required', 'This link sets a password: complete it with completePasswordSet');
      try {
        const user = adopt(await sessionAnswer('/v1/link/complete', { app: config.app, email, code }));
        stripLinkParams(link);
        return user;
      } catch (error) {
        // A code the issuer refused is spent; one it never answered can be tried again.
        if (error instanceof IssuerAuthError && error.status !== undefined && error.status < 500) stripLinkParams(link);
        throw error;
      }
    },
    async completePasswordSet(email, link, password) {
      const { code } = parseLink(link);
      if (code === null) throw new IssuerAuthError('auth/invalid-action-code', 'The link carries no authCode');
      const user = adopt(await sessionAnswer('/v1/password/set', { app: config.app, email, code, password }));
      stripLinkParams(link);
      return user;
    },
    async idToken() {
      if (session === null) return undefined;
      if (session.expiresAt - REFRESH_MARGIN_MS <= now()) return (await refresh())?.idToken;
      return session.idToken;
    },
    onUserChanged(listener, onError) {
      const entry = { listener, onError };
      listeners.add(entry);
      queueMicrotask(() => {
        if (!listeners.has(entry)) return;
        if (session === null) listener(null);
        else {
          try {
            listener(toSignedIn(session));
          } catch (error) {
            onError?.(error instanceof Error ? error : new Error(String(error)));
          }
        }
      });
      return () => {
        listeners.delete(entry);
      };
    },
    async signOut() {
      const held = session;
      setSession(null);
      if (held !== null) await post('/v1/sign-out', { refreshToken: held.refreshToken }, z.unknown());
    },
  };
}

export type DeclaredAuthMode = { mode: 'issuer'; declaration: IssuerDeclaration } | { mode: 'none' };

/** Reads the publisher's declaration: `/__/auth.json` is the issuer, a 404 is no sign-in, anything else is an error. */
export async function readAuthDeclaration(doFetch: typeof fetch = (input, init) => globalThis.fetch(input, init)): Promise<DeclaredAuthMode> {
  const res = await doFetch('/__/auth.json');
  if (res.status === 404) return { mode: 'none' };
  if (!res.ok) throw new IssuerAuthError('auth/internal-error', `/__/auth.json answered ${res.status}`, res.status);
  return { mode: 'issuer', declaration: IssuerDeclarationSchema.parse(await res.json()) };
}

