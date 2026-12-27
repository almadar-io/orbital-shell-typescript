#!/usr/bin/env node
/**
 * Prerender a built site: serve `dist/` (unknown paths fall back to
 * index.html, like the host), visit every static route the compiler listed
 * in routes.json in a headless browser, and write each route's rendered HTML
 * to `dist/<route>/index.html`, plus sitemap.xml and robots.txt. `--origin`
 * fills in an origin the manifest does not declare.
 *
 * A page compiled with --shell-origin loads the shell from that origin; --shell-origin with --shell-dir (the compile's
 * web-shell folder) serves those requests from disk, since the shell build is published only after the prerender.
 *
 * Usage: node scripts/prerender.mjs --routes ../../routes.json --origin https://orb.almadar.io [--dist dist] [--shell-origin <url> --shell-dir <dir>]
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import { TRAIT_MOUNT_ERROR_TESTID } from '@almadar/core';
import { documentFiles, sitemap, robots, scenesReady, startFailures, readySnapshot, leaksLocalOrigin, shellFile } from './prerender-lib.mjs';
import { APP_SHELL } from './route-documents.mjs';

const { values } = parseArgs({
  options: { routes: { type: 'string' }, origin: { type: 'string' }, dist: { type: 'string', default: 'dist' }, 'shell-origin': { type: 'string' }, 'shell-dir': { type: 'string' } },
});
if (!values.routes || !values.origin) {
  console.error('usage: prerender.mjs --routes <routes.json> --origin <https://site> [--dist dist]');
  process.exit(2);
}
const dist = path.resolve(values.dist);
const loaded = JSON.parse(fs.readFileSync(values.routes, 'utf8'));
const manifest = { ...loaded, site: { origin: values.origin, ...(loaded.site ?? {}) } };
const routes = manifest.routes;
const shell = fs.readFileSync(path.join(dist, fs.existsSync(path.join(dist, APP_SHELL)) ? APP_SHELL : 'index.html'));
const types = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

const server = http.createServer((req, res) => {
  const url = decodeURIComponent((req.url ?? '/').split('?')[0]);
  const file = path.join(dist, url);
  if (file.startsWith(dist) && fs.existsSync(file) && fs.statSync(file).isFile()) {
    res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
    res.end(fs.readFileSync(file));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(shell);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const local = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch();
const failures = [];
const rendered = new Map();
for (const route of routes) {
  const files = documentFiles(route);
  if (files.length === 0) continue;
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  if (values['shell-origin'] && values['shell-dir']) {
    await page.route(`${values['shell-origin'].replace(/\/+$/, '')}/**`, (r) => {
      const file = shellFile(r.request().url(), values['shell-origin'], values['shell-dir']);
      if (file === null || !fs.existsSync(file)) return r.fulfill({ status: 404 });
      return r.fulfill({ status: 200, path: file, headers: { 'access-control-allow-origin': '*' } });
    });
  }
  await page.goto(local + route.path, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => !document.querySelector('[data-loading-state]'), null, { timeout: 15000 });
  // A canvas page holds its text in the canvas mirror only once its program has laid it out.
  const laidOut = await page.waitForFunction(scenesReady, null, { timeout: 30000 }).then(() => true, () => false);
  if (!laidOut) failures.push(`${route.path}: a scene canvas never said its program laid it out (data-orb-ready)`);
  if (errors.length > 0) failures.push(`${route.path}: ${errors.join(' | ')}`);
  for (const said of await page.evaluate(startFailures, TRAIT_MOUNT_ERROR_TESTID)) failures.push(`${route.path}: ${said}`);
  const html = await page.evaluate(readySnapshot);
  if (leaksLocalOrigin(html, local)) failures.push(`${route.path}: the written page names the prerender server ${local}`);
  for (const file of files) rendered.set(file, html);
  await page.close();
}
await browser.close();
server.close();

if (failures.length > 0) {
  console.error(`prerender: ${failures.length} problem(s) on the rendered pages:\n${failures.join('\n')}`);
  process.exit(1);
}
for (const [out, html] of rendered) {
  fs.mkdirSync(path.dirname(path.join(dist, out)), { recursive: true });
  fs.writeFileSync(path.join(dist, out), html);
}
fs.writeFileSync(path.join(dist, 'sitemap.xml'), sitemap(manifest));
fs.writeFileSync(path.join(dist, 'robots.txt'), robots(manifest));
console.log(`prerender: ${rendered.size} file(s) written to ${dist}`);
