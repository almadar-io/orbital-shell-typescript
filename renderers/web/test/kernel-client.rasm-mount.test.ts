/**
 * orb-erlang: a rasm canvas program's first page mount must leave the client's store in the kernel's states
 * (`divergedTraits` empty). The real wasm kernel, a memory store over the page's traits, no transport (as a program with
 * no host). RASM_MOUNT_PROGRAM is a resolved `.orb` JSON; skipped without it or the kernel files.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { installKernelEvaluator, type KernelMemoryStoreExports, type OrbitalSchema } from '@almadar/core';
import { readLanguageBundle } from '@almadar/core/language-data';
import { readDefsJson, writeDefsJson } from '@almadar/shell-runtime/kernel/blobs';
import { createMemoryCircuitStore } from '../src/index';
import { createKernelClient, divergedTraits } from '../src/lib/kernel-client';
import { memoryTraitDefinitions, programFacts, resolveCircuit } from '../src/lib/circuit-surface';
import { kernelOrbitals } from '../src/lib/kernel-schema';
import type { KernelInstance, KernelModule } from '../src/lib/kernel-wire';

type LoadedWasm = KernelModule & KernelMemoryStoreExports & { initSync(input: { module: WebAssembly.Module }): void; installLanguage(bundleJson: string): void };

const PROGRAM = process.env['RASM_MOUNT_PROGRAM'] ?? '';
const KERNEL_DIR = process.env['ALMADAR_KERNEL_DIR'];
const WEB_ROOT = join(import.meta.dirname, '..');
const resolveFromWeb = createRequire(join(WEB_ROOT, 'package.json')).resolve;

function kernelFiles(): { glue: string; wasm: string } {
  if (KERNEL_DIR !== undefined && KERNEL_DIR !== '') return { glue: join(KERNEL_DIR, 'pkg/orbital_wasm.js'), wasm: join(KERNEL_DIR, 'pkg/orbital_wasm_bg.wasm') };
  return { glue: resolveFromWeb('@almadar/kernel'), wasm: resolveFromWeb('@almadar/kernel/kernel.wasm') };
}

function kernelAvailable(): boolean {
  try {
    return existsSync(kernelFiles().glue);
  } catch {
    return false;
  }
}

async function loadWasm(): Promise<LoadedWasm> {
  const files = kernelFiles();
  const glue: LoadedWasm = await import(/* @vite-ignore */ pathToFileURL(files.glue).href);
  glue.initSync({ module: new WebAssembly.Module(readFileSync(files.wasm)) });
  glue.installLanguage(JSON.stringify(readLanguageBundle(WEB_ROOT)));
  installKernelEvaluator(glue);
  return glue;
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

describe.skipIf(PROGRAM === '' || !existsSync(PROGRAM) || !kernelAvailable())('a rasm program mounted through the web client', () => {
  let kernel: KernelInstance;
  let store: ReturnType<typeof createMemoryCircuitStore>;
  let freshKernel: (clientId: string) => KernelInstance;

  beforeAll(async () => {
    const glue = await loadWasm();
    const schema = readDefsJson<OrbitalSchema>(readFileSync(PROGRAM, 'utf8'));
    const text = writeDefsJson({ ...schema, orbitals: kernelOrbitals(schema.orbitals) });
    freshKernel = (clientId) => new glue.Kernel(new TextEncoder().encode(text), clientId);
    kernel = freshKernel('rasm-mount-test');
    const surface = resolveCircuit(kernel, programFacts(kernel)).surface;
    store = createMemoryCircuitStore(memoryTraitDefinitions(surface));
    const client = createKernelClient({
      instance: Promise.resolve(kernel),
      store,
      traitIndex: surface,
      registered: Promise.resolve({ kind: 'noHost' }),
      clientId: 'rasm-mount-test',
    });
    await client.mountOpened(client.open({ kind: 'start' }));
    await settle();
  });

  it('leaves no trait of the store apart from the kernel', () => {
    expect(divergedTraits(store, (trait) => kernel.getState(trait))).toEqual([]);
  });

  it('holds the canvas surface in the kernel state', () => {
    const held = store.states.getAllStates();
    expect(held.size).toBeGreaterThan(0);
    for (const [trait, state] of held) {
      if (trait === 'TraitWarsOrbitalSurface' || trait === 'Dialog') expect(state.currentState).toBe(kernel.getState(trait));
    }
  });

  it('paints the opened mount before the first tick frame', async () => {
    const own = freshKernel('rasm-mount-order-test');
    const surface = resolveCircuit(own, programFacts(own)).surface;
    const client = createKernelClient({
      instance: Promise.resolve(own),
      store: createMemoryCircuitStore(memoryTraitDefinitions(surface)),
      traitIndex: surface,
      registered: Promise.resolve({ kind: 'noHost' }),
      clientId: 'rasm-mount-order-test',
    });
    const order: string[] = [];
    const stop = client.startFrames((outcomes) => {
      for (const outcome of outcomes) if ((outcome.response.clientEffectsByTrait ?? []).some((effect) => effect.traitName === 'TraitWarsOrbitalSurface')) order.push('frame');
    });
    const opened = client.open({ kind: 'start' });
    let sawDirty = false;
    for (let waited = 0; waited < 2000; waited += 10) {
      const now = own.getState('TraitWarsOrbitalSurface');
      if (now === 'dirty') sawDirty = true;
      if (sawDirty && now !== 'dirty') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(sawDirty, 'the kernel ran the repaint tick before the view mounted').toBe(true);
    await client.mountOpened(opened, { onLocal: (_trait, response) => { if ((response.clientEffectsByTrait ?? []).some((effect) => effect.traitName === 'TraitWarsOrbitalSurface')) order.push('mounted'); }, onServer: (effects) => { if (effects.some((effect) => effect.traitName === 'TraitWarsOrbitalSurface')) order.push('mounted'); } });
    for (let waited = 0; waited < 2000 && !order.includes('frame'); waited += 20) await new Promise((resolve) => setTimeout(resolve, 20));
    await settle();
    stop();
    expect(order).toContain('mounted');
    expect(order).toContain('frame');
    expect(order.indexOf('mounted')).toBeLessThan(order.indexOf('frame'));
  });
});
