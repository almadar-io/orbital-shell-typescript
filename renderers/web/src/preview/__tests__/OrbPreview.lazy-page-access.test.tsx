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
import type { KernelInstance } from '../../lib/kernel-wire';
import { loadTestKernel, TEST_TYPE_CONTRACT_VERSION } from '../../test-support/kernel-engine';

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
      dispatch: 'client',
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

const publicSite: OrbitalSchema = {
  ...site,
  theme: 'corporate-light',
  orbitals: [screenOrbital('Tasks', '/tasks', 'public')],
};

function serving(program: OrbitalSchema): SchemaLoader {
  return {
    async load(importPath): Promise<LoadResult<LoadedSchema>> {
      return { success: true, data: { schema: program, sourcePath: importPath, importPath } };
    },
    async loadOrbital() {
      throw new Error('lazy pages load whole schemas');
    },
    resolvePath: (importPath) => ({ success: true, data: importPath }),
    clearCache: () => undefined,
    getCacheStats: () => ({ size: 0 }),
  };
}

const loader = serving(week);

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

  it('a lazy page that binds no trait writes its own title: the kernel names its program once it is loaded', async () => {
    const bare: OrbitalSchema = {
      ...week,
      orbitals: week.orbitals.map((orbital) => ({ ...orbital, traits: [], pages: [{ name: 'WeekPage', path: '/week', access: 'public', title: 'Bare week' }] })),
    };
    const kernel: KernelInstance = (await loadTestKernel()).Kernel.prototype;
    const linked = vi.spyOn(kernel, 'registeredSchema');
    const asked = vi.spyOn(kernel, 'contractQuery');
    const surfacesRead = () => asked.mock.calls.filter(([query]) => query === JSON.stringify({ kind: 'programSurface' })).length;
    const view = (path: string) => (
      <MemoryRouter>
        <OrbPreview schema={publicSite} lazyLoader={serving(bare)} initialPagePath={path} onPageChange={() => undefined} />
      </MemoryRouter>
    );
    const { rerender } = render(view('/tasks'));
    await screen.findByText('Tasks page');
    await waitFor(() => expect(document.title).toBe('Tasks title'));
    expect(surfacesRead(), 'control: with no other program loaded the facts are read once').toBe(1);
    rerender(view('/week'));
    await waitFor(() => expect(document.title).toBe('Bare week'));
    expect(surfacesRead()).toBe(2);
    expect(linked, 'opening a lazy page never asks for the linked program').not.toHaveBeenCalled();
    linked.mockRestore();
    asked.mockRestore();
  });

  it('a lazy page is painted in the theme its own orbital declares, an eager one in its own', async () => {
    const themed: OrbitalSchema = { ...week, orbitals: week.orbitals.map((orbital) => ({ ...orbital, theme: 'art-deco-dark' })) };
    const themeOf = (text: string) => screen.getByText(text).closest('[data-theme]')?.getAttribute('data-theme');
    const eager = render(<MemoryRouter><OrbPreview schema={publicSite} lazyLoader={serving(themed)} initialPagePath="/tasks" /></MemoryRouter>);
    await screen.findByText('Tasks page');
    const own = themeOf('Tasks page');
    eager.unmount();
    render(<MemoryRouter><OrbPreview schema={publicSite} lazyLoader={serving(themed)} initialPagePath="/week" authority="authenticated" viewerId="u1" /></MemoryRouter>);
    await screen.findByText('Week page');
    expect(own).toMatch(/^corporate-/);
    expect(themeOf('Week page')).toMatch(/^art-deco-/);
  });

  it('control: an anonymous viewer opening an authenticated eager page is handed to the host sign-in', async () => {
    const onSignIn = vi.fn();
    render(<OrbPreview schema={site} lazyLoader={loader} initialPagePath="/tasks" authority="anonymous" onSignIn={onSignIn} isolated />);
    await waitFor(() => expect(onSignIn).toHaveBeenCalledWith('/tasks', expect.stringMatching(/^\/login\?returnTo=.*tasks$/)));
  });
});
