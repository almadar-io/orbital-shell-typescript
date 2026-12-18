/**
 * Zod objects strip undeclared keys, so a key the Rust program types write that the TS schema omits is silently
 * dropped on parse (`unique` and the field `update` policy were both lost this way). No schema export exists on
 * the Rust side, so the declared key set is read from the `pub struct` bodies in orbital-core's schema types
 * (serde `rename` honoured, `skip` fields ignored) and every key must be declared by the matching Zod shape.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { EntityFieldSchema } from '../src/types/field.js';
import { OrbitalEntitySchema } from '../src/types/entity.js';
import { TraitSchema } from '../src/types/trait.js';
import { PageRefObjectSchema } from '../src/types/orbital.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const rustTypes = path.resolve(here, '../../../orbital-core/crates/base/src/program/schema/types');

function rustKeys(file: string, struct: string): string[] {
  const lines = readFileSync(path.join(rustTypes, file), 'utf8').split('\n');
  const start = lines.findIndex((l) => l.startsWith(`pub struct ${struct} {`));
  if (start < 0) throw new Error(`pub struct ${struct} not found in ${file}`);
  const keys: string[] = [];
  let attrs = '';
  for (let i = start + 1; i < lines.length && lines[i] !== '}'; i++) {
    const line = lines[i].trim();
    if (line.startsWith('///') || line === '') continue;
    const field = /^pub (\w+):/.exec(line);
    if (field === null) {
      attrs += line;
      continue;
    }
    if (!/\bskip\b/.test(attrs)) {
      const rename = /rename\s*=\s*"([^"]+)"/.exec(attrs);
      keys.push(rename === null ? field[1] : rename[1]);
    }
    attrs = '';
  }
  return keys;
}

function zodKeys(schema: z.core.$ZodType, seen = new Set<z.core.$ZodType>()): Set<string> {
  const out = new Set<string>();
  if (seen.has(schema)) return out;
  seen.add(schema);
  const add = (s: z.core.$ZodType): void => zodKeys(s, seen).forEach((k) => out.add(k));
  if (schema instanceof z.core.$ZodObject) Object.keys(schema._zod.def.shape).forEach((k) => out.add(k));
  else if (schema instanceof z.core.$ZodUnion) schema._zod.def.options.forEach(add);
  else if (schema instanceof z.core.$ZodPipe) {
    add(schema._zod.def.in);
    add(schema._zod.def.out);
  } else if (schema instanceof z.core.$ZodLazy) add(schema._zod.def.getter());
  else if (schema instanceof z.core.$ZodOptional || schema instanceof z.core.$ZodNullable) add(schema._zod.def.innerType);
  return out;
}

// Keys the compiler clears before a program is written, so no emitted program carries them.
const NEVER_WRITTEN: Readonly<Record<string, ReadonlyArray<string>>> = {
  // traits.rs: resolve_orbital_type_param_sentinels consumes and clears it.
  TraitDefinition: ['typeArgs'],
};

const CASES: ReadonlyArray<{ name: string; file: string; struct: string; schema: z.core.$ZodType }> = [
  { name: 'FieldDefinition', file: 'entity.rs', struct: 'FieldDefinition', schema: EntityFieldSchema },
  { name: 'EntityDefinition', file: 'entity.rs', struct: 'EntityDefinition', schema: OrbitalEntitySchema },
  { name: 'TraitDefinition', file: 'traits.rs', struct: 'TraitDefinition', schema: TraitSchema },
  { name: 'PageRefObject', file: 'orbital.rs', struct: 'PageRefObject', schema: PageRefObjectSchema },
];

describe('Zod program schemas declare every key the Rust program types write', () => {
  it.each(CASES)('$name', ({ file, struct, schema }) => {
    const cleared = NEVER_WRITTEN[struct] ?? [];
    const rust = rustKeys(file, struct).filter((k) => !cleared.includes(k));
    expect(rust.length).toBeGreaterThan(3);
    const declared = zodKeys(schema);
    expect(rust.filter((k) => !declared.has(k))).toEqual([]);
  });
});
