/**
 * The schema the kernel is constructed from. The kernel registers inline traits only, so the orbitals a
 * host runs are passed through core's `inlineTraitRefs`, which unwraps each `{ ref, config?, _resolved }`
 * trait wrapper and folds its call-site config onto the trait's declared knobs.
 *
 * @packageDocumentation
 */
import { inlineTraitRefs, type OrbitalDefinition, type OrbitalSchema } from '@almadar/core';
import type { KernelInstance } from './kernel-wire';

export function kernelOrbitals(orbitals: readonly OrbitalDefinition[]): OrbitalDefinition[] {
  return inlineTraitRefs(orbitals);
}

const linkedByKernel = new WeakMap<KernelInstance, OrbitalSchema>();

export function linkedProgram(kernel: KernelInstance, name: string): OrbitalSchema {
  const held = linkedByKernel.get(kernel);
  if (held !== undefined) return held;
  const linked: OrbitalSchema = JSON.parse(kernel.registeredSchema(name));
  linkedByKernel.set(kernel, linked);
  return linked;
}
