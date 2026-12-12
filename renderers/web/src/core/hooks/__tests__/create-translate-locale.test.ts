import { describe, it, expect } from 'vitest';
import { createTranslate } from '../../index';
import ar from '../../locales/ar.json';
import sl from '../../locales/sl.json';
import en from '../../locales/en.json';

// Built-in component labels follow the page's locale: app message, then the
// UI catalog of that locale, then English, then the key itself.
describe('createTranslate locale fallback', () => {
  it('a UI label missing from the app catalog comes from the UI catalog of the locale', () => {
    expect(createTranslate({}, 'ar')('agentChat.today')).toBe(ar['agentChat.today']);
    expect(createTranslate({}, 'sl')('agentChat.today')).toBe(sl['agentChat.today']);
  });

  it('control: the app catalog wins over the UI catalog', () => {
    expect(createTranslate({ 'agentChat.today': 'اليوم!' }, 'ar')('agentChat.today')).toBe('اليوم!');
  });

  it('control: without a locale the English UI catalog is the fallback, as before', () => {
    expect(createTranslate({})('agentChat.today')).toBe(en['agentChat.today']);
  });

  it('edge: an unknown locale falls back to English, an unknown key to itself', () => {
    expect(createTranslate({}, 'xx')('agentChat.today')).toBe(en['agentChat.today']);
    expect(createTranslate({}, 'ar')('no.such.key')).toBe('no.such.key');
  });

  it('edge: params interpolate into a UI-catalog message', () => {
    const t = createTranslate({}, 'en');
    const key = Object.keys(en).find((k) => typeof en[k as keyof typeof en] === 'string' && String(en[k as keyof typeof en]).includes('{{count}}'));
    expect(key).toBeDefined();
    if (key !== undefined) expect(t(key, { count: 7 })).toContain('7');
  });
});

describe('createTranslate plural forms', () => {
  const messages = {
    'n.states': '{{count}} states',
    'n.states_one': '{{count}} state',
    'n.states_few': '{{count}} stanja',
    'n.states_two': '{{count}} stanji',
  };

  it('English picks the one form for 1 and the plain key otherwise', () => {
    const t = createTranslate(messages, 'en');
    expect(t('n.states', { count: 1 })).toBe('1 state');
    expect(t('n.states', { count: 5 })).toBe('5 states');
  });

  it('Slovenian picks one, two and few by its own categories', () => {
    const t = createTranslate(messages, 'sl');
    expect(t('n.states', { count: 2 })).toBe('2 stanji');
    expect(t('n.states', { count: 3 })).toBe('3 stanja');
    expect(t('n.states', { count: 5 })).toBe('5 states');
  });

  it('control: a non-numeric count or a key without forms reads the plain key', () => {
    const t = createTranslate({ 'k': '{{count}} items' }, 'sl');
    expect(t('k', { count: 3 })).toBe('3 items');
    expect(createTranslate(messages, 'en')('n.states', { count: '1' })).toBe('1 states');
  });
});
