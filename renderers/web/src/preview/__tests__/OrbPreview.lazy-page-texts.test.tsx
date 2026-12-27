// @vitest-environment jsdom
/**
 * A list row on a page loaded on demand reads the texts that page's own file carries (KFlow's path page: "expected
 * string, number or boolean, got null" in place of the whole page).
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import type { LazyPage, OrbitalSchema } from '@almadar/core';
import type { LoadResult, LoadedSchema, SchemaLoader } from '@almadar/shell-runtime/loader/schema-loader';
import { OrbPreview } from '../OrbPreview';
import { TEST_TYPE_CONTRACT_VERSION } from '../../test-support/kernel-engine';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

const pathPage: LazyPage = { path: '/path', name: 'PathPage', orbital: 'Path', orbRef: 'lazy/Path.orb' };

/** One screen: a link to the path page, and a list whose rows join a text of the program to the row's own name. */
function screenOf(trait: string, key: string, title: string): OrbitalSchema['orbitals'][number] {
  return {
    name: trait,
    entity: { name: `${trait}Item`, persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{
      name: `${trait}Screen`,
      linkedEntity: `${trait}Item`, dispatch: 'client',
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        events: [],
        transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'stack', children: [
          { type: 'page-header', title, actions: [{ label: 'Open path', navigatesTo: '/path' }] },
          { type: 'data-list', entity: [{ id: '1', name: 'Fractions' }], fields: [{ name: 'name', variant: 'h5' }],
            renderItem: ['fn', 'item', { type: 'typography', content: ['str/concat', ['i18n/t', key], ' · ', '@item.name'] }] },
        ] }]] }],
      },
    }],
    pages: [{ name: `${trait}Page`, path: trait === 'Home' ? '/' : '/path', traits: [{ ref: `${trait}Screen` }] }],
  } as OrbitalSchema['orbitals'][number];
}

const site = {
  typeContractVersion: TEST_TYPE_CONTRACT_VERSION, name: 'site', version: '1.0.0',
  orbitals: [screenOf('Home', 'site:start', 'Home page')],
  messages: { en: { 'site:start': 'Start here' } },
  lazyPages: [pathPage],
} as OrbitalSchema;

const path = {
  typeContractVersion: TEST_TYPE_CONTRACT_VERSION, name: 'Path', version: '1.0.0',
  orbitals: [screenOf('Path', 'path:next', 'Path page')],
  messages: { en: { 'path:next': 'Up next' } },
} as OrbitalSchema;

const loader: SchemaLoader = {
  load: async (importPath): Promise<LoadResult<LoadedSchema>> => ({ success: true, data: { schema: path, sourcePath: importPath, importPath } }),
  resolvePath: (importPath) => ({ success: true, data: importPath }),
  clearCache: () => undefined,
  getCacheStats: () => ({ size: 0 }),
};

describe('the texts of a page loaded on demand', () => {
  it('reach its list rows, and those of the page before it stay', async () => {
    render(<OrbPreview schema={site} lazyLoader={loader} initialPagePath="/" isolated />);
    expect(await screen.findByText('Start here · Fractions', {}, { timeout: 20_000 })).toBeTruthy();
    fireEvent.click(screen.getByText('Open path'));
    expect(await screen.findByText('Up next · Fractions', {}, { timeout: 20_000 })).toBeTruthy();
  }, 60_000);

  it('are there when the app opens on that page', async () => {
    render(<OrbPreview schema={site} lazyLoader={loader} initialPagePath="/path" isolated />);
    expect(await screen.findByText('Up next · Fractions', {}, { timeout: 20_000 })).toBeTruthy();
  }, 60_000);
});
