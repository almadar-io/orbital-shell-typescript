import * as fs from 'node:fs';
import * as path from 'node:path';
import { REPO_ROOT, PATTERNS_DIR } from './config.js';
import { projectRuntimeContract } from '../../../core/scripts/runtime-contract-projection.js';
import type { PatternsRegistry } from '../../../core/src/patterns/index.js';
import { themeKeys } from '../../../core/src/themes/keys.js';
import { themeTokensToCssVars } from '../../../renderers/web/src/lib/themeTokens.js';

const SHELL = path.join(REPO_ROOT, 'orbital-rust/crates/orbital-shell-typescript');
const THEMES_JSON_DIR = path.join(SHELL, 'core/themes');
const THEMES_CSS_DIR = path.join(SHELL, 'renderers/web/themes');
const FONT_IMPORT_PREFIX = 'https://fonts.googleapis.com/css2?';
const FAMILIES_PER_IMPORT = 24;
/** Themes whose stylesheet comes from std-theme-resolve THEME_CSS_TEXT, not from this generator. */
const ATOM_THEMES: ReadonlySet<string> = new Set(['kflow', 'rawi', 'nata']);

type CssVarParams = Parameters<typeof themeTokensToCssVars>;
type ThemeTokens = CssVarParams[0];
type ThemeVariant = NonNullable<CssVarParams[2]>;

interface ThemeJson {
  name: string;
  tokens: ThemeTokens;
  variants?: { dark?: ThemeVariant };
}

const header = (source: string): string =>
  `/**\n * GENERATED — do not edit by hand.\n * Source: ${source}\n * Regenerate: pnpm --filter @almadar/pattern-sync sync\n */\n\n`;

function loadThemes(): ThemeJson[] {
  return fs
    .readdirSync(THEMES_JSON_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(THEMES_JSON_DIR, f), 'utf8')) as ThemeJson)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function block(theme: ThemeJson, mode: 'light' | 'dark'): string {
  const vars = themeTokensToCssVars(theme.tokens, mode, theme.variants?.dark);
  const body = Object.entries(vars).map(([k, v]) => `    ${k}: ${v};`).join('\n');
  return `[data-theme="${theme.name}-${mode}"] {\n${body}\n}\n`;
}

const numericKey = (s: string): number[] => s.split(',').map((p) => parseFloat(p));
function compareTuples(a: string, b: string): number {
  const x = numericKey(a);
  const y = numericKey(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

function fontImports(themes: ThemeJson[]): string {
  const merged = new Map<string, Map<string, Set<string>>>();
  const add = (url: string | undefined): void => {
    if (!url) return;
    if (!url.startsWith(FONT_IMPORT_PREFIX)) throw new Error(`fontImport is not a Google Fonts css2 URL: ${url}`);
    for (const part of url.slice(FONT_IMPORT_PREFIX.length).split('&')) {
      if (!part.startsWith('family=')) continue;
      const spec = part.slice('family='.length);
      const colon = spec.indexOf(':');
      const family = colon < 0 ? spec : spec.slice(0, colon);
      const rest = colon < 0 ? '' : spec.slice(colon + 1);
      const at = rest.indexOf('@');
      const axes = at < 0 ? '' : rest.slice(0, at);
      const tuples = at < 0 ? [] : rest.slice(at + 1).split(';');
      const byAxes = merged.get(family) ?? new Map<string, Set<string>>();
      const set = byAxes.get(axes) ?? new Set<string>();
      for (const t of tuples) set.add(t);
      byAxes.set(axes, set);
      merged.set(family, byAxes);
    }
  };
  for (const t of themes) {
    add(t.tokens.typeScale?.fontImport);
    add(t.variants?.dark?.typeScale?.fontImport);
  }
  const render = (family: string, axes: string, tuples: Set<string>): string =>
    axes === '' ? family : `${family}:${axes}@${[...tuples].sort(compareTuples).join(';')}`;
  const primary: string[] = [];
  const extra: string[] = [];
  for (const family of [...merged.keys()].sort()) {
    const sets = [...merged.get(family)!.entries()].sort(
      ([a], [b]) => a.split(',').length - b.split(',').length || (a < b ? -1 : a > b ? 1 : 0),
    );
    sets.forEach(([axes, tuples], i) => (i === 0 ? primary : extra).push(render(family, axes, tuples)));
  }
  const url = (specs: string[]): string =>
    `@import url("${FONT_IMPORT_PREFIX}${specs.map((s) => `family=${s}`).join('&')}&display=swap");\n`;
  let out = '';
  for (let i = 0; i < primary.length; i += FAMILIES_PER_IMPORT) out += url(primary.slice(i, i + FAMILIES_PER_IMPORT));
  for (const e of extra) out += url([e]);
  return out;
}

/** Every generated theme sheet, keyed by absolute path. */
export function generateThemeSheets(): Map<string, string> {
  const themes = loadThemes();
  const out = new Map<string, string>();
  for (const t of themes.filter((x) => !ATOM_THEMES.has(x.name))) {
    const keys = themeKeys(t);
    const blocks = (['light', 'dark'] as const).filter((mode) => keys.includes(`${t.name}-${mode}`)).map((mode) => block(t, mode));
    out.set(
      path.join(THEMES_CSS_DIR, `${t.name}.css`),
      header(`orbital-rust/crates/orbital-shell-typescript/core/themes/${t.name}.json`) + blocks.join('\n'),
    );
  }
  out.set(
    path.join(THEMES_CSS_DIR, '_fonts.css'),
    header('orbital-rust/crates/orbital-shell-typescript/core/themes/*.json') + fontImports(themes),
  );
  out.set(
    path.join(THEMES_CSS_DIR, '_presets.css'),
    header('orbital-rust/crates/orbital-shell-typescript/core/themes/*.json') +
      themes.map((t) => `@import "./${t.name}.css";\n`).join(''),
  );
  return out;
}

/** Writes the sheets (or, with `drift`, lists the ones that differ from disk). Returns the count. */
export function writeThemeSheets(dryRun: boolean, drift: string[] | null = null): number {
  const sheets = generateThemeSheets();
  for (const [file, text] of sheets) {
    const onDisk = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (drift && onDisk !== text) drift.push(file);
    if (!dryRun && onDisk !== text) fs.writeFileSync(file, text);
  }
  return sheets.size;
}

/** `patterns-runtime-contract.json`: the projection of the committed registry, one line. */
export function writeRuntimeContract(dryRun: boolean, drift: string[] | null = null): string {
  const registry: PatternsRegistry = JSON.parse(fs.readFileSync(path.join(PATTERNS_DIR, 'patterns-registry.json'), 'utf8'));
  const text = `${JSON.stringify(projectRuntimeContract(registry))}\n`;
  const file = path.join(PATTERNS_DIR, 'patterns-runtime-contract.json');
  const onDisk = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (drift && onDisk !== text) drift.push(file);
  if (!dryRun && onDisk !== text) fs.writeFileSync(file, text);
  return file;
}
