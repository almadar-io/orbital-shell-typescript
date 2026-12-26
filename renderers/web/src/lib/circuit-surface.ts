/**
 * The circuit a client mounts, as the kernel answers it: the page's traits with what the kernel holds of each
 * (`pageCircuit` names them, `programSurface` describes them), the traits of the whole app, and its browser-stored
 * entities. Nothing here reads the program; every field is the kernel's.
 *
 * @packageDocumentation
 */
import type { PageCircuit, PageSurface, TraitSurface } from '@almadar/core/kernel-wire';
import { decodePageCircuit, decodeProgramSurface } from '@almadar/core/kernel-wire';
import type { TraitDefinition } from '@almadar/core';
import type { KernelInstance } from './kernel-wire';

/** The page's traits (its mounts and the traits they embed), by name. */
export interface CircuitSurface {
  readonly byName: ReadonlyMap<string, TraitSurface>;
}

export const NO_CIRCUIT: CircuitSurface = { byName: new Map() };

export interface ResolvedCircuit {
  /** The kernel's answer for the page. */
  page: PageCircuit;
  /** The page's traits with their surfaces. */
  surface: CircuitSurface;
  /** The program's facts the surface was read from: asked again when the page names a trait they lack. */
  program: ProgramFacts;
}

/** What the kernel holds of the whole program: asked again only once a lazy page's program has loaded into it. */
export interface ProgramFacts {
  traits: ReadonlyMap<string, TraitSurface>;
  /** Every trait of the app, on any page. */
  appTraitNames: ReadonlySet<string>;
  /** The entities whose rows live in the browser store. */
  browserEntities: ReadonlySet<string>;
  /** The route pages of the registered programs. */
  pages: readonly PageSurface[];
}

export function programFacts(kernel: Pick<KernelInstance, 'contractQuery'>): ProgramFacts {
  const program = decodeProgramSurface(JSON.parse(kernel.contractQuery(JSON.stringify({ kind: 'programSurface' }))));
  return {
    traits: new Map(program.traits.map((trait) => [trait.name, trait])),
    appTraitNames: new Set(program.traits.map((trait) => trait.name)),
    browserEntities: new Set(program.browserEntities),
    pages: program.pages,
  };
}

/** Ask the kernel which traits `page` (or `route`; neither: the initial page) mounts, with what `program` holds of each. */
export function resolveCircuit(kernel: Pick<KernelInstance, 'pageCircuit' | 'contractQuery'>, held: ProgramFacts, page?: string, route?: string): ResolvedCircuit {
  const circuit = decodePageCircuit(JSON.parse(kernel.pageCircuit(page, route)));
  // A lazy page's program loads into the kernel when it opens: its traits are new to the facts held before.
  const program = Object.keys(circuit.orbitalByTrait).every((name) => held.traits.has(name)) ? held : programFacts(kernel);
  const byName = new Map<string, TraitSurface>();
  for (const [name, trait] of program.traits) {
    if (name in circuit.orbitalByTrait) byName.set(name, trait);
  }
  return {
    page: circuit,
    surface: { byName },
    program,
  };
}

/** Every trait of the program with what the kernel holds of it: a host that mounts every page runs on this. */
export function programCircuit(kernel: Pick<KernelInstance, 'contractQuery'>): CircuitSurface {
  const program = decodeProgramSurface(JSON.parse(kernel.contractQuery(JSON.stringify({ kind: 'programSurface' }))));
  return { byName: new Map(program.traits.map((trait) => [trait.name, trait])) };
}

/** The state-machine shape a circuit store keeps a trait's initial state from. */
export function memoryTraitDefinitions(surface: CircuitSurface): TraitDefinition[] {
  return Array.from(surface.byName, ([name, trait]) => ({
    name,
    states: trait.states.map((state) => ({ name: state, ...(state === trait.initial ? { isInitial: true } : {}) })),
    transitions: [],
  }));
}
