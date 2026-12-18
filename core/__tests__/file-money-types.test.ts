import { describe, it, expect } from 'vitest';
import { FIELD_TYPES, isFileValue } from '../index.js';

describe('the promoted value types', () => {
  it('are first-class field types', () => {
    for (const t of ['money', 'file', 'bytes'] as const) expect(FIELD_TYPES).toContain(t);
  });

  it('validates the canonical file struct value', () => {
    expect(
      isFileValue({ name: 'a.pdf', url: 'data:application/pdf;base64,AAAA', mimeType: 'application/pdf', sizeBytes: 4 }),
    ).toBe(true);
    expect(isFileValue('https://example.com/a.pdf')).toBe(false);
    expect(isFileValue({ name: 'a.pdf' })).toBe(false);
  });
});
