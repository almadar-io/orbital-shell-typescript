// The manifest a server hands the program-independent web client at startup (`/client.json`): what the client used
// to bake in per program. The Rust shell writes it; the client parses it with this schema.
import { describe, expect, it } from 'vitest';
import { ClientManifestSchema, parseClientManifest } from '../index';

const manifest = {
  locale: 'ar',
  direction: 'rtl',
  themes: [{ name: 'terminal', displayName: 'Terminal', hasLightMode: true, hasDarkMode: true }],
  defaultTheme: 'terminal',
  defaultMode: 'dark',
  signUp: false,
  server: true,
  program: 'assets/program.0123456789abcdef.orb',
  language: 'assets/language.fedcba9876543210.json',
};

describe('ClientManifest', () => {
  it('parses what the shell writes', () => {
    expect(parseClientManifest(manifest)).toEqual(manifest);
  });

  it('a program with no themes has no default theme', () => {
    expect(parseClientManifest({ ...manifest, themes: [], defaultTheme: null })).toMatchObject({ themes: [], defaultTheme: null });
  });

  it('names the program\'s compiled islands when it has some, and a manifest without them still parses', () => {
    expect(parseClientManifest({ ...manifest, islands: 'assets/islands.0123456789abcdef.json' })).toMatchObject({ islands: 'assets/islands.0123456789abcdef.json' });
    expect(parseClientManifest(manifest).islands).toBeUndefined();
    expect(ClientManifestSchema.safeParse({ ...manifest, islands: '' }).success).toBe(false);
  });

  it('control: an unknown direction, a missing field or an extra key is refused', () => {
    expect(() => parseClientManifest({ ...manifest, direction: 'ttb' })).toThrow();
    const { locale: _locale, ...noLocale } = manifest;
    expect(() => parseClientManifest(noLocale)).toThrow();
    expect(ClientManifestSchema.safeParse({ ...manifest, extra: 1 }).success).toBe(false);
    expect(ClientManifestSchema.safeParse({ ...manifest, language: false }).success).toBe(false);
  });

  it('carries the program\'s sign-up declaration and refuses a manifest without it', () => {
    expect(parseClientManifest({ ...manifest, signUp: true })).toMatchObject({ signUp: true });
    const { signUp: _signUp, ...noSignUp } = manifest;
    expect(() => parseClientManifest(noSignUp)).toThrow();
    expect(ClientManifestSchema.safeParse({ ...manifest, signUp: 'yes' }).success).toBe(false);
  });

  it('carries whether the client has a server and refuses a manifest without it', () => {
    expect(parseClientManifest({ ...manifest, server: false })).toMatchObject({ server: false });
    const { server: _server, ...noServer } = manifest;
    expect(() => parseClientManifest(noServer)).toThrow();
    expect(ClientManifestSchema.safeParse({ ...manifest, server: 'none' }).success).toBe(false);
  });

  it('names where the client program and the language data are, and refuses a manifest that does not', () => {
    const { program: _program, ...noProgram } = manifest;
    const { language: _language, ...noLanguage } = manifest;
    expect(() => parseClientManifest(noProgram)).toThrow();
    expect(() => parseClientManifest(noLanguage)).toThrow();
    expect(() => parseClientManifest({ ...manifest, program: '' })).toThrow();
    expect(parseClientManifest(manifest)).toMatchObject({ program: manifest.program, language: manifest.language });
  });
});
