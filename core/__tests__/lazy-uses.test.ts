import { describe, expect, it } from 'vitest';
import { readValidatedProgram } from '../src/types/program-document';
import type { OrbitalSchema } from '../src/types/schema.js';

const orbital = {
  name: 'SiteHome',
  entity: { name: 'SiteHomeState', persistence: 'runtime' as const, fields: [{ name: 'id', type: 'string' as const, required: true }] },
  traits: [],
  pages: [],
};

function read(schema: OrbitalSchema) {
  return readValidatedProgram(JSON.stringify(schema));
}

describe('lazy uses are carried as written', () => {
  it('keeps the lazy pages on the schema', () => {
    const lazyPages = [
      { path: '/blog/why', name: 'BlogPage', orbital: 'BlogWhy', orbRef: 'lazy/BlogWhy.orb' },
      { path: '/blog/why/:section', name: 'BlogSection', orbital: 'BlogWhy', orbRef: 'lazy/BlogWhy.orb' },
    ];
    expect(read({ name: 'Site', orbitals: [orbital], lazyPages }).lazyPages).toEqual(lazyPages);
  });

  it('keeps the links a lazy page carries, and a page without links stays without', () => {
    const lazyPages = [
      { path: '/docs', name: 'DocsPage', orbital: 'Docs', orbRef: 'lazy/Docs.orb', links: ['/docs/intro', '/docs/traits'] },
      { path: '/blog/why', name: 'BlogPage', orbital: 'BlogWhy', orbRef: 'lazy/BlogWhy.orb' },
    ];
    const parsed = read({ name: 'Site', orbitals: [orbital], lazyPages });
    expect(parsed.lazyPages).toEqual(lazyPages);
    expect(parsed.lazyPages?.[1]).not.toHaveProperty('links');
  });
});
