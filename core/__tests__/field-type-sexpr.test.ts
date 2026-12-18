import { describe, it, expect } from 'vitest';
import { FIELD_TYPES } from '../src/types/field';
import { TRAIT_FIELD_TYPES } from '../src/types/trait';

describe('sexpr field type', () => {
  it('is a declared field type and trait field type', () => {
    expect(FIELD_TYPES).toContain('SExpr');
    expect(TRAIT_FIELD_TYPES).toContain('SExpr');
  });
});
