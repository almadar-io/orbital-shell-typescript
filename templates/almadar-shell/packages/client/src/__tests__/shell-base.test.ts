import { afterEach, describe, expect, it } from 'vitest';
import config from '../../vite.config';
import { APP_ROOT } from '../app-root';

const baseOf = (): string | undefined => {
  const resolved = typeof config === 'function' ? config({ command: 'build', mode: 'production' }) : config;
  return (resolved as { base?: string }).base;
};

describe('the shell asset base', () => {
  afterEach(() => {
    delete process.env.ALMADAR_SHELL_BASE;
  });

  it('is the site root unless the build names one', () => {
    expect(baseOf()).toBe('/');
  });

  it('is the one the build names, so the wasm and every chunk resolve relative to the shell', () => {
    process.env.ALMADAR_SHELL_BASE = './';
    expect(baseOf()).toBe('./');
  });
});

describe('the app root', () => {
  it('is the page origin root, whatever the shell base is', () => {
    expect(APP_ROOT).toBe(`${window.location.origin}/`);
  });
});
