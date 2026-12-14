import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { installTestKernel } from './kernel-glue.js';
import { getVocabulary, installedLanguages, registerVocabulary } from '../src/i18n/index.js';
import { installedVocabularyPacks, LanguageDataError, readLanguageBundle } from '../src/language-data.js';

const CORE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STD_ROOT = resolve(CORE_ROOT, '../../../../packages/almadar-std');

function write(path: string, body: string): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, body);
}

function link(target: string, at: string): void {
  mkdirSync(join(at, '..'), { recursive: true });
  if (!existsSync(at)) symlinkSync(target, at);
}

function vocabularyPack(root: string, name: string, code: string, opts: { file?: boolean; orbital?: string } = {}): void {
  const dir = join(root, 'node_modules', name);
  write(join(dir, 'package.json'), JSON.stringify({ name, version: '1.2.0', orbVocabulary: { language: '^1', vocabulary: 'vocabulary.json' } }));
  if (opts.file !== false) {
    write(join(dir, 'vocabulary.json'), JSON.stringify({
      meta: { code, name: `Lang ${code}`, rtl: false },
      keywords: { orbital: opts.orbital ?? `${code}-orbital` },
      orb: { orbitals: `${code}-orbitals` },
      operators: {},
    }));
  }
}

/** A project with the real installed core and std linked in, and an empty user store. */
function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'lang-bundle-'));
  link(CORE_ROOT, join(root, 'node_modules/@almadar/core'));
  link(STD_ROOT, join(root, 'node_modules/@almadar/std'));
  mkdirSync(join(root, 'home'), { recursive: true });
  return root;
}

const envOf = (root: string): NodeJS.ProcessEnv => ({ ...process.env, HOME: join(root, 'home') });

describe('readLanguageBundle', () => {
  it('asks orb for what the installed core and std declare under orbLanguage', () => {
    const root = project();
    const bundle = readLanguageBundle(root, envOf(root));
    expect(bundle.core.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(bundle.core.themes.length).toBeGreaterThan(0);
    expect(bundle.std.language).toMatch(/^=/);
    expect(bundle.vocabularies).toEqual([]);
  });

  it('a project with no installed core fails naming the cause', () => {
    const root = mkdtempSync(join(tmpdir(), 'lang-bundle-'));
    mkdirSync(join(root, 'home'));
    expect(() => readLanguageBundle(root, envOf(root))).toThrow(LanguageDataError);
  });
});

describe('language packs', () => {
  it('every installed package declaring orbVocabulary is a pack, sorted by package name', () => {
    const root = project();
    vocabularyPack(root, '@someone/lolo-qa', 'qa');
    vocabularyPack(root, 'lolo-qb', 'qb');
    const packs = installedVocabularyPacks(root, envOf(root));
    expect(packs.map((p) => [p.package, p.version, p.language, p.vocabulary.meta.code])).toEqual([
      ['@someone/lolo-qa', '1.2.0', '^1', 'qa'],
      ['lolo-qb', '1.2.0', '^1', 'qb'],
    ]);
    expect(readLanguageBundle(root, envOf(root)).vocabularies.map((p) => p.vocabulary.meta.code)).toEqual(['qa', 'qb']);
  });

  it('control: no packs installed is an English-only bundle, not an error', () => {
    const root = project();
    expect(installedVocabularyPacks(root, envOf(root))).toEqual([]);
  });

  it('a project copy of a pack shadows the same package in an outer node_modules', () => {
    const outer = project();
    vocabularyPack(outer, 'lolo-qc', 'qc', { orbital: 'outer-orbital' });
    const inner = join(outer, 'app');
    vocabularyPack(inner, 'lolo-qc', 'qc', { orbital: 'inner-orbital' });
    const packs = installedVocabularyPacks(inner, envOf(outer));
    expect(packs).toHaveLength(1);
    expect(packs[0].vocabulary.keywords.orbital).toBe('inner-orbital');
  });

  it('two packages claiming one language code are refused, naming both', () => {
    const root = project();
    vocabularyPack(root, 'lolo-qd-one', 'qd');
    vocabularyPack(root, 'lolo-qd-two', 'qd');
    expect(() => installedVocabularyPacks(root, envOf(root))).toThrow(/lolo-qd-one[\s\S]*lolo-qd-two|lolo-qd-two[\s\S]*lolo-qd-one/);
  });

  it('edge: a pack whose declared file is missing fails naming the package', () => {
    const root = project();
    vocabularyPack(root, 'lolo-qe', 'qe', { file: false });
    expect(() => installedVocabularyPacks(root, envOf(root))).toThrow(/lolo-qe/);
  });

  it('a read pack registers as a language for this process', async () => {
    await installTestKernel();
    const root = project();
    vocabularyPack(root, 'lolo-qf', 'qf');
    for (const pack of installedVocabularyPacks(root, envOf(root))) registerVocabulary(pack.vocabulary);
    expect(installedLanguages()).toContain('qf');
    expect(getVocabulary('qf').keywords.orbital).toBe('qf-orbital');
  });
});
