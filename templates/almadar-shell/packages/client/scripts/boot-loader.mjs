#!/usr/bin/env node
/**
 * Writes the program's boot loader as static HTML (G-CROSS-1056). `tooling/scripts/build-web-client.mjs` bundles this file,
 * with the renderer and its CSS stub, into the shipped `almadar-web-client/boot-loader.mjs`; `orb compile --web-client`
 * runs that bundle with plain node after the client-mode generate and before the web client is copied, and the copy lays
 * `boot-loader.html` before the page's root. The props are the loader the kernel evaluated for the program's default
 * locale: the shell only draws them.
 *
 * Usage: node boot-loader.mjs --props <loader.json> --out <public dir>
 */
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { renderBootLoaderHtml } from '@almadar/shell-web/boot-loader';
import { writeBootLoader } from './boot-loader-lib.mjs';

const { values } = parseArgs({ options: { props: { type: 'string' }, out: { type: 'string' } } });
if (!values.props || !values.out) {
  console.error('usage: boot-loader.mjs --props <loader.json> --out <public dir>');
  process.exit(2);
}
writeBootLoader({ slot: JSON.parse(fs.readFileSync(values.props, 'utf8')), render: renderBootLoaderHtml, publicDir: path.resolve(values.out) });
