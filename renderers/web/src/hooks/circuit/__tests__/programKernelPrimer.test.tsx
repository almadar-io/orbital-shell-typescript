// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import React from 'react';
import { render } from '@testing-library/react';
import type { OrbitalSchema } from '@almadar/core';
import { createProgramKernel, ProgramKernelContext } from '../programKernel';
import { ProgramKernelPrimer, programStamp } from '../useCircuitKernel';
import { KernelEngineContext } from '../../../providers/KernelEngineContext';
import { ENGINES, TEST_TYPE_CONTRACT_VERSION } from '../../../test-support/kernel-engine';
import type { KernelInstance } from '../../../lib/kernel-wire';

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
  lazyPages: [{ path: '/docs', orbital: 'Docs', orbRef: 'lazy/Docs.orb' }],
} as OrbitalSchema;

describe.each(ENGINES)('ProgramKernelPrimer (%s)', (_name, engine) => {
  it('G-CROSS-732: a lazy page the view opens on loads into the kernel its program built, not one of its own', async () => {
    const programKernel = createProgramKernel();
    render(
      <KernelEngineContext.Provider value={engine}>
        <ProgramKernelContext.Provider value={programKernel}>
          <ProgramKernelPrimer schema={site} />
        </ProgramKernelContext.Provider>
      </KernelEngineContext.Provider>,
    );
    const built: string[] = [];
    const loaded: string[] = [];
    await programKernel.open('Docs', async () => { built.push('Docs'); throw new Error('the lazy page built a kernel'); }, (_kernel: KernelInstance) => { loaded.push('Docs'); });
    expect(built).toEqual([]);
    expect(loaded).toEqual(['Docs']);
  });

  it('control: with no primer the first lazy page builds the kernel', async () => {
    const programKernel = createProgramKernel<string>();
    const built: string[] = [];
    await programKernel.open('Docs', async () => { built.push('Docs'); return 'k'; }, () => undefined);
    expect(built).toEqual(['Docs']);
  });
});

describe('programStamp', () => {
  it('G-CROSS-732: carries the lazy pages, so the kernel knows the traits of a page it has not loaded', () => {
    expect(programStamp(site).lazyPages).toEqual(site.lazyPages);
  });

  it('control: a program with no lazy pages carries none', () => {
    expect('lazyPages' in programStamp({ typeContractVersion: TEST_TYPE_CONTRACT_VERSION })).toBe(false);
  });
});
