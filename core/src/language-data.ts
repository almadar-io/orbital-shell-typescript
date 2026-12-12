/**
 * The language-data bundle a host without `node_modules` (a browser running the
 * wasm `orb` clients) hands to `install_language` — TS mirror of
 * `orbital_core::language_data::install_language_bundle`. Asked of the
 * installed `orb` (`orb language-data bundle|packs`), which reads the installed
 * `@almadar/core`, `@almadar/std` and language packs natively
 * (`docs/Almadar_Behavior_Packages.md` §14); this file never walks `node_modules`.
 *
 * Node-only (spawns `orb`): exported from the
 * `@almadar/core/language-data` subpath only (the `fixtures` precedent).
 *
 * @packageDocumentation
 */
import { spawnSync } from 'node:child_process';

import { z } from 'zod';

import { resolveOrbBinary } from './behavior-package.js';
import { parseVocabularyPack, type VocabularyPack } from './i18n/index.js';
import type { ThemeDefinition } from './types/domain.js';
import type { JsonValue } from './types/json.js';

/** One installed language pack: the npm package declaring `orbVocabulary` and its vocabulary. */
export interface InstalledVocabularyPack {
  package: string;
  version: string;
  /** The language versions the pack is written for (`orbVocabulary.language`). */
  language: string;
  vocabulary: VocabularyPack;
}

export interface LanguageBundle {
  core: {
    version: string;
    /** The language version core provides (`orbLanguage.version`). */
    language: string;
    patterns: JsonValue;
    componentMapping: JsonValue;
    eventContracts: JsonValue;
    services: JsonValue;
    bindingRules: JsonValue;
    programTypes: JsonValue;
    protocols: JsonValue;
    themes: ThemeDefinition[];
  };
  std: {
    version: string;
    /** The language versions std is written for (`orbLanguage.language`). */
    language: string;
    operators: JsonValue;
  };
  /** Every installed language pack ({@link installedVocabularyPacks}); English is built in. */
  vocabularies: InstalledVocabularyPack[];
}

export class LanguageDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LanguageDataError';
  }
}

const jsonValue: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValue), z.record(z.string(), jsonValue)]),
);

const packRow = z.object({ package: z.string(), version: z.string(), language: z.string(), vocabulary: z.unknown() });

const bundleShape = z.object({
  core: z.object({
    version: z.string(),
    language: z.string(),
    patterns: jsonValue,
    componentMapping: jsonValue,
    eventContracts: jsonValue,
    services: jsonValue,
    bindingRules: jsonValue,
    programTypes: jsonValue,
    protocols: jsonValue,
    themes: z.array(z.custom<ThemeDefinition>((value) => typeof value === 'object' && value !== null)),
  }),
  std: z.object({ version: z.string(), language: z.string(), operators: jsonValue }),
  vocabularies: z.array(packRow),
});

/** The `orb language-data <what>` answer for the packages installed from `fromDir` (`env.HOME/.orb` is the user store). */
function askOrb(what: 'packs' | 'bundle', fromDir: string, env: NodeJS.ProcessEnv): string {
  const run = spawnSync(resolveOrbBinary(fromDir), ['language-data', what], { cwd: fromDir, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (run.error) throw new LanguageDataError(`orb language-data ${what}: ${run.error.message}`);
  if (run.status !== 0) throw new LanguageDataError(`orb language-data ${what} (from ${fromDir}) failed: ${run.stderr.trim()}`);
  return run.stdout;
}

function toPacks(rows: z.infer<typeof packRow>[]): InstalledVocabularyPack[] {
  return rows.map((row) => ({
    package: row.package,
    version: row.version,
    language: row.language,
    vocabulary: parseVocabularyPack(row.vocabulary, `${row.package} (orb language-data)`),
  }));
}

/**
 * Every installed language pack, as `orb language-data packs` answers (the one discovery,
 * `orbital-core` `i18n::packs::discover_vocabulary_packs`). Register them with `registerVocabulary`
 * from `@almadar/core/i18n` (each subpath is its own bundle, so registration must go through the
 * caller's i18n import).
 */
export function installedVocabularyPacks(fromDir: string, env: NodeJS.ProcessEnv = process.env): InstalledVocabularyPack[] {
  return toPacks(z.array(packRow).parse(JSON.parse(askOrb('packs', fromDir, env))));
}

/** The language bundle for the `@almadar/core`, `@almadar/std` and language packs installed for `fromDir`, as `orb language-data bundle` answers. */
export function readLanguageBundle(fromDir: string, env: NodeJS.ProcessEnv = process.env): LanguageBundle {
  const parsed = bundleShape.parse(JSON.parse(askOrb('bundle', fromDir, env)));
  return { core: parsed.core, std: parsed.std, vocabularies: toPacks(parsed.vocabularies) };
}
