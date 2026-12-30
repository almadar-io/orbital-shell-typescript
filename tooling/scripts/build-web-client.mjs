#!/usr/bin/env node
/**
 * Builds the program-independent web client `orb serve` hands out: the `almadar-shell` template's client, built
 * once with ALMADAR_GENERIC_CLIENT=1 into `templates/almadar-web-client/` (shipped beside the shell binary by
 * `package-program.mjs`). Each program's files (`client.json`, `themes.css`, `locales/`, and the content-named
 * program and language data under `assets/` that `client.json` names) are served next to it at run time.
 * Its asset base is relative (`./`), so its assets, the wasm included, resolve relative to the shell: `orb compile --web-client`
 * roots its pages at `/` when it copies the whole shell, and names the shell's published build with `--shell-origin`.
 *
 *   node tooling/scripts/build-web-client.mjs                       released @almadar/* from the template's lockfile
 *   node tooling/scripts/build-web-client.mjs --workspace <root>    the monorepo's @almadar/* sources, linked
 *   ... --profiling --out <dir>                                       a production build left unminified, so a browser
 *                                                                      profile names its functions; never shipped
 *
 *   ... --workspace <root> --styles                                    also refresh the committed style list first
 *
 *   ... --workspace <root> --built                                     the workspace packages are built already: their dist is
 *                                                                      bundled as it is (the release builds each package once)
 *
 * The bundled CSS carries the classes the template's committed tailwind-content.txt lists. With --styles,
 * `orb tailwind-content` first rewrites it from every behavior resolved from <root> (slow, G-STD-802): run it when a
 * behavior uses a class no behavior used before; the release passes it (release.json). Without --workspace the committed
 * list is used: the private behaviors it is generated from are not installable there.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};
const out = path.resolve(flag('--out') ?? path.join(repo, 'templates', 'almadar-web-client'));
const workspace = flag('--workspace');
const profiling = args.includes('--profiling');
const styles = args.includes('--styles');
const builtAlready = args.includes('--built');
if (styles && workspace === undefined) throw new Error('--styles reads the behaviors of a workspace: name it with --workspace <root>');
if (builtAlready && workspace === undefined) throw new Error('--built bundles the packages of a workspace: name it with --workspace <root>');
if (profiling && flag('--out') === undefined) throw new Error('--profiling builds a client that is never shipped: name its --out');

/** The monorepo folder of each @almadar package the client depends on. */
const WORKSPACE_PACKAGES = {
  '@almadar/core': 'orbital-rust/crates/orbital-shell-typescript/core',
  '@almadar/kernel': 'orbital-rust/crates/orbital-wasm/js',
  '@almadar/logger': 'orbital-rust/crates/orbital-shell-typescript/runtime/logger',
  '@almadar/syntax': 'orbital-rust/crates/orbital-shell-typescript/tooling/syntax',
  '@almadar/shell-browser': 'orbital-rust/crates/orbital-shell-typescript/hosts/browser',
  '@almadar/shell-runtime': 'orbital-rust/crates/orbital-shell-typescript/runtime/kernel',
  '@almadar/shell-web': 'orbital-rust/crates/orbital-shell-typescript/renderers/web',
  '@almadar/shell-node': 'orbital-rust/crates/orbital-shell-typescript/hosts/node',
  '@almadar/std': 'packages/almadar-std',
  '@almadar/eslint-plugin': 'orbital-rust/crates/orbital-shell-typescript/tooling/eslint',
};

// pnpm is a .cmd shim on Windows, which only a shell resolves.
const run = (cmd, argv, cwd, env = {}) => execFileSync(cmd, argv, { cwd, stdio: 'inherit', env: { ...process.env, ...env }, shell: process.platform === 'win32' });

const tailwindContent = path.join(repo, 'templates', 'almadar-shell', 'packages', 'client', 'tailwind-content.txt');
// A workspace build is a dev build, and the dev binary is orb-dev (orb is only the installed release).
if (styles) run(process.env.ORB_BIN ?? 'orb-dev', ['tailwind-content', '--out', tailwindContent], path.resolve(workspace));
// Linked packages are bundled from their dist/, so a workspace build rebuilds the renderer and the workspace packages it re-exports first (G-ORB-694).
if (workspace !== undefined && !builtAlready) run('pnpm', ['--filter', '@almadar/shell-web...', 'build'], path.resolve(workspace));

const staging = `${out}.staging-${process.pid}`;
const retired = `${out}.retired-${process.pid}`;
fs.rmSync(staging, { recursive: true, force: true });
fs.rmSync(retired, { recursive: true, force: true });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'almadar-web-client-'));
try {
  fs.cpSync(path.join(repo, 'templates', 'almadar-shell'), scratch, {
    recursive: true,
    filter: (p) => !['node_modules', 'dist', '.turbo'].includes(path.basename(p)),
  });
  const client = path.join(scratch, 'packages', 'client');
  if (workspace === undefined) {
    run('pnpm', ['install', '--frozen-lockfile', '--filter', '@almadar/shell-client...'], scratch);
  } else {
    const root = path.resolve(workspace);
    const manifestPath = path.join(scratch, 'package.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    for (const [name, dir] of Object.entries(WORKSPACE_PACKAGES)) {
      const at = path.join(root, dir);
      if (!fs.existsSync(path.join(at, 'package.json'))) throw new Error(`${name}: no package at ${at}`);
      manifest.pnpm.overrides[name] = `link:${at}`;
    }
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    // The template lockfile stays: only the linked packages re-resolve, every other dependency keeps its locked version.
    run('pnpm', ['install', '--no-frozen-lockfile', '--ignore-scripts', '--filter', '@almadar/shell-client...'], scratch);
  }
  run('pnpm', ['exec', 'tsc', '--noEmit'], client);
  // Readers (the launchpad service) serve `out` while this runs: build beside it, then swap by rename so they
  // only ever see a complete directory. rename(2) cannot replace a non-empty directory, so the old one moves aside first.
  fs.mkdirSync(path.dirname(out), { recursive: true });
  run('pnpm', ['exec', 'vite', 'build', '--outDir', staging, '--emptyOutDir', ...(profiling ? ['--minify', 'false'] : [])], client, { ALMADAR_GENERIC_CLIENT: '1', ALMADAR_SHELL_BASE: './', NODE_OPTIONS: '--max-old-space-size=6144' });
  // The boot loader producer `orb compile --web-client` runs with plain node: self-contained, so an installed shell needs no vite or sources.
  const vite = await import(pathToFileURL(createRequire(path.join(client, 'package.json')).resolve('vite')).href);
  const emptyCss = { name: 'empty-css', enforce: 'pre', resolveId: (id) => (id.endsWith('.css') ? `\0empty:${id}` : null), load: (id) => (id.startsWith('\0empty:') ? 'export default ""' : null) };
  await vite.build({
    root: client,
    configFile: false,
    logLevel: 'warn',
    plugins: [emptyCss],
    ssr: { noExternal: true },
    build: { ssr: path.join(client, 'scripts', 'boot-loader.mjs'), outDir: staging, emptyOutDir: false, minify: false, rollupOptions: { output: { format: 'es', entryFileNames: 'boot-loader.mjs' } } },
  });
  if (fs.existsSync(out)) fs.renameSync(out, retired);
  fs.renameSync(staging, out);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.rmSync(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  fs.rmSync(retired, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
