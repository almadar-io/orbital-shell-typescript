
import type { RuntimeValue } from './json.js';

export type BindingRoot =
  | 'entity'
  | 'payload'
  | 'state'
  | 'now'
  | 'config'
  | 'trait'
  | 'user'
  | 'callsitePayload'
  | 'pages'
  | 'currentTheme'
  | 'locale'
  | 'event'
  | 'prevEvents'
  | 'prevStates'
  | 'fromState'
  | 'toState'
  | 'fromEntity'
  | 'other';

/** Every known binding root, in a stable order — useful for exhaustiveness checks. */
export const BINDING_ROOTS: readonly BindingRoot[] = [
  'entity',
  'payload',
  'state',
  'now',
  'config',
  'trait',
  'user',
  'callsitePayload',
  'pages',
  'currentTheme',
  'locale',
  'event',
  'prevEvents',
  'prevStates',
  'fromState',
  'toState',
  'fromEntity',
  'other',
] as const;

const KNOWN_ROOTS = new Set<string>(BINDING_ROOTS.filter((r) => r !== 'other'));

/**
 * Narrow a raw binding-root string (e.g. the `root` field of
 * `ParsedBinding` from `./expression.ts`) to a `BindingRoot`. Returns
 * `'other'` for entity-reference roots like `@User.name` or unknown
 * prefixes.
 */
export function toBindingRoot(root: string): BindingRoot {
  return KNOWN_ROOTS.has(root) ? (root as BindingRoot) : 'other';
}

/**
 * A trait reference string of the form `@trait.<TraitName>`. Used as the
 * value type for `trait`-typed config fields. The runtime + compiled codegen
 * both substitute this with embedded trait UI at render time.
 *
 * Branded as a literal-template type so TS narrows on use; consumers should
 * call {@link isTraitFieldRef} to validate runtime values before assignment.
 */
export type TraitFieldRef = `@trait.${string}`;

const TRAIT_REF_PATTERN = /^@trait\.[A-Z][a-zA-Z0-9]*$/;

/** Type guard: narrow an unknown value to {@link TraitFieldRef}. */
export function isTraitFieldRef(value: RuntimeValue): value is TraitFieldRef {
  return typeof value === 'string' && TRAIT_REF_PATTERN.test(value);
}
