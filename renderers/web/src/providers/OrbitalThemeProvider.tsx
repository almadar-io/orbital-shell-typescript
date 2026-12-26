'use client';

/**
 * OrbitalThemeProvider — runtime application of `OrbitalDefinition.theme`.
 *
 * Wraps an orbital's rendered subtree in a surface `Box` that sets the
 * CSS variables derived from `theme.tokens` (and `variants.dark` when the
 * resolved color mode is dark). Inline custom-property declarations on the
 * wrapper override any `[data-theme]` selector rule for the same variable
 * within the subtree, while letting unset variables cascade from the parent.
 *
 * Mapping is delegated to `themeTokensToCssVars`, which mirrors the Rust
 * compiler's `generate_tokens_css`. Compile-time and runtime produce the
 * same CSS variable map for the same `ThemeDefinition` input, so a Studio
 * Design System edit and an `orbital compile` of the same schema render
 * identically.
 *
 * A registry theme key (e.g. `"gazette-light"`) scopes that preset to the
 * subtree through `data-theme` on a wrapper that paints the theme's
 * background, so an orbital renders in its declared theme even inside a host
 * document running another one (playground picker, runtime-verify catalog).
 *
 * No-op when:
 * - `theme` is `undefined` (orbital declares no theme — parent cascades)
 * - `theme` is the legacy `"Alias.theme"` import form that didn't get inlined upstream
 *
 * @example
 * ```tsx
 * <OrbitalThemeProvider theme={orbital.theme}>
 *   <UISlotRenderer />
 * </OrbitalThemeProvider>
 * ```
 */

import React, { useEffect, type CSSProperties, type ReactElement, type ReactNode } from 'react';
import { isThemeRegistryKey, type ThemeRef } from '@almadar/core';
import { useTheme, useThemeScope, ThemeScopeContext, keyInViewerMode, registryKeyTheme } from '../core';
import { themeTokensToCssVars, resolveThemeForRuntime, TYPE_FAMILY_VARS } from '../lib/themeTokens';
import { Box } from '../core';
import { cn } from '../core';

export interface OrbitalThemeProviderProps {
  /** The `OrbitalDefinition.theme` value (inline definition or string ref). */
  theme?: ThemeRef;
  /**
   * A host's explicit theme pick (registry key, e.g. the playground picker).
   * Replaces `theme` here, in every nested orbital scope, and on every
   * `data-theme` a component declares inside (see `ThemeScope.override`).
   */
  override?: string;
  children: ReactNode;
}

// Both theme forms paint the orbital's own surface, so a themed orbital never
// shows the host document's background (playground, runtime-verify catalog).
const SURFACE = 'h-full min-h-full bg-background surface-page text-foreground';

// An inline theme's `typeScale.fontImport` is loaded once per document, the
// runtime twin of the `@import` the compiled theme CSS carries.
function useFontImport(href: string | undefined): void {
  useEffect(() => {
    if (!href || typeof document === 'undefined') return;
    const existing = Array.from(document.head.querySelectorAll('link[data-almadar-font]'))
      .some((el) => el.getAttribute('href') === href);
    if (existing) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute('data-almadar-font', '');
    document.head.appendChild(link);
  }, [href]);
}

const FONT_FILE_VARS = TYPE_FAMILY_VARS.map((entry) => entry.cssVar).filter((name) => name.startsWith('--font-file-'));

/** A registry theme's font files, as its own stylesheet block declares them. */
function registryFontFiles(key: string): string[] {
  // The wrapper unsets what the probe would inherit, so a key with no block of its own names no file.
  const wrapper = document.createElement('div');
  for (const name of FONT_FILE_VARS) wrapper.style.setProperty(name, 'initial');
  const probe = document.createElement('div');
  probe.setAttribute('data-theme', key);
  wrapper.appendChild(probe);
  document.body.appendChild(wrapper);
  const style = getComputedStyle(probe);
  const files = FONT_FILE_VARS.map((name) => style.getPropertyValue(name).trim());
  wrapper.remove();
  return files;
}

/** The theme applied at this point of the tree: a registry key to scope, inline variables to set, or neither. */
function useAppliedTheme(declared: ThemeRef | undefined, override: string | undefined) {
  const parent = useThemeScope();
  // useTheme provides the document-level resolved color mode. Per-orbital
  // overrides ride on top of that mode's variant.
  const { resolvedMode, availableThemes } = useTheme();
  const hostOverride = override || parent.override || undefined;
  const theme = hostOverride ?? declared;
  const resolved = resolveThemeForRuntime(theme);
  // An override inherited from an outer scope is already the key to paint, in that scope's mode.
  const inherited = !override && parent.override ? { key: parent.override, mode: parent.mode } : undefined;
  // A host's own pick names an exact theme and mode (owner 2026-11-16); only a declared theme follows the viewer's mode.
  const picked = override ? { key: override, mode: registryKeyTheme(override, availableThemes)?.mode } : undefined;
  const registry = isThemeRegistryKey(theme)
    ? inherited ?? picked ?? keyInViewerMode(theme, availableThemes, resolvedMode)
    : undefined;
  const vars = registry === undefined && resolved
    ? themeTokensToCssVars(resolved.tokens, resolvedMode, resolved.variants?.dark)
    : undefined;
  return { parent, hostOverride, resolved, resolvedMode, registry, vars };
}

/**
 * Starts the download of a theme's font files as soon as the theme is known, ahead of the canvas that draws with
 * them. `as="fetch"` anonymous, which is how the canvas fetches them.
 */
export function useThemeFontPreload(declared: ThemeRef | undefined, override?: string): void {
  const { registry, vars } = useAppliedTheme(declared, override);
  const key = registry?.key;
  // One string, so the effect reruns when the files change and not on every new variable map.
  const inlineFiles = FONT_FILE_VARS.map((name) => vars?.[name] ?? '').join('\n');
  useEffect(() => {
    const files = key === undefined ? inlineFiles.split('\n') : registryFontFiles(key);
    const held = new Set(Array.from(document.head.querySelectorAll('link[rel="preload"][as="fetch"]'), (el) => el.getAttribute('href')));
    for (const href of new Set(files)) {
      if (href === '' || held.has(href)) continue;
      const link = document.createElement('link');
      link.rel = 'preload';
      link.setAttribute('as', 'fetch');
      link.crossOrigin = 'anonymous';
      link.setAttribute('href', href);
      document.head.appendChild(link);
    }
  }, [key, inlineFiles]);
}

export function OrbitalThemeProvider({ theme: declared, override, children }: OrbitalThemeProviderProps): ReactElement {
  const { parent, hostOverride, resolved, resolvedMode, registry, vars } = useAppliedTheme(declared, override);
  const darkTypeScale = resolvedMode === 'dark' ? resolved?.variants?.dark?.typeScale : undefined;
  useFontImport(darkTypeScale?.fontImport ?? resolved?.tokens.typeScale?.fontImport);

  if (registry) {
    const { key, mode: keyMode } = registry;
    const mode = keyMode ?? parent.mode;
    return (
      <ThemeScopeContext.Provider
        value={hostOverride ? { ...parent, theme: key, mode, vars: undefined, override: key } : { ...parent, theme: key, mode }}
      >
        <Box data-theme={key} className={cn(SURFACE, keyMode)}>
          {children}
        </Box>
      </ThemeScopeContext.Provider>
    );
  }

  if (!resolved || !vars) {
    return <>{children}</>;
  }

  // The CSSProperties cast is required because TS doesn't include `--var`
  // keys in the React CSS type. Plain `as` (not `as unknown as`) — matches
  // the project's no-unknown-cast rule.
  return (
    <ThemeScopeContext.Provider value={{ ...parent, vars: { ...parent.vars, ...vars } }}>
      <Box data-orbital-theme={resolved.name} className={SURFACE} style={vars as CSSProperties}>
        {children}
      </Box>
    </ThemeScopeContext.Provider>
  );
}

OrbitalThemeProvider.displayName = 'OrbitalThemeProvider';
