/**
 * A bare `border` (and so `divide-*`, which sets no color of its own) takes the theme's border color, not Tailwind's stock gray, so plain
 * rules follow every theme (a dark theme's hairline stays a hairline).
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import postcss from 'postcss';
import tailwindcss from 'tailwindcss';
import type { Config } from 'tailwindcss';

const require = createRequire(import.meta.url);
const preset: Config = require('../../tailwind-preset.cjs');

async function compile(html: string, layer: string): Promise<string> {
  const config: Config = { presets: [preset], content: [{ raw: html, extension: 'html' }], safelist: [] };
  const out = await postcss([tailwindcss(config)]).process(layer, { from: undefined });
  return out.css;
}

describe('default border color', () => {
  it('base styles give every border the theme border color', async () => {
    const css = await compile('<div class="border-b"></div>', '@tailwind base;');
    expect(css).toContain('border-color: var(--color-border)');
    expect(css).not.toContain('#e5e7eb');
  });

  it('control: an explicit border color class still wins with its own color', async () => {
    const css = await compile('<div class="border-primary"></div>', '@tailwind utilities;');
    expect(css).toContain('var(--color-primary)');
    expect(css).not.toContain('border-color: var(--color-border)');
  });
});
