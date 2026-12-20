import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { kernelEvaluator } from '@almadar/core';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { islandRunner } from '../src/islands.js';

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const islandsJson = readFileSync(new URL('./fixtures/islands.json', import.meta.url), 'utf8');
const specs = z.array(z.object({ key: z.string(), head: z.string(), wasm: z.string() })).parse(JSON.parse(islandsJson));
const noGlue = { islandCallRegister: (): number => 0, islandCall: (): undefined => undefined };

const CALLS = 100_000;
const INSTANCES = 50;
const RANGE = 20_000;
const WALKS = 30;

describe.skipIf(!process.env.E6_BENCH)('E6 browser crossing vs walker cost', () => {
  it('measures ns per island call, ms per instance, ns per walker step and the break-even', async () => {
    const { key, wasm } = specs[0];
    const plus = specs.find((spec) => spec.head === '+');
    if (plus === undefined) throw new Error('the fixture has no trivial island; regenerate it');
    const { run } = await islandRunner(islandsJson, Math.pow, noGlue);
    const nsPerCall = (islandKey: string, input: Uint8Array): number => {
      for (let i = 0; i < 2000; i++) run(islandKey, input, Number.MAX_SAFE_INTEGER);
      const start = performance.now();
      for (let i = 0; i < CALLS; i++) {
        if (run(islandKey, input, Number.MAX_SAFE_INTEGER) === undefined) throw new Error('the island trapped');
      }
      return ((performance.now() - start) * 1e6) / CALLS;
    };
    const crossingNs = nsPerCall(plus.key, fixture('island-plus.bin'));
    const settleNs = nsPerCall(key, fixture('island-settles.bin'));

    const module = await WebAssembly.compile(Uint8Array.from(atob(wasm), (c) => c.charCodeAt(0)));
    const imports = { kernel: { pow: Math.pow, call: (): number => 0 } };
    new WebAssembly.Instance(module, imports);
    const instStart = performance.now();
    for (let i = 0; i < INSTANCES; i++) new WebAssembly.Instance(module, imports);
    const instanceMs = (performance.now() - instStart) / INSTANCES;

    const evaluator = kernelEvaluator();
    const sum = ['array/reduce', ['array/range', 0, RANGE], 0, ['fn', ['acc', 'x'], ['+', '@acc', '@x']]];
    const expected = (RANGE * (RANGE - 1)) / 2;
    expect(evaluator.evaluate({}, sum)).toBe(expected);
    const traced = evaluator.evaluateTraced({}, sum);
    const steps = traced.trace.filter((step) => step.kind === 'enter' || step.kind === 'iter').length;
    for (let i = 0; i < 3; i++) evaluator.evaluate({}, sum);
    const walkStart = performance.now();
    for (let i = 0; i < WALKS; i++) evaluator.evaluate({}, sum);
    const walkNs = ((performance.now() - walkStart) * 1e6) / WALKS;
    const stepNs = walkNs / steps;

    process.stderr.write(
      `BROWSER crossing ns/call=${crossingNs.toFixed(1)}, settle ns/call=${settleNs.toFixed(1)}, walker ns/step=${stepNs.toFixed(1)}, BREAK-EVEN steps/run=${(crossingNs / stepNs).toFixed(1)}, instantiate ms/instance=${instanceMs.toFixed(3)} (trace steps/walk=${steps}, enter+iter events, walk ms=${(walkNs / 1e6).toFixed(2)})\n`,
    );
  }, 60_000);
});
