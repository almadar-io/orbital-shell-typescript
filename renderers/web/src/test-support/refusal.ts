import { isJsonObject, type JsonValue } from '@almadar/core';
import { SESSION_ENDED } from '@almadar/core/kernel-wire';
import type { RefusalReader } from '@almadar/shell-runtime/client/EventTransport';

/** A classifier for tests of no session end: every answer is another failure. */
export const noSessionEnd: RefusalReader = () => ({});

/** A classifier double that ends the session on the SESSION_ENDED code, as the kernel's reading does. */
export const endsOnSessionEnded: RefusalReader = (_status, body) => {
  const parsed: JsonValue = JSON.parse(body);
  if (!isJsonObject(parsed) || parsed['code'] !== SESSION_ENDED.code) return {};
  const ended = parsed['error'];
  return typeof ended === 'string' ? { ended } : {};
};
