// A client kernel's `kv/` store is IndexedDB, asked as a host ask (G-CROSS-825) and answered by the asking kernel's own store.
import { describe, expect, it } from 'vitest';
import type { JsonValue } from '@almadar/core';
import type { KvHostPort } from '@almadar/shell-browser/kv';
import { performHostAnswer } from '@almadar/shell-runtime/kernel/host';
import { kvHostAction, webHostActions } from '../src/lib/host-actions';

const port = (answer: KvHostPort['answer']): KvHostPort => ({ answer, close: () => undefined });

describe('a client kernel kv host ask', () => {
  it('is answered from the kv store handed with it', async () => {
    const seen: [string, JsonValue[]][] = [];
    const kv = kvHostAction(port(async (op, args) => { seen.push([op, args]); return { ok: { found: true, value: { key: 'k1' } } }; }));
    expect(await performHostAnswer({ ...webHostActions, kv }, 'kv/get', ['answers', 'k1'])).toEqual({ ok: { found: true, value: { key: 'k1' } } });
    expect(seen).toEqual([['kv/get', ['answers', 'k1']]]);
  });

  it('reports a store refusal with the kind the completion carries', async () => {
    const kv = kvHostAction(port(async () => ({ error: { kind: 'denied', message: 'no kv grant covers write on store "x"' } })));
    expect(await performHostAnswer({ ...webHostActions, kv }, 'kv/put', ['x', 'k', 1])).toEqual({ error: 'no kv grant covers write on store "x"', kind: 'denied' });
  });

  it('control: the page actions hold no store of their own', async () => {
    expect(await performHostAnswer(webHostActions, 'kv/get', ['answers', 'k1'])).toEqual({ unprovided: 'kv/get' });
  });
});
