/**
 * A `:root` custom property defined as `var(--color-*)` is resolved AT :root,
 * so a `[data-theme]` subtree that redefines `--color-*` still inherits the
 * root theme's computed value. Skeletons painted that way showed the default
 * theme's (near-black) muted color inside every other theme. Theme colors must
 * be resolved where they are painted, never aliased on :root.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const base = fs.readFileSync(path.resolve(__dirname, '../../themes/_base.css'), 'utf-8');

function rootBlocks(css: string): string[] {
  return [...css.matchAll(/(^|\n):root\s*\{([\s\S]*?)\n\}/g)].map((m) => m[2]);
}

describe('theme colors are never aliased on :root', () => {
  it('no :root custom property is defined from a --color-* token', () => {
    const offenders = rootBlocks(base).flatMap((block) =>
      [...block.matchAll(/(--[\w-]+)\s*:\s*[^;]*var\(--color-[\w-]+/g)].map((m) => m[1]),
    );
    expect(offenders).toEqual([]);
  });

  it('control: the shimmer resolves the theme colors where it paints', () => {
    const shimmer = /\.almadar-shimmer\s*\{([\s\S]*?)\}/.exec(base)?.[1] ?? '';
    expect(shimmer).toMatch(/var\(--skeleton-base,\s*color-mix\(in srgb, var\(--color-foreground\) 16%, var\(--color-background\)\)\)/);
    expect(shimmer).toMatch(/var\(--skeleton-highlight,\s*color-mix\(in srgb, var\(--color-foreground\) 6%, var\(--color-background\)\)\)/);
  });
});

/** Friday's theme has one gray for muted and surface: its placeholder was on screen and nobody could see it. */
describe('a loading placeholder can be seen in every theme', () => {
  const share = (name: string): number => Number(new RegExp(`--skeleton-${name}, color-mix\\(in srgb, var\\(--color-foreground\\) (\\d+)%`).exec(base)?.[1] ?? 0) / 100;
  const rgb = (hex: string): number[] => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
  const light = (color: number[]): number => {
    const [r, g, b] = color.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: number[], b: number[]): number => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  const themes = fs.readdirSync(path.resolve(__dirname, '../../themes')).filter((file) => file.endsWith('.css') && file !== '_base.css');
  const palettes = [
    { name: 'mighty-krulz-light', foreground: '#1c1d22', background: '#ffffff' },
    ...themes.flatMap((file) => [...fs.readFileSync(path.resolve(__dirname, '../../themes', file), 'utf-8').matchAll(/\[data-theme="([\w-]+)"\][^{]*\{([^}]*)\}/g)].flatMap(([, name, body]) => {
      const of = (token: string): string | undefined => new RegExp(`--color-${token}:\\s*(#[0-9a-fA-F]{6})\\b`).exec(body)?.[1];
      const foreground = of('foreground'), background = of('background');
      return foreground !== undefined && background !== undefined ? [{ name, foreground, background }] : [];
    })),
  ];

  it('its bars stand out from the page and from their own highlight', () => {
    expect(palettes.length).toBeGreaterThan(20);
    const faint = palettes.filter(({ foreground, background }) => {
      const [ink, page] = [rgb(foreground), rgb(background)];
      const mix = (part: number): number[] => ink.map((v, i) => v * part + page[i] * (1 - part));
      return contrast(mix(share('base')), page) < 1.25 || contrast(mix(share('base')), mix(share('highlight'))) < 1.1;
    });
    expect(faint.map((palette) => palette.name)).toEqual([]);
  });

  it('a slot whose content arrives is seen from its first frame, and one that holds the page transition enters with that alone', () => {
    const css = fs.readFileSync(path.resolve(__dirname, '../../themes/_base.css'), 'utf-8');
    const entry = /--motion-enter-default:\s*([\w-]+);/.exec(css)?.[1];
    expect(new RegExp(`@keyframes ${entry} \\{\\s*from \\{ opacity: var\\(--enter-from-opacity, 0\\);`).test(css)).toBe(true);
    const slot = /\.almadar-enter-slot \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(Number(/--enter-from-opacity:\s*([\d.]+)/.exec(slot)?.[1])).toBeGreaterThanOrEqual(0.5);
    expect(css).toMatch(/\.almadar-enter-slot:has\(\[data-page-transition="owner"\]\) \{\s*animation-name: none;/);
  });
});
