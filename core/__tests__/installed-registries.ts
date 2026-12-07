import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { behaviorRegistryDir, discoverBehaviorPackages, resolveOrbBinary } from '../src/behavior-package.js';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The binary `orb` runs as. The `~/bin/orb-dev` wrapper execs `$HOME/bin/orb-dev.bin`, which a call that overrides HOME
 *  cannot find, so the wrapper's declared target beside it is used when it exists. */
export function unwrappedOrbBinary(bin: string): string {
  const target = path.join(path.dirname(bin), 'orb-dev.bin');
  return path.basename(bin) === 'orb-dev' && existsSync(target) ? target : bin;
}

/** The lowered `.orb` tree of each named behavior package installed for this
 *  package, keyed by package name; one not installed (a standalone clone) is absent. */
export function installedRegistries(names: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const pkg of discoverBehaviorPackages(here, { orbBin: unwrappedOrbBinary(resolveOrbBinary(here)) })) {
    if (names.includes(pkg.name)) out.set(pkg.name, behaviorRegistryDir(pkg));
  }
  return out;
}
