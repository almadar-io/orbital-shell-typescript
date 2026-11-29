// `orb resolve` writes repeated records once as `{ "$def": n, "value": … }` (program size, 2026-11-25): the Node host reads its output
// through readDefsJson, so a shared record (a theme's intents) arrives whole, never as an unexpanded `{ "$def": n }`.
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveProgramFile } from '../src/index.js';

function fakeOrb(output: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'orb-defs-'));
  const out = join(dir, 'out.json');
  writeFileSync(out, output);
  const bin = join(dir, 'orb');
  writeFileSync(bin, `#!/bin/sh\ncat '${out}'\n`);
  chmodSync(bin, 0o755);
  return bin;
}

const body = { size: 'sm', slot: 'body', weight: 'normal' };

describe('the Node host reads a resolved program written with $def', () => {
  it('expands a record the program shares into every place that names it', async () => {
    const written = JSON.stringify({ name: 'P', orbitals: [], intents: { bodyDefault: { $def: 0, value: body }, bodyQuiet: { $def: 0 } } });
    const program = await resolveProgramFile('p.orb', process.cwd(), fakeOrb(written));
    expect(program).toMatchObject({ intents: { bodyDefault: body, bodyQuiet: body } });
  });

  it('control: a program written without $def reads as its plain text', async () => {
    const plain = { name: 'P', orbitals: [], intents: { bodyDefault: body, bodyQuiet: body } };
    expect(await resolveProgramFile('p.orb', process.cwd(), fakeOrb(JSON.stringify(plain)))).toEqual(plain);
  });
});
