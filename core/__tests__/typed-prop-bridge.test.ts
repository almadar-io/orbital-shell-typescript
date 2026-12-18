import { describe, expect, it } from 'vitest';
import { toPayloadValue } from '../src/types/index.js';

describe('G-CROSS-131 typed prop bridge (core)', () => {
  it('toPayloadValue gives a rich value its JSON wire form', () => {
    const when = new Date('2026-10-09T00:00:00.000Z');
    expect(toPayloadValue({ name: 'Demo', at: when, nested: { list: [1, 'a', true] }, gone: undefined }))
      .toEqual({ name: 'Demo', at: '2026-10-09T00:00:00.000Z', nested: { list: [1, 'a', true] } });
  });

  it('toPayloadValue writes null and undefined as null, the one absent value on the wire', () => {
    expect(toPayloadValue(null)).toBeNull();
    expect(toPayloadValue(undefined)).toBeNull();
  });

  it('toPayloadValue follows JSON for arrays, non-finite numbers and bigint', () => {
    expect(toPayloadValue([1, undefined, Number.NaN])).toEqual([1, null, null]);
    expect(() => toPayloadValue({ n: 1n })).toThrow(TypeError);
  });
});
