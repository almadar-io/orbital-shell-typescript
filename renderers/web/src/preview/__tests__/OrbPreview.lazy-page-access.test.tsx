// @vitest-environment jsdom
/**
 * A lazy page gates its viewer as an eager page does: an anonymous viewer opening an `access: authenticated` lazy page
 * is handed to the host's sign-in with the page as the return path, not left on a blank page.
 */
import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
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

const weekPage: LazyPage = { path: '/week', orbital: 'Week', orbRef: 'lazy/Week.orb' };

function screenOrbital(name: string, path: string, access: 'authenticated' | 'public'): OrbitalSchema['orbitals'][number] {
  return {
    name,
    entity: { name: `${name}Item`, persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{
      name: `${name}Screen`,
      linkedEntity: `${name}Item`,
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        events: [],
        transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'typography', content: `${name} page` }]] }],
      },
    }],
    pages: [{ name: `${name}Page`, path, access, title: `${name} title`, traits: [{ ref: `${name}Screen` }] }],
  } as OrbitalSchema['orbitals'][number];
}

const site: OrbitalSchema = {
  typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
  name: 'site',
  version: '1.0.0',
  site: { signIn: '/login' },
  orbitals: [screenOrbital('Tasks', '/tasks', 'authenticated')],
  lazyPages: [weekPage],
} as OrbitalSchema;

const week: OrbitalSchema = {
  typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
  name: 'Week',
  version: '1.0.0',
  site: { signIn: '/login' },
  orbitals: [screenOrbital('Week', '/week', 'authenticated')],
} as OrbitalSchema;

const loader: SchemaLoader = {
  async load(importPath): Promise<LoadResult<LoadedSchema>> {
    return { success: true, data: { schema: week, sourcePath: importPath, importPath } };
  },
  async loadOrbital() {
    throw new Error('lazy pages load whole schemas');
  },
  resolvePath: (importPath) => ({ success: true, data: importPath }),
  clearCache: () => undefined,
  getCacheStats: () => ({ size: 0 }),
};

describe('OrbPreview lazy page access', () => {
  it('G-CROSS-732: an anonymous viewer opening an authenticated lazy page is handed to the host sign-in', async () => {
    const onSignIn = vi.fn();
    render(<OrbPreview schema={site} lazyLoader={loader} initialPagePath="/week" authority="anonymous" onSignIn={onSignIn} isolated />);
    await waitFor(() => expect(onSignIn).toHaveBeenCalledWith('/week', expect.stringMatching(/^\/login\?returnTo=.*week$/)));
  });

  it('a lazy page writes its own title once it is loaded', async () => {
    render(<MemoryRouter><OrbPreview schema={site} lazyLoader={loader} initialPagePath="/week" authority="authenticated" viewerId="u1" onSignIn={() => undefined} /></MemoryRouter>);
    await screen.findByText('Week page');
    await waitFor(() => expect(document.title).toBe('Week title'));
  });

  it('control: an anonymous viewer opening an authenticated eager page is handed to the host sign-in', async () => {
    const onSignIn = vi.fn();
    render(<OrbPreview schema={site} lazyLoader={loader} initialPagePath="/tasks" authority="anonymous" onSignIn={onSignIn} isolated />);
    await waitFor(() => expect(onSignIn).toHaveBeenCalledWith('/tasks', expect.stringMatching(/^\/login\?returnTo=.*tasks$/)));
  });
});
