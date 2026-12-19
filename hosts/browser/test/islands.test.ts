import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { islandRunner, type IslandRun } from '../src/islands.js';

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const islandsJson = readFileSync(new URL('./fixtures/islands.json', import.meta.url), 'utf8');
const key = z.array(z.object({ key: z.string() })).parse(JSON.parse(islandsJson))[0].key;

function ran(run: IslandRun, input: Uint8Array): Uint8Array {
  const answered = run(key, input, Number.MAX_SAFE_INTEGER);
  if (answered === undefined) throw new Error('the island trapped');
  return answered.memory;
}

function answer(memory: Uint8Array): Uint8Array {
  const view = new DataView(memory.buffer, memory.byteOffset, memory.byteLength);
  const at = view.getUint32(8, true);
  const list = view.getUint32(at, true);
  const length = view.getUint32(at + 4, true);
  return memory.slice(list, list + length * 64);
}

const text = (value: string): number[] => [value.length, ...Array.from(value, (c) => c.charCodeAt(0))];
const section = (id: number, body: number[]): number[] => [id, body.length, ...body];
const callIsland = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0,
  ...section(1, [3, 0x60, 2, 0x7f, 0x7f, 1, 0x7f, 0x60, 2, 0x7c, 0x7c, 1, 0x7c, 0x60, 1, 0x7f, 1, 0x7f]),
  ...section(2, [2, ...text('kernel'), ...text('call'), 0, 0, ...text('kernel'), ...text('pow'), 0, 1]),
  ...section(3, [2, 2, 2]),
  ...section(5, [1, 0, 1]),
  ...section(6, [2, 0x7f, 1, 0x41, 0xc0, 0, 0x0b, 0x7e, 1, 0x42, 0, 0x0b]),
  ...section(7, [5, ...text('memory'), 2, 0, ...text('alloc'), 0, 2, ...text('run'), 0, 3, ...text('heap'), 3, 0, ...text('steps_left'), 3, 1]),
  ...section(10, [2, 4, 0, 0x41, 0x20, 0x0b, 8, 0, 0x41, 0, 0x41, 0x10, 0x10, 0, 0x0b]),
]);

const noGlue = { islandCallRegister: (): number => 0, islandCall: (): undefined => undefined };

describe('islandRunner kernel.call', () => {
  it('links kernel.call through the kernel glue with the registered call handle, its memory and its alloc, and writes the answer back', async () => {
    const seen: { handle: number; argsPtr: number; allocated: number }[] = [];
    const call = { opId: 7, args: [{ machine: 'float' }], result: { machine: 'float' } };
    const registered: string[] = [];
    const json = JSON.stringify([{ key: 'k', wasm: btoa(String.fromCharCode(...callIsland)), calls: [call] }]);
    const { run } = await islandRunner(json, Math.pow, {
      islandCallRegister: (callJson) => registered.push(callJson) + 41,
      islandCall: (handle, _memory, argsPtr, alloc) => {
      seen.push({ handle, argsPtr, allocated: alloc(8) });
      return { origin: 40, bytes: new Uint8Array([1, 2, 3]) };
      },
    });
    const answered = run('k', new Uint8Array(8), 100);
    expect(seen).toEqual([{ handle: 42, argsPtr: 16, allocated: 32 }]);
    expect(registered).toEqual([JSON.stringify(call)]);
    expect(Array.from(answered?.memory.slice(40, 43) ?? [])).toEqual([1, 2, 3]);
  });
});

describe('islandRunner', () => {
  it('runs the island of a key on its input and answers its memory, holding what evaluation answers', async () => {
    const { run } = await islandRunner(islandsJson, Math.pow, noGlue);
    expect(answer(ran(run, fixture('island-settles.bin')))).toEqual(fixture('island-settled.bin'));
  });

  it('answers undefined when the island traps, and the next run still answers', async () => {
    const { run } = await islandRunner(islandsJson, Math.pow, noGlue);
    expect(run(key, fixture('island-traps.bin'), Number.MAX_SAFE_INTEGER)).toBeUndefined();
    expect(answer(ran(run, fixture('island-settles.bin')))).toEqual(fixture('island-settled.bin'));
  });

  it('runs an island learned after the runner was made, and ignores a key already known', async () => {
    const { run, learn } = await islandRunner('[]', Math.pow, noGlue);
    expect(run(key, fixture('island-settles.bin'), 100)).toBeUndefined();
    await learn(islandsJson);
    await learn(islandsJson);
    expect(answer(ran(run, fixture('island-settles.bin')))).toEqual(fixture('island-settled.bin'));
  });

  it('control: a key the asset does not list answers undefined', async () => {
    const { run } = await islandRunner(islandsJson, Math.pow, noGlue);
    expect(run('no-such-island', fixture('island-settles.bin'))).toBeUndefined();
  });
});
