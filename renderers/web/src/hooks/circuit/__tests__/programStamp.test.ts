import { describe, expect, it } from 'vitest';
import type { OrbitalSchema } from '@almadar/core';
import { programStamp } from '../useCircuitKernel';
import { TEST_TYPE_CONTRACT_VERSION } from '../../../test-support/kernel-engine';

const site: OrbitalSchema = {
  typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
  name: 'site',
  version: '1.0.0',
  orbitals: [{
    name: 'Home',
    entity: { name: 'Item', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{ name: 'HomeScreen', linkedEntity: 'Item', stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [], transitions: [] } }],
    pages: [{ name: 'HomePage', path: '/', traits: [{ ref: 'HomeScreen' }] }],
  }],
  lazyPages: [{ path: '/docs', name: 'DocsPage', orbital: 'Docs', orbRef: 'lazy/Docs.orb' }],
} as OrbitalSchema;

describe('programStamp', () => {
  it('G-CROSS-732: carries the lazy pages, so the kernel knows the traits of a page it has not loaded', () => {
    expect(programStamp(site).lazyPages).toEqual(site.lazyPages);
  });

  it("carries a split guest's trace, so its browser kernel keeps its hops", () => {
    const trace = { capacity: 64, everyMs: 1000 };
    expect(programStamp({ ...site, trace }).trace).toEqual(trace);
  });

  it('control: a program with no trace carries none', () => {
    expect('trace' in programStamp(site)).toBe(false);
  });

  it('control: a program with no lazy pages carries none', () => {
    expect('lazyPages' in programStamp({ typeContractVersion: TEST_TYPE_CONTRACT_VERSION })).toBe(false);
  });
});
