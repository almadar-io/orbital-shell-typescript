import { describe, expect, it } from 'vitest';
import { readValidatedProgram } from '../src/types/program-document';
import type { OrbitalEntity } from '../src/types/entity.js';
import { isEntityCall } from '../src/types/orbital.js';

function entityOf(entity: OrbitalEntity) {
  const program = readValidatedProgram(
    JSON.stringify({ name: 'App', orbitals: [{ name: 'O', entity, traits: [], pages: [] }] }),
  );
  const read = program.orbitals[0].entity;
  if (typeof read === 'string' || isEntityCall(read)) throw new Error('an inline entity reads back inline');
  return read;
}

describe('the [identity] entity tag is carried as written', () => {
  const person: OrbitalEntity = {
    name: 'Person',
    persistence: 'runtime',
    fields: [{ name: 'id', type: 'string', required: true }],
  };

  it('preserves identity: true', () => {
    expect(entityOf({ ...person, identity: true })).toMatchObject({ identity: true });
  });

  it('leaves identity absent when not declared', () => {
    expect('identity' in entityOf(person)).toBe(false);
  });

  it('keeps identity orthogonal to shared and to persistence', () => {
    const directory = entityOf({ ...person, persistence: 'persistent', collection: 'people', identity: true });
    expect(directory).toMatchObject({ identity: true });
    expect('shared' in directory).toBe(false);
    expect(entityOf({ ...person, identity: true, shared: true })).toMatchObject({ identity: true, shared: true });
  });
});
