/**
 * The client's view of each trait's state. The kernel owns and decides every state;
 * this book reads it from the kernel, so a render can read it synchronously.
 *
 * @packageDocumentation
 */
import type { TraitDefinition } from '@almadar/core';
import type { TraitState, TransitionObserver } from './trait-types.js';

/** The state a trait starts in: the one marked initial. */
export function findInitialState(trait: TraitDefinition): string {
  const initial = trait.states?.find((s) => s.isInitial)?.name;
  if (initial === undefined) throw new Error(`${trait.name}: the trait marks no initial state`);
  return initial;
}

export function createInitialTraitState(trait: TraitDefinition): TraitState {
  return {
    traitName: trait.name,
    currentState: findInitialState(trait),
    previousState: null,
    lastEvent: null,
    context: {},
  };
}

export class StateBook {
  private readonly traits = new Map<string, TraitDefinition>();
  private read: (traitName: string, entityId?: string) => string = () => '';

  constructor(traits: readonly TraitDefinition[] = [], private readonly observer?: TransitionObserver) {
    for (const trait of traits) this.traits.set(trait.name, trait);
  }

  /** Read every state from the kernel that owns it. */
  readFrom(read: (traitName: string, entityId?: string) => string): void {
    this.read = read;
  }

  /** The kernel's state for the trait, its initial state while the kernel holds none; `undefined` for a trait not on the page. */
  getState(traitName: string, entityId?: string): TraitState | undefined {
    const trait = this.traits.get(traitName);
    if (trait === undefined) return undefined;
    const initial = createInitialTraitState(trait);
    const held = this.read(traitName, entityId);
    return held === '' ? initial : { ...initial, currentState: held };
  }

  /** Each trait's singleton-scope state. */
  getAllStates(): Map<string, TraitState> {
    const out = new Map<string, TraitState>();
    for (const name of this.traits.keys()) {
      const state = this.getState(name);
      if (state !== undefined) out.set(name, state);
    }
    return out;
  }
}
