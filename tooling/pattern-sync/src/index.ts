import { scanAllComponents, getPublicComponentExports } from './scanner.js';
import { parseAllComponents } from './parser.js';
import { syncToRegistry, assertNoOrphanPatterns, writePatternTileGeometry, writeGameFontFamilies } from './writer.js';
import { generatePatternTypes } from './generate-pattern-types-sync.js';
import { writeThemeSheets, writeRuntimeContract } from './themes.js';

const KNOWN_FLAGS = ['--dry-run', '--verbose', '--check', '--help'];
const USAGE = 'usage: pattern-sync [--dry-run] [--verbose] [--check] [--help]\n  --check  regenerate in memory and exit 1 when the committed registry or pattern-types.ts differ';

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(USAGE);
  process.exit(0);
}
const unknown = args.filter((a) => !KNOWN_FLAGS.includes(a));
if (unknown.length > 0) {
  console.error(`unknown argument: ${unknown.join(' ')}\n${USAGE}`);
  process.exit(1);
}

const check = args.includes('--check');
const dryRun = args.includes('--dry-run') || check;
const verbose = args.includes('--verbose');
const drift: string[] | null = check ? [] : null;

const allFiles = scanAllComponents(undefined, true);
const publicExports = getPublicComponentExports();
const files = allFiles.filter((f) => !f.typesOnly && publicExports.has(f.fileName));
const components = parseAllComponents(files, verbose, allFiles, publicExports);
const report = syncToRegistry(components, dryRun, true, drift);
const geometryPath = writePatternTileGeometry(dryRun);
const fontPaths = writeGameFontFamilies(dryRun);
console.log(`parsed ${components.length} components`, report);
console.log(`pattern tile geometry -> ${geometryPath}`);
console.log(`game font families -> ${fontPaths.join(', ')}`);
if (!dryRun) {
  assertNoOrphanPatterns(publicExports);
}
const types = generatePatternTypes(dryRun, drift);
console.log(`${types.patternCount} pattern types -> ${types.outputPath}`);
console.log(`runtime contract -> ${writeRuntimeContract(dryRun, drift)}`);
console.log(`${writeThemeSheets(dryRun, drift)} theme sheets`);
if (drift && drift.length > 0) {
  console.error(`pattern-sync drift: regenerate with pattern-sync\n${drift.join('\n')}`);
  process.exit(1);
}
