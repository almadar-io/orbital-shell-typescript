import { describe, it, expect } from 'vitest';
import type { OrbitalSchema } from '../src/types/schema.js';
import { readValidatedProgram } from '../src/types/program-document';

const read = (program: Omit<OrbitalSchema, 'orbitals'> & { orbitals: object[] }) => readValidatedProgram(JSON.stringify(program));

describe('app-level schema theme', () => {
  const base = {
    name: 'ThemedApp',
    orbitals: [
      {
        name: 'FooOrbital',
        entity: { name: 'Foo', persistence: 'runtime', fields: [{ name: 'id', type: 'string', required: true }] },
        traits: [],
        pages: [],
      },
    ],
  };

  it('survives parseOrbitalSchema round-trip (the reader carries it as written)', () => {
    const parsed = read({ ...base, theme: 'linear-clean-light' });
    expect(parsed.theme).toBe('linear-clean-light');
  });

  it('is absent when undeclared', () => {
    const parsed = read(base);
    expect(parsed.theme).toBeUndefined();
  });

  it('keeps the themes a program switches to (`themes: [...]` in the app header)', () => {
    const parsed = read({ ...base, theme: 'almadar-light', themes: ['almadar-dark', 'clay-light'] });
    expect(parsed.themes).toEqual(['almadar-dark', 'clay-light']);
  });

  it('control: a program that switches to no theme carries no themes list', () => {
    expect(read({ ...base, theme: 'almadar-light' }).themes).toBeUndefined();
  });

  it('a themes entry is a theme key or a theme the program defines inline, as the kernel reads it', () => {
    expect(read({ ...base, themes: ['almadar-light', { name: 'sunset', tokens: {} }] }).themes).toEqual(['almadar-light', { name: 'sunset', tokens: {} }]);
  });

  it('accepts registry-key strings on per-orbital theme (the rabit-stamped form)', () => {
    const orbitals = [{ ...base.orbitals[0], theme: 'bloomberg-dense-dark' }];
    const parsed = read({ ...base, orbitals });
    expect(parsed.orbitals[0]?.theme).toBe('bloomberg-dense-dark');
  });
});
