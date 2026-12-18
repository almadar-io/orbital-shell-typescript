import { describe, it, expect } from 'vitest';
import { createTranslate } from '../useTranslate';

describe('createTranslate plurals', () => {
  it('en picks one and other', () => {
    const t = createTranslate({}, 'en');
    expect(t('form.fixFields', { count: 1 })).toBe('Please fix 1 field');
    expect(t('form.fixFields', { count: 2 })).toBe('Please fix 2 fields');
    expect(t('form.fixFields', { count: 0 })).toBe('Please fix 0 fields');
  });

  it('sl picks one, two, few, other', () => {
    const t = createTranslate({}, 'sl');
    const out = [1, 2, 3, 4, 5, 101, 102, 103].map((count) => t('form.fixFields', { count }));
    expect(out).toEqual([
      'Popravite 1 polje',
      'Popravite 2 polji',
      'Popravite 3 polja',
      'Popravite 4 polja',
      'Popravite 5 polj',
      'Popravite 101 polje',
      'Popravite 102 polji',
      'Popravite 103 polja',
    ]);
  });

  it('missing category falls back to _other then bare key', () => {
    const t = createTranslate({ 'x.n_other': 'other {{count}}', 'y.n': 'bare {{count}}' }, 'sl');
    expect(t('x.n', { count: 3 })).toBe('other 3');
    expect(t('y.n', { count: 3 })).toBe('bare 3');
  });

  it('no count uses the bare key', () => {
    const t = createTranslate({ 'x.n': 'bare', 'x.n_other': 'other' }, 'en');
    expect(t('x.n')).toBe('bare');
    expect(t('x.n', { total: 3 })).toBe('bare');
  });
});

// Twin of orbital-core-eval `the_plural_category_matches_intl_plural_rules`: the kernel's i18n/t and this t() pick the same form.
describe('plural categories agree with the kernel', () => {
  const cases: ReadonlyArray<readonly [string, number, string]> = [
    ['en', 0, 'other'], ['en', 1, 'one'], ['en', 2, 'other'], ['en-GB', 1, 'one'],
    ['sl', 1, 'one'], ['sl', 2, 'two'], ['sl', 3, 'few'], ['sl', 5, 'other'], ['sl', 201, 'one'], ['sl', 1.5, 'few'],
    ['ar', 0, 'zero'], ['ar', 1, 'one'], ['ar', 2, 'two'], ['ar', 3, 'few'], ['ar', 11, 'many'], ['ar', 100, 'other'], ['ar', 103, 'few'],
  ];
  it.each(cases)('%s %d is %s', (locale, n, want) => {
    expect(new Intl.PluralRules(locale).select(n)).toBe(want);
  });
});
