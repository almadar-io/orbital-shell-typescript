/**
 * `rounded-field` rounds a multi-line field no more than a card: a theme whose
 * interactive radius is a pill keeps pill buttons, not a pill text box.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import type { Config } from 'tailwindcss';

const require = createRequire(import.meta.url);
const preset: Config = require('../../tailwind-preset.cjs');

async function compile(html: string): Promise<string> {
  const config: Config = { presets: [preset], content: [{ raw: html, extension: 'html' }], safelist: [] };
  const out = await postcss([tailwindcss(config)]).process('@tailwind utilities;', { from: undefined });
  return out.css;
}

describe('rounded-field', () => {
  it('caps the interactive radius at the container radius', async () => {
    const css = await compile('<textarea class="rounded-field"></textarea>');
    expect(css).toContain('border-radius: min(var(--radius-interactive, var(--radius-md)), var(--radius-container, var(--radius-md)))');
  });

  it('control: rounded-interactive stays the plain interactive radius', async () => {
    const css = await compile('<button class="rounded-interactive"></button>');
    expect(css).toContain('border-radius: var(--radius-interactive, var(--radius-md))');
  });
});
