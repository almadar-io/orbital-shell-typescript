import { describe, expect, it } from 'vitest';
import { readProgramDocument, readValidatedProgram } from '../src/types/program-document';

describe('readProgramDocument (twin of base def_refs)', () => {
  it('reads a part written once and referred to after as the one object every holder holds', () => {
    const read = readProgramDocument('{"a":{"$def":1,"value":{"xs":[1,2]}},"b":{"$def":1},"c":[{"$def":1}]}');
    expect(read).toEqual({ a: { xs: [1, 2] }, b: { xs: [1, 2] }, c: [{ xs: [1, 2] }] });
    if (read === null || typeof read !== 'object' || Array.isArray(read)) throw new Error('a record');
    const c = read.c;
    if (!Array.isArray(c)) throw new Error('a list');
    expect(read.b).toBe(read.a);
    expect(c[0]).toBe(read.a);
  });

  it('reads the case base reads (twin: base json_value a_program_document_reads_as_its_ts_twin_reads_it)', () => {
    const doc = '{"defs":[{"$def":1,"value":{"inner":{"$def":2,"value":["x",{"$$def":5}]}}},{"$def":2},{"$def":1}],"tail":{"$def":2}}';
    expect(readProgramDocument(doc)).toEqual({ defs: [{ inner: ['x', { $def: 5 }] }, ['x', { $def: 5 }], { inner: ['x', { $def: 5 }] }], tail: ['x', { $def: 5 }] });
  });

  it('control: a document with no $def reads as JSON.parse reads it', () => {
    const text = '{"name":"p","orbitals":[{"name":"O","traits":[]}],"n":2.5}';
    expect(readProgramDocument(text)).toEqual(JSON.parse(text));
  });

  it("unescapes a value's own marker-spelled key by one $", () => {
    expect(readProgramDocument('{"k":{"$$def":3,"$$$def":4}}')).toEqual({ k: { $def: 3, $$def: 4 } });
  });

  it('refuses a reference read before its part and a $def that carries more than value', () => {
    expect(() => readProgramDocument('{"b":{"$def":7}}')).toThrow('never written before this reference');
    expect(() => readProgramDocument('{"a":{"$def":1,"value":1,"extra":2}}')).toThrow('not `value` alone');
  });
});

describe('readValidatedProgram', () => {
  it('keeps every key and shares $def holders by reference', () => {
    const text = JSON.stringify({
      name: 'p',
      orbitals: [{
        name: 'O',
        entity: { name: 'E', fields: [{ name: 'f', type: 'string', unique: true, update: { allow: 'owner' } }] },
        traits: [{ name: 'T', droppedListens: ['X'], shared: { $def: 1, value: { k: 1 } }, again: { $def: 1 } }],
        pages: [{ name: 'P', path: '/', protocol: { name: 'wire' } }],
      }],
    });
    const program = JSON.parse(JSON.stringify(readValidatedProgram(text)));
    expect(program).toEqual({
      name: 'p',
      orbitals: [{
        name: 'O',
        entity: { name: 'E', fields: [{ name: 'f', type: 'string', unique: true, update: { allow: 'owner' } }] },
        traits: [{ name: 'T', droppedListens: ['X'], shared: { k: 1 }, again: { k: 1 } }],
        pages: [{ name: 'P', path: '/', protocol: { name: 'wire' } }],
      }],
    });
    const read = readProgramDocument(text);
    if (read === null || typeof read !== 'object' || Array.isArray(read)) throw new Error('a record');
    const orbitals = read.orbitals;
    if (!Array.isArray(orbitals)) throw new Error('a list');
    const first = orbitals[0];
    if (first === null || typeof first !== 'object' || Array.isArray(first) || !Array.isArray(first.traits)) throw new Error('an orbital');
    const trait = first.traits[0];
    if (trait === null || typeof trait !== 'object' || Array.isArray(trait)) throw new Error('a trait');
    expect(trait.again).toBe(trait.shared);
    const typed = readValidatedProgram(text);
    expect(typed.orbitals[0]).toBeDefined();
  });
});
