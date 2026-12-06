/**
 * Embedded-trait facts the render substrate (`@almadar/ui`) reads: which `@trait.X`
 * children a trait's effects compose. Resolving a trait's config is the kernel's
 * (`traitConfig`), never done here.
 *
 * @packageDocumentation
 */
import type { RuntimeValue, Trait } from './types/index.js';

const TRAIT_BINDING_PREFIX = '@trait.';

function collectTraitRefsFromValue(value: RuntimeValue, into: Set<string>): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (value.startsWith(TRAIT_BINDING_PREFIX)) {
      const rest = value.slice(TRAIT_BINDING_PREFIX.length);
      const dot = rest.indexOf('.');
      const traitName = dot === -1 ? rest : rest.slice(0, dot);
      if (traitName.length > 0) into.add(traitName);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectTraitRefsFromValue(item, into);
    return;
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, RuntimeValue>)) {
      collectTraitRefsFromValue(v, into);
    }
  }
}

const CONFIG_BINDING_PREFIX = '@config.';

function collectConfigKeysFromValue(value: RuntimeValue, into: Set<string>): void {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (value.startsWith(CONFIG_BINDING_PREFIX)) {
      const key = value.slice(CONFIG_BINDING_PREFIX.length).split('.')[0];
      if (key.length > 0) into.add(key);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectConfigKeysFromValue(item, into);
    return;
  }
  if (typeof value === 'object') {
    for (const v of Object.values(value as Record<string, RuntimeValue>)) collectConfigKeysFromValue(v, into);
  }
}

/**
 * The `@trait.X` children some fired effects compose — directly, or through a
 * `@config.K` they render whose value (on `trait`) holds `@trait.X`.
 */
export function traitsEmbeddedByEffects(trait: Trait, effects: RuntimeValue): ReadonlySet<string> {
  const refs = new Set<string>();
  const configKeys = new Set<string>();
  collectTraitRefsFromValue(effects, refs);
  collectConfigKeysFromValue(effects, configKeys);
  const config = trait.config as Record<string, RuntimeValue> | undefined;
  if (config) for (const key of configKeys) collectTraitRefsFromValue(config[key] ?? null, refs);
  refs.delete(trait.name);
  return refs;
}

/**
 * The `@trait.X` children a trait's transitions on `eventKey` compose (see
 * {@link traitsEmbeddedByEffects}). Every arm of the event counts: which guarded
 * arm fires is decided at runtime.
 */
export function traitsEmbeddedByEvent(trait: Trait, eventKey: string): ReadonlySet<string> {
  const transitions = (trait.stateMachine as { transitions?: Array<{ event?: string; effects?: RuntimeValue }> } | undefined)?.transitions ?? [];
  const out = new Set<string>();
  for (const transition of transitions) {
    if (transition.event !== eventKey) continue;
    for (const child of traitsEmbeddedByEffects(trait, transition.effects ?? null)) out.add(child);
  }
  return out;
}
