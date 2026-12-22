/**
 * The browser's kv side of what the kernel keeps between visits (EXEC-IDENTITY-4, G-CROSS-941): the last identity frame
 * and the session's bound locale. The kernel decides what to keep and when (`ClientOut.keepIdentity` / `keepLocale`) and
 * takes the kept values at start (`ClientIn.kept`); this module only reads and writes them. A store that
 * cannot be read rejects with its reason, for the kernel to report (`ClientIn.kept` `unread`).
 */
import { isJsonObject } from '@almadar/core';
import type { FrameIdentity } from '@almadar/core/kernel-wire';
import type { KvHostPort } from '@almadar/shell-browser/kv';
import { normalizeUserContext, RawUserClaimsSchema, type JsonValue, type UserContext } from '@almadar/core';

const STORE = 'identity';
const KEY = 'last';
const LOCALE_KEY = 'locale';

async function keptText(port: KvHostPort, key: string): Promise<string | undefined> {
  const read = await port.answer('kv/get', [STORE, key]);
  if (!('ok' in read)) throw new Error(`kv: ${read.error.message}`);
  const kept = read.ok;
  if (kept === null || typeof kept !== 'object' || Array.isArray(kept) || kept.found !== true || typeof kept.value !== 'string') return undefined;
  return kept.value;
}

function identityOf(text: string): FrameIdentity {
  const parsed = JSON.parse(text);
  if (!isJsonObject(parsed)) throw new Error('kv: the kept identity is not an object');
  return parsed['user'] === undefined ? {} : { user: parsed['user'] };
}

/** What the browser kept: the identity from the page's store, the locale from the app's session store. */
export async function readKept(identityPort: KvHostPort, sessionPort: KvHostPort): Promise<{ identity?: FrameIdentity; locale?: string }> {
  const [identity, locale] = await Promise.all([keptText(identityPort, KEY), keptText(sessionPort, LOCALE_KEY)]);
  return {
    ...(identity !== undefined ? { identity: identityOf(identity) } : {}),
    ...(locale !== undefined ? { locale } : {}),
  };
}

/** Keep `identity`, or forget the kept one when it is absent. */
export function keepIdentity(port: KvHostPort, identity: FrameIdentity | undefined): Promise<void> {
  const written = identity !== undefined ? port.answer('kv/put', [STORE, KEY, JSON.stringify(identity)]) : port.answer('kv/delete', [STORE, KEY]);
  return written.then(() => undefined);
}

/** Keep `locale`, or forget the kept one when it is absent. */
export function keepLocale(port: KvHostPort, locale: string | undefined): Promise<void> {
  const written = locale !== undefined ? port.answer('kv/put', [STORE, LOCALE_KEY, locale]) : port.answer('kv/delete', [STORE, LOCALE_KEY]);
  return written.then(() => undefined);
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
