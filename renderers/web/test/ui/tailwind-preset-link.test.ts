/**
 * `text-link` is the one anchor color: `--color-link` when a theme sets it, else primary's text shade
 * pulled toward the foreground so a bright primary (lime on white) stays readable.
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

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const mix = (a: string, b: string, share: number): Rgb => {
  const x = rgb(a);
  const y = rgb(b);
  return [0, 1, 2].map((i) => Math.round(x[i] * share + y[i] * (1 - share))) as Rgb;
};
const lum = (c: Rgb): number => {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, hex: string): number => {
  const [hi, lo] = [lum(a), lum(rgb(hex))].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
};

describe('text-link', () => {
  it('prefers --color-link and falls back to a foreground-mixed primary text shade', async () => {
    const css = await compile('<a class="text-link"></a>');
    expect(css).toContain('var(--color-link, color-mix(in srgb, var(--color-primary-text, var(--color-primary)) 30%, var(--color-foreground)))');
  });

  it('fallback meets WCAG 4.5:1 for Friday on white and the surface', () => {
    const link = mix('#dbfe6b', '#1c1d22', 0.3);
    expect(contrast(link, '#ffffff')).toBeGreaterThanOrEqual(4.5);
    expect(contrast(link, '#f3f3f3')).toBeGreaterThanOrEqual(4.5);
  });

  it('control: a dark theme (light foreground) also meets 4.5:1 on its background', () => {
    const link = mix('#818cf8', '#e6e9f5', 0.3);
    expect(contrast(link, '#0b1026')).toBeGreaterThanOrEqual(4.5);
  });

  it('control: text-primary is untouched by the link token', async () => {
    const css = await compile('<p class="text-primary"></p>');
    expect(css).toContain('var(--color-primary-text, var(--color-primary))');
    expect(css).not.toContain('--color-link');
  });
});
