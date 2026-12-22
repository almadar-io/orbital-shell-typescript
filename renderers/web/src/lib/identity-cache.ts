/**
 * The browser's kv side of what the kernel keeps between visits (EXEC-IDENTITY-4, G-CROSS-941): the last identity frame
 * and the session's bound locale. The kernel decides what to keep and when (`ClientOut.keepIdentity` / `keepLocale`) and
 * takes the kept values at start (`ClientIn.kept`); this module only reads and writes them. A store that cannot be read or a
 * stored value of the wrong type rejects with its reason, for the kernel to report (`ClientIn.kept` `unread`); only an absent
 * key reads as nothing kept.
 */
import { isJsonObject } from '@almadar/core';
import { decodeSessionViewerWire } from '@almadar/core/kernel-wire';
import type { FrameIdentity } from '@almadar/core/kernel-wire';
import type { KvHostPort } from '@almadar/shell-browser/kv';
import { normalizeUserContext, RawUserClaimsSchema, type UserContext } from '@almadar/core';

const STORE = 'identity';
const KEY = 'last';
const LOCALE_KEY = 'locale';

async function keptText(port: KvHostPort, key: string): Promise<string | undefined> {
  const read = await port.answer('kv/get', [STORE, key]);
  if (!('ok' in read)) throw new Error(`kv: ${key} could not be read: ${read.error.message}`);
  const kept = read.ok;
  if (kept !== null && typeof kept === 'object' && !Array.isArray(kept)) {
    if (kept.found === false) return undefined;
    if (kept.found === true && typeof kept.value === 'string') return kept.value;
  }
  throw new Error(`kv: ${key} holds no readable text`);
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

/** The kernel's viewer: its `@user`, and whether the kernel holds a subject bound to the session. */
export interface SessionViewer {
  user: UserContext;
  signedIn: boolean;
}

/** The kernel's `SessionViewerWire` (JSON text); a text that holds no user throws. */
function viewerOfText(viewerJson: string): SessionViewer {
  const { user, signedIn } = decodeSessionViewerWire(JSON.parse(viewerJson));
  const viewer = normalizeUserContext(RawUserClaimsSchema.parse(user));
  if (viewer === undefined) throw new Error('the kernel viewer holds no id');
  return { user: viewer, signedIn };
}

/** A reader of the kernel's viewer (no text while identity is pending) that answers the same object while the text is unchanged (a React store snapshot). */
export function viewerReader(viewerJson: () => string | undefined): () => SessionViewer | undefined {
  let text: string | undefined;
  let viewer: SessionViewer | undefined;
  return () => {
    const now = viewerJson();
    if (now !== text) {
      viewer = now === undefined ? undefined : viewerOfText(now);
      text = now;
    }
    return viewer;
  };
}
