/**
 * The browser keeps the last identity frame its kernel folded (EXEC-IDENTITY-4) and seeds the next visit's kernel with
 * it, so a page's first render reads the viewer before the server's first frame lands. It is a display value only: the
 * kernel takes it only while no server frame has set one, the first server frame replaces it, and a signed-out frame
 * deletes it. A kv failure is a miss and never blocks the boot. The session's bound locale is kept the same way, so a
 * page's first paint is in the viewer's language instead of the program's first (G-CROSS-941).
 */
import type { KvHostPort } from '@almadar/shell-browser/kv';
import { normalizeUserContext, RawUserClaimsSchema, type JsonValue, type UserContext } from '@almadar/core';

export interface IdentityKernel {
  seedIdentity(identityJson: string): boolean;
  sessionIdentity(): string | undefined;
}

const STORE = 'identity';
const KEY = 'last';

function signedIn(identityJson: string): boolean {
  const parsed: { user?: object | null } = JSON.parse(identityJson);
  return parsed.user !== undefined && parsed.user !== null;
}

async function keptText(port: KvHostPort, key: string): Promise<string | undefined> {
  const read = await port.answer('kv/get', [STORE, key]);
  if (!('ok' in read)) return undefined;
  const kept = read.ok;
  if (kept === null || typeof kept !== 'object' || Array.isArray(kept) || kept.found !== true || typeof kept.value !== 'string') return undefined;
  return kept.value;
}

export async function seedCachedIdentity(kernel: IdentityKernel, port: KvHostPort): Promise<void> {
  const kept = await keptText(port, KEY);
  if (kept !== undefined) kernel.seedIdentity(kept);
}

export interface LocaleKernel {
  seedLocale(code: string): boolean;
  sessionLocale(): string | undefined;
}

const LOCALE_KEY = 'locale';

export async function seedCachedLocale(kernel: LocaleKernel, port: KvHostPort): Promise<void> {
  const kept = await keptText(port, LOCALE_KEY);
  if (kept !== undefined) kernel.seedLocale(kept);
}

/** Call after each fold: keeps the session's bound locale when it changed, and forgets it once none is bound. */
export function localeKeeper(kernel: LocaleKernel, port: KvHostPort): () => Promise<boolean> {
  let kept: string | undefined;
  let known = false;
  return async () => {
    const now = kernel.sessionLocale();
    if (known && now === kept) return false;
    if (!known && now === undefined) return false;
    known = true;
    kept = now;
    if (now !== undefined) await port.answer('kv/put', [STORE, LOCALE_KEY, now]);
    else await port.answer('kv/delete', [STORE, LOCALE_KEY]);
    return true;
  };
}

/** Call after each fold: keeps the kernel's identity when it changed; resolves whether it wrote. */
export function identityKeeper(kernel: IdentityKernel, port: KvHostPort): () => Promise<boolean> {
  let kept: string | undefined;
  return async () => {
    const now = kernel.sessionIdentity();
    if (now === undefined || now === kept) return false;
    kept = now;
    if (signedIn(now)) await port.answer('kv/put', [STORE, KEY, now]);
    else await port.answer('kv/delete', [STORE, KEY]);
    return true;
  };
}

/** The `@user` a signed-in identity frame (`FrameIdentity` JSON) holds; `undefined` when signed out, absent or id-less. */
export function viewerOfIdentity(identityJson: string | undefined): UserContext | undefined {
  if (identityJson === undefined) return undefined;
  const frame: { user?: JsonValue | null } = JSON.parse(identityJson);
  const claims = RawUserClaimsSchema.safeParse(frame.user);
  return claims.success ? normalizeUserContext(claims.data) : undefined;
}

/** A reader of the kernel's viewer that answers the same object while the identity text is unchanged (a React store snapshot). */
export function viewerReader(identity: () => string | undefined): () => UserContext | undefined {
  let text: string | undefined;
  let viewer: UserContext | undefined;
  return () => {
    const now = identity();
    if (now !== text) {
      text = now;
      viewer = viewerOfIdentity(now);
    }
    return viewer;
  };
}
