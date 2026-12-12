// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { OrbitalDefinition, OrbitalEntity, OrbitalSchema } from '@almadar/core';
import { useBrowserStore } from '../../src/hooks/circuit/useBrowserStore';
import { KernelEngineContext } from '../../src/providers/KernelEngineContext';
import { KERNEL_AVAILABLE, KERNEL_ENGINE, TEST_STAMP } from '../../src/test-support/kernel-engine';

const pick = (name: string): OrbitalEntity => ({
  name,
  persistence: 'persistent',
  collection: 'picks',
  browser: true,
  fields: [{ name: 'id', type: 'string', required: true }, { name: 'face', type: 'string' }],
});
const page = (name: string, entity: string): OrbitalSchema => ({
  name,
  ...TEST_STAMP,
  orbitals: [{ name, entity: pick(entity), traits: [], pages: [] } satisfies OrbitalDefinition],
});
const homeProgram = page('Home', 'HomePick');
const blogProgram = page('Blog', 'BlogPick');
const wrapper = ({ children }: { children: React.ReactNode }) => <KernelEngineContext.Provider value={KERNEL_ENGINE}>{children}</KernelEngineContext.Provider>;

describe.skipIf(!KERNEL_AVAILABLE)('two pages of one app over one browser collection', () => {
  it('a row written on one page is read on the other', async () => {
    const home = renderHook(() => useBrowserStore('site', homeProgram, 'en'), { wrapper });
    await waitFor(() => expect(home.result.current.status).toBe('ready'));
    const homeStore = home.result.current.status === 'ready' ? home.result.current.store : undefined;
    await homeStore?.create('picks', { id: 'p1', face: 'serif' });
    home.unmount();

    const blog = renderHook(() => useBrowserStore('site', blogProgram, 'en'), { wrapper });
    await waitFor(() => expect(blog.result.current.status).toBe('ready'));
    const blogStore = blog.result.current.status === 'ready' ? blog.result.current.store : undefined;
    expect((await blogStore?.list('picks'))?.map((r) => r.id)).toEqual(['p1']);
    blog.unmount();
  });

  it('control: a page of another app does not see the row', async () => {
    const other = renderHook(() => useBrowserStore('elsewhere', blogProgram, 'en'), { wrapper });
    await waitFor(() => expect(other.result.current.status).toBe('ready'));
    const store = other.result.current.status === 'ready' ? other.result.current.store : undefined;
    expect(await store?.list('picks')).toEqual([]);
    other.unmount();
  });
});
