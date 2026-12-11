import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { USE_CLIENT } from '../scripts/lib/ensure-use-client.mjs';
import { linkCssBundles } from '../scripts/lib/link-css-bundles.mjs';

function dist(files: Record<string, string>, chunks: Record<string, string | undefined>): string {
  const dir = mkdtempSync(join(tmpdir(), 'css-bundles-'));
  for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, name), source);
  const outputs = Object.fromEntries(Object.entries(chunks).map(([js, css]) => [join(dir, js), css ? { cssBundle: join(dir, css) } : {}]));
  writeFileSync(join(dir, 'metafile-esm.json'), JSON.stringify({ outputs }));
  return dir;
}

describe('linkCssBundles', () => {
  it('imports the stylesheet esbuild split off a chunk, so the app bundles it with the chunk', () => {
    const dir = dist(
      { 'katexPlugin-A.js': "export { default as rehypeKatex } from 'rehype-katex';\n", 'katexPlugin-B.css': '.katex-mathml{position:absolute}' },
      { 'katexPlugin-A.js': 'katexPlugin-B.css', 'katexPlugin-B.css': undefined },
    );
    linkCssBundles(join(dir, 'metafile-esm.json'));
    expect(readFileSync(join(dir, 'katexPlugin-A.js'), 'utf8')).toBe("import './katexPlugin-B.css';\nexport { default as rehypeKatex } from 'rehype-katex';\n");
  });

  it('keeps "use client" first and adds the import once, however often it runs', () => {
    const dir = dist({ 'index.js': `${USE_CLIENT}\nexport const a = 1;\n`, 'index.css': '' }, { 'index.js': 'index.css' });
    linkCssBundles(join(dir, 'metafile-esm.json'));
    linkCssBundles(join(dir, 'metafile-esm.json'));
    expect(readFileSync(join(dir, 'index.js'), 'utf8')).toBe(`${USE_CLIENT}\nimport './index.css';\nexport const a = 1;\n`);
  });

  it('control: a chunk with no stylesheet is left as built', () => {
    const source = "export const b = 2;\n";
    const dir = dist({ 'plain.js': source }, { 'plain.js': undefined });
    linkCssBundles(join(dir, 'metafile-esm.json'));
    expect(readFileSync(join(dir, 'plain.js'), 'utf8')).toBe(source);
  });
});
