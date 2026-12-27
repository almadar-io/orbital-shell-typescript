/**
 * The circuit a client mounts, as the kernel answers it: the page's traits with what the kernel holds of each
 * (`pageCircuit` names them, `programSurface` describes them), the traits of the whole app, and its browser-stored
 * entities. Nothing here reads the program; every field is the kernel's.
 *
 * @packageDocumentation
 */
import type { PageCircuit, PageSurface, TraitSurface } from '@almadar/core/kernel-wire';
import { decodeBusRoute, decodePageCircuit, decodeProgramSurface } from '@almadar/core/kernel-wire';
import { NameListSchema, ThemeRefSchema, type JsonValue, type ThemeRef, type TraitDefinition } from '@almadar/core';
import type { KernelInstance } from './kernel-wire';
import type { BusRouter } from '../hooks/circuit/useBusIngress';

/** The page's traits (its mounts and the traits they embed), by name. */
export interface CircuitSurface {
  readonly byName: ReadonlyMap<string, TraitSurface>;
}

export const NO_CIRCUIT: CircuitSurface = { byName: new Map() };

/** The router of a page with no resolved circuit: it holds no trait a key could reach. */
export const NO_BUS_ROUTE: BusRouter = () => ({ kind: 'unheard' });

export interface ResolvedCircuit {
  /** The kernel's answer for the page. */
  page: PageCircuit;
  /** The theme the page's orbital declares, its own or its program's; absent when neither does or no page resolved. */
  theme?: ThemeRef;
  /** The page's traits with their surfaces. */
  surface: CircuitSurface;
  /** Routes a bus key (EXEC-ENDPOINT-3b): asked of the kernel that named these traits, so no emit waits on a client. */
  busRoute: BusRouter;
  /** The program's facts the surface was read from: asked again once the kernel holds other programs. */
  program: ProgramFacts;
}

/** What the kernel holds of the whole program: asked again only once a lazy page's program has loaded into it. */
export interface ProgramFacts {
  /** The programs the kernel held when these facts were read, by name. */
  programs: readonly string[];
  traits: ReadonlyMap<string, TraitSurface>;
  /** The entities whose rows live in the browser store. */
  browserEntities: ReadonlySet<string>;
  /** The route pages of the registered programs. */
  pages: readonly PageSurface[];
}

/** The programs the kernel holds now, lazy ones it has loaded included. */
function registeredPrograms(kernel: Pick<KernelInstance, 'contractQuery'>): string[] {
  return NameListSchema.parse(JSON.parse(kernel.contractQuery(JSON.stringify({ kind: 'registeredPrograms' }))));
}

function orbitalTheme(kernel: Pick<KernelInstance, 'contractQuery'>, orbital: string): ThemeRef | undefined {
  const answer: JsonValue = JSON.parse(kernel.contractQuery(JSON.stringify({ kind: 'orbitalTheme', orbital })));
  return answer === null ? undefined : ThemeRefSchema.parse(answer);
}

export function programFacts(kernel: Pick<KernelInstance, 'contractQuery'>): ProgramFacts {
  const program = decodeProgramSurface(JSON.parse(kernel.contractQuery(JSON.stringify({ kind: 'programSurface' }))));
  return {
    programs: registeredPrograms(kernel),
    traits: new Map(program.traits.map((trait) => [trait.name, trait])),
    browserEntities: new Set(program.browserEntities),
    pages: program.pages,
  };
}

/** `next` with `held`'s set of browser entities when both name the same ones: the store transport is built on that set. */
function factsAfter(held: ProgramFacts, next: ProgramFacts): ProgramFacts {
  const same = held.browserEntities.size === next.browserEntities.size && [...next.browserEntities].every((name) => held.browserEntities.has(name));
  return same ? { ...next, browserEntities: held.browserEntities } : next;
}

/** Ask the kernel which traits `page` (or `route`; neither: the initial page) mounts, with what `program` holds of each. */
export function resolveCircuit(kernel: Pick<KernelInstance, 'pageCircuit' | 'contractQuery'>, held: ProgramFacts, page?: string, route?: string): ResolvedCircuit {
  const circuit = decodePageCircuit(JSON.parse(kernel.pageCircuit(page, route)));
  // A lazy page's program loads into the kernel when it opens; the kernel says so by the programs it holds.
  const programs = registeredPrograms(kernel);
  const program = programs.length === held.programs.length && programs.every((name, at) => name === held.programs[at]) ? held : factsAfter(held, programFacts(kernel));
  const theme = circuit.orbital === undefined ? undefined : orbitalTheme(kernel, circuit.orbital);
  const byName = new Map<string, TraitSurface>();
  for (const [name, trait] of program.traits) {
    if (name in circuit.orbitalByTrait) byName.set(name, trait);
  }
  return {
    page: circuit,
    ...(theme !== undefined ? { theme } : {}),
    surface: { byName },
    busRoute: (key, source, painter, traits) => decodeBusRoute(JSON.parse(kernel.contractQuery(JSON.stringify({ kind: 'busRoute', key, source, painter, traits })))),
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
