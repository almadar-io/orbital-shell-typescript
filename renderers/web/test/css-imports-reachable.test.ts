import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkCssBundles } from '../scripts/lib/link-css-bundles.mjs';

const root = resolve(__dirname, '..');
const { build } = createRequire(createRequire(join(root, 'package.json')).resolve('tsup'))('esbuild') as typeof import('esbuild');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'node_modules' ? [] : sources(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|d)\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Every source module that imports a stylesheet, with the stylesheet's specifier. */
function cssImporters(): { file: string; spec: string }[] {
  return sources(join(root, 'src')).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/^import\s+'([^']+\.css)';/gm)].map((m) => ({ file, spec: m[1] })),
  );
}

describe('every source `import "*.css"` reaches the page through its JS chunk', () => {
  it('finds the stylesheet imports the build has to keep', () => {
    expect(cssImporters().length).toBeGreaterThan(0);
  });

  it('after the build and linkCssBundles, the chunk holding each importing module imports the stylesheet esbuild split off', async () => {
    const importers = cssImporters();
    const outdir = mkdtempSync(join(tmpdir(), 'css-reachable-'));
    const result = await build({
      entryPoints: Object.fromEntries(importers.map(({ file }) => [basename(file).replace(/\.tsx?$/, ''), file])),
      outdir,
      bundle: true,
      splitting: true,
      format: 'esm',
      metafile: true,
      write: true,
      jsx: 'automatic',
      logLevel: 'silent',
      plugins: [{
        name: 'bare-imports-external',
        setup(b) {
          b.onResolve({ filter: /^[^./]/ }, (args) => (args.path.endsWith('.css') ? undefined : { path: args.path, external: true }));
        },
      }],
    });
    const metafile = join(outdir, 'metafile-esm.json');
    await import('node:fs').then(({ writeFileSync }) => writeFileSync(metafile, JSON.stringify(result.metafile)));
    linkCssBundles(metafile);

    const chunks = Object.keys(result.metafile.outputs)
      .filter((out) => out.endsWith('.js'))
      .map((out) => ({ path: resolve(out), source: readFileSync(resolve(out), 'utf8') }));
    for (const { file, spec } of importers) {
      const wanted = spec.startsWith('.') ? relative(process.cwd(), resolve(dirname(file), spec)) : spec;
      const sheets = Object.entries(result.metafile.outputs).filter(
        ([out, info]) => out.endsWith('.css') && Object.keys(info.inputs).some((input) => (spec.startsWith('.') ? input === wanted : input.endsWith(wanted))),
      );
      expect(sheets.length, `${relative(root, file)}: ${spec} is in no stylesheet the build wrote`).toBeGreaterThan(0);
      const imported = sheets.some(([css]) =>
        chunks.some((chunk) => chunk.source.includes(`import '${`./${relative(dirname(chunk.path), resolve(css))}`}';`)),
      );
      expect(imported, `${relative(root, file)}: no JS chunk imports the stylesheet holding ${spec}, so the page never loads it`).toBe(true);
    }
  }, 120_000);
});
