import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const importsOf = (css: string): string[] => [...css.matchAll(/@import\s+["']([^"']+)["']/g)].map((m) => m[1] ?? '');

describe('the client stylesheet', () => {
  it('starts from the shared theme head, so a compiled client imports only its declared presets (G-UI-106)', () => {
    expect(importsOf(readFileSync(join(__dirname, '..', 'index.css'), 'utf8'))[0]).toBe('@almadar/shell-web/themes/_head.css');
  });

  it('control: a stylesheet that starts from every preset is told apart', () => {
    expect(importsOf(`@import "@almadar/shell-web/themes/index.css";`)[0]).not.toBe('@almadar/shell-web/themes/_head.css');
  });
});
