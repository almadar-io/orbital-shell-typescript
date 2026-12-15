import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { islandRunner, type IslandRun } from '../src/islands.js';

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const islandsJson = readFileSync(new URL('./fixtures/islands.json', import.meta.url), 'utf8');
const key = z.array(z.object({ key: z.string() })).parse(JSON.parse(islandsJson))[0].key;

function ran(run: IslandRun, input: Uint8Array): Uint8Array {
  const memory = run(key, input);
  if (memory === undefined) throw new Error('the island trapped');
  return memory;
}

function answer(memory: Uint8Array): Uint8Array {
  const view = new DataView(memory.buffer, memory.byteOffset, memory.byteLength);
  const at = view.getUint32(8, true);
  const list = view.getUint32(at, true);
  const length = view.getUint32(at + 4, true);
  return memory.slice(list, list + length * 64);
}

describe('islandRunner', () => {
  it('runs the island of a key on its input and answers its memory, holding what evaluation answers', async () => {
    const run = await islandRunner(islandsJson, Math.pow);
    expect(answer(ran(run, fixture('island-settles.bin')))).toEqual(fixture('island-settled.bin'));
  });

  it('answers undefined when the island traps, and the next run still answers', async () => {
    const run = await islandRunner(islandsJson, Math.pow);
    expect(run(key, fixture('island-traps.bin'))).toBeUndefined();
    expect(answer(ran(run, fixture('island-settles.bin')))).toEqual(fixture('island-settled.bin'));
  });

  it('control: a key the asset does not list answers undefined', async () => {
    const run = await islandRunner(islandsJson, Math.pow);
    expect(run('no-such-island', fixture('island-settles.bin'))).toBeUndefined();
  });
});
