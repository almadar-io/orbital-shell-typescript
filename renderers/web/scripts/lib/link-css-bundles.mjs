import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { USE_CLIENT } from './ensure-use-client.mjs';

/** esbuild splits a chunk's imported CSS into its own file and drops the import; put the import back so the app's bundler loads it with the chunk. */
export function linkCssBundles(metafilePath) {
  const { outputs } = JSON.parse(readFileSync(metafilePath, 'utf8'));
  for (const [out, info] of Object.entries(outputs)) {
    if (!info.cssBundle || !out.endsWith('.js')) continue;
    const file = resolve(out);
    const spec = relative(dirname(file), resolve(info.cssBundle));
    const line = `import '${spec.startsWith('.') ? spec : `./${spec}`}';`;
    const source = readFileSync(file, 'utf8');
    if (source.includes(`${line}\n`)) continue;
    const head = source.startsWith(`${USE_CLIENT}\n`) ? `${USE_CLIENT}\n` : '';
    writeFileSync(file, `${head}${line}\n${source.slice(head.length)}`);
  }
}
