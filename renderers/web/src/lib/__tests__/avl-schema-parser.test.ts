import { describe, it, expect } from 'vitest';
import type { OrbitalSchema } from '@almadar/core';
import { parseApplicationLevel, parseOrbitalLevel } from '../avl-schema-parser';

const program = (persistence: 'persistent' | 'runtime' | undefined): OrbitalSchema => ({
  name: 'App',
  orbitals: [{
    name: 'Notes',
    entity: { name: 'Note', ...(persistence ? { persistence } : {}), fields: [{ name: 'id', type: 'string' as const }] },
    pages: [],
    traits: [],
  }],
});

describe('avl-schema-parser reads the declared persistence', () => {
  it('a persistent entity stays persistent at both zoom levels', () => {
    const s = program('persistent');
    expect(parseApplicationLevel(s).orbitals[0].persistence).toBe('persistent');
    expect(parseOrbitalLevel(s, 'Notes')?.entity.persistence).toBe('persistent');
  });

  it('a runtime entity stays runtime', () => {
    expect(parseOrbitalLevel(program('runtime'), 'Notes')?.entity.persistence).toBe('runtime');
  });

  it('control: an undeclared persistence is not guessed', () => {
    expect(parseOrbitalLevel(program(undefined), 'Notes')?.entity.persistence).toBeUndefined();
  });
});
