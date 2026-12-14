import { describe, expect, it } from 'vitest';
import { scanAllComponents, getPublicComponentExports } from './scanner.js';
import { parseAllComponents } from './parser.js';
import { syncToRegistry } from './writer.js';
import { writeRuntimeContract } from './themes.js';
import { generatePatternTypes } from './generate-pattern-types-sync.js';

describe('committed pattern output', () => {
  it('registry, mapping, contracts and pattern-types.ts equal what the generator writes', () => {
    const allFiles = scanAllComponents(undefined, true);
    const publicExports = getPublicComponentExports();
    const files = allFiles.filter((f) => !f.typesOnly && publicExports.has(f.fileName));
    const components = parseAllComponents(files, false, allFiles, publicExports);
    const drift: string[] = [];
    syncToRegistry(components, true, true, drift);
    generatePatternTypes(true, drift);
    writeRuntimeContract(true, drift);
    expect(drift).toEqual([]);
  });
});
