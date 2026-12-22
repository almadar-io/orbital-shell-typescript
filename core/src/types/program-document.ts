import { isJsonObject, type JsonObject, type JsonValue } from './json.js';
import type { ResolvedOrbitalSchema } from './schema.js';

/**
 * A program document as base's `json_value::program_document` writes it, read with every `$def` resolved: a record
 * `{ "$def": n, "value": v }` is `v` and names it `n`; a later `{ "$def": n }` is that same object, held once
 * (G-ORBITAL-CORE-376). A key the document escaped (`$$def`, `$$$def`, …) reads back with one `$` fewer.
 * Twin of base's reader (`def_refs`, `Value`'s map visitor).
 */
export function readProgramDocument(text: string): JsonValue {
  return readDocument(text);
}

/** A program as orb printed or validated it, read with `$def` resolved: accepts only text orb produced or validated. */
export function readValidatedProgram(text: string): ResolvedOrbitalSchema {
  return validatedProgram(readDocument(text));
}

/** [`readValidatedProgram`] for a program orb produced that already arrived parsed (an effect answer, an envelope field). */
export function readValidatedProgramValue(value: JsonValue): ResolvedOrbitalSchema {
  return validatedProgram(resolveValidated(value));
}

function readDocument(text: string): JsonValue {
  const parsed: JsonValue = JSON.parse(text);
  return resolveValidated(parsed);
}

function resolveValidated(parsed: JsonValue): JsonValue {
  return resolve(parsed, new Map());
}

function isProgram(value: JsonValue): value is JsonObject & ResolvedOrbitalSchema {
  return isJsonObject(value) && typeof value.name === 'string' && Array.isArray(value.orbitals) && value.orbitals.every(isJsonObject);
}

/** orb validated the inside of the program; its outline is checked here, the one place a document takes the program type. */
function validatedProgram(value: JsonValue): ResolvedOrbitalSchema {
  if (!isProgram(value)) throw new Error('not a program: it needs a `name` and a list of `orbitals`');
  return value;
}

const DEF_MARKER = '$def';

function isMarkerKey(key: string): boolean {
  if (!key.endsWith('def')) return false;
  const dollars = key.slice(0, -3);
  return dollars.length > 0 && [...dollars].every((c) => c === '$');
}

function unescapeKey(key: string): string {
  return key.startsWith('$$') && isMarkerKey(key) ? key.slice(1) : key;
}

function resolve(node: JsonValue, defs: Map<number, JsonValue>): JsonValue {
  if (Array.isArray(node)) return node.map((item) => resolve(item, defs));
  if (node === null || typeof node !== 'object') return node;
  const keys = Object.keys(node);
  if (keys[0] === DEF_MARKER) return resolveDef(node, keys, defs);
  const out: JsonObject = {};
  for (const key of keys) out[unescapeKey(key)] = resolve(node[key], defs);
  return out;
}

function resolveDef(node: JsonObject, keys: string[], defs: Map<number, JsonValue>): JsonValue {
  const id = node[DEF_MARKER];
  if (typeof id !== 'number') throw new Error(`a \`$def\` id is a number, not ${JSON.stringify(id)}`);
  if (keys.length === 1) {
    const held = defs.get(id);
    if (held === undefined) throw new Error(`\`$def\` ${id} was never written before this reference`);
    return held;
  }
  if (keys.length !== 2 || keys[1] !== 'value') {
    throw new Error(`\`$def\` ${id} carries ${keys.slice(1).map((k) => `\`${k}\``).join(', ')}, not \`value\` alone`);
  }
  const value = resolve(node.value, defs);
  defs.set(id, value);
  return value;
}
