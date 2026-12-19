/**
 * Compiled islands for a browser host (P-039): the program's `islands` asset names each island's WebAssembly module
 * by the key the kernel asks for. The host compiles each module once and runs it when the kernel asks; when an island
 * answers is the kernel's decision.
 *
 * @packageDocumentation
 */

import { z } from 'zod';

/** The memory of a run up to its heap's top and the steps it used. */
export interface IslandAnswer {
  readonly memory: Uint8Array;
  readonly used: number;
}

/** Runs the island of `key` with `input` written from address 0 and `left` in `steps_left`: `{ memory, used }`, or `undefined` when it trapped. */
export type IslandRun = (key: string, input: Uint8Array, left: number) => IslandAnswer | undefined;

const IslandModulesSchema = z.array(z.object({ key: z.string().min(1), wasm: z.string(), calls: z.array(z.json()).default([]) }));

/** Takes in the islands of `specsJson` added after the runner was made; a key already known is ignored. Settles when their modules are compiled. */
export type IslandLearn = (specsJson: string) => Promise<void>;

/** The runner of the islands and the way to teach it more. */
export interface IslandRunner {
  readonly run: IslandRun;
  readonly learn: IslandLearn;
}

/** The kernel's answer to one `kernel.call`: where to write the result and its bytes, or `undefined` for a trap. */
export interface IslandCallAnswer {
  readonly origin: number;
  readonly bytes: Uint8Array;
}

/** The kernel's call glue: each island call is registered once (`islandCallRegister`) and answered by its handle (`islandCall`), `memory` a view of the island's memory (never copied), `alloc` its allocator. */
export interface IslandCallGlue {
  islandCallRegister(callJson: string): number;
  islandCall(handle: number, memory: Uint8Array, argsPtr: number, alloc: (size: number) => number): IslandCallAnswer | undefined;
}

interface Island {
  readonly memory: WebAssembly.Memory;
  readonly run: (heapBase: number) => number;
  readonly heap: WebAssembly.Global;
  readonly stepsLeft: WebAssembly.Global;
}

function exportsOf(instance: WebAssembly.Instance): Island {
  const { memory, run, heap, steps_left: stepsLeft } = instance.exports;
  if (
    !(memory instanceof WebAssembly.Memory) ||
    typeof run !== 'function' ||
    !(heap instanceof WebAssembly.Global) ||
    !(stepsLeft instanceof WebAssembly.Global)
  ) {
    throw new Error('island: the module does not export memory, run, heap and steps_left');
  }
  return { memory, run: (heapBase) => Number(run(heapBase)), heap, stepsLeft };
}

function bytesOf(base64: string): Uint8Array<ArrayBuffer> {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

/** The runner of the islands in `islandsJson`, each importing `pow` (the kernel's `islandPow`) as `kernel.pow` and `call` (via the kernel's `islandCall`) as `kernel.call`. */
export async function islandRunner(
  islandsJson: string,
  pow: (base: number, exp: number) => number,
  glue: IslandCallGlue,
): Promise<IslandRunner> {
  const compiled = new Map<string, WebAssembly.Module>();
  const handles = new Map<string, number[]>();
  const learn: IslandLearn = async (specsJson) => {
    const fresh = IslandModulesSchema.parse(JSON.parse(specsJson)).filter(({ key }) => !compiled.has(key));
    for (const { key, calls } of fresh) handles.set(key, calls.map((call) => glue.islandCallRegister(JSON.stringify(call))));
    await Promise.all(fresh.map(async ({ key, wasm }) => { compiled.set(key, await WebAssembly.compile(bytesOf(wasm))); }));
  };
  await learn(islandsJson);
  const instances = new Map<string, Island>();
  const run: IslandRun = (key, input, left) => {
    const module = compiled.get(key);
    if (module === undefined) return undefined;
    let island = instances.get(key);
    if (island === undefined) {
      const kernelCall = (index: number, argsPtr: number): number => {
        const handle = handles.get(key)?.[index];
        const { exports } = instance;
        if (handle === undefined || !(exports.memory instanceof WebAssembly.Memory) || typeof exports.alloc !== 'function') return 0;
        const alloc = exports.alloc;
        const answer = glue.islandCall(handle, new Uint8Array(exports.memory.buffer), argsPtr, (size) => Number(alloc(size)));
        if (answer === undefined) return 0;
        new Uint8Array(exports.memory.buffer).set(answer.bytes, answer.origin);
        return answer.origin;
      };
      const instance: WebAssembly.Instance = new WebAssembly.Instance(module, { kernel: { pow, call: kernelCall } });
      island = exportsOf(instance);
      instances.set(key, island);
    }
    const pages = Math.ceil(input.length / 65536) - island.memory.buffer.byteLength / 65536;
    if (pages > 0) island.memory.grow(pages);
    new Uint8Array(island.memory.buffer).set(input, 0);
    island.stepsLeft.value = BigInt(left);
    try {
      island.run((input.length + 7) & ~7);
    } catch (trap) {
      if (trap instanceof WebAssembly.RuntimeError) return undefined;
      throw trap;
    }
    const used = left - Number(island.stepsLeft.value);
    return { memory: new Uint8Array(island.memory.buffer, 0, Number(island.heap.value)), used };
  };
  return { run, learn };
}
