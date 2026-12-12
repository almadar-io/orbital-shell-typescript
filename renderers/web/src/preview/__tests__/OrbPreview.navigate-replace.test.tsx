// @vitest-environment jsdom
/**
 * `(navigate path params { replace: true })` rewrites the address bar in place: the page stays mounted (no new INIT,
 * no page switch, no history entry) and a "?"-path is the current path with that query.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { OrbitalSchema } from '@almadar/core';
import { OrbPreview } from '../OrbPreview';
import { TEST_TYPE_CONTRACT_VERSION } from '../../test-support/kernel-engine';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

function orbital(name: string, path: string, extra: unknown[]): OrbitalSchema['orbitals'][number] {
  return {
    name,
    entity: { name: `${name}State`, persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{
      name: `${name}View`,
      linkedEntity: `${name}State`, dispatch: 'client',
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        events: [],
        transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'typography', content: `${name} page` }], ...extra] }],
      },
    }],
    pages: [{ name: `${name}Page`, path, traits: [{ ref: `${name}View` }], access: 'public', indexing: 'index', title: name }],
  } as OrbitalSchema['orbitals'][number];
}

function app(navigate: unknown[]): OrbitalSchema {
  return {
    typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
    name: 'site',
    orbitals: [orbital('Board', '/board', [navigate]), orbital('Other', '/other', [])],
  } as OrbitalSchema;
}

afterEach(() => vi.restoreAllMocks());

function Host({ schema, start, onChange }: { schema: OrbitalSchema; start: string; onChange: (path: string, replace?: boolean) => void }): React.ReactElement {
  const [path, setPath] = React.useState(start);
  return (
    <MemoryRouter>
      <button onClick={() => setPath('/board')}>host back</button>
      <OrbPreview
        schema={schema}
        initialPagePath={path}
        onPageChange={(next, replace) => {
          onChange(next, replace);
          setPath(next);
        }}
      />
    </MemoryRouter>
  );
}

describe('navigate replace', () => {
  // The INIT carries the navigate effect, so a second INIT would announce again: one announcement means no echo re-ran the page.
  it.skipIf(!process.env.ALMADAR_KERNEL_DIR)('the host echoing the replaced path does not re-run the page', async () => {
    const changes: Array<[string, boolean | undefined]> = [];
    render(<Host schema={app(['navigate', '?open=task:t1', null, { replace: true }])} start="/board" onChange={(p, r) => changes.push([p, r])} />);
    expect(await screen.findByText('Board page')).toBeTruthy();
    await vi.waitFor(() => expect(changes.length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(changes).toEqual([['/board?open=task:t1', true]]);
    expect(screen.queryByText('Other page')).toBeNull();
  });

  it('control: a host path change that no replace announced still switches the page', async () => {
    const changes: Array<[string, boolean | undefined]> = [];
    render(<Host schema={app(['navigate', '/other'])} start="/board" onChange={(p, r) => changes.push([p, r])} />);
    expect(await screen.findByText('Other page')).toBeTruthy();
    expect(changes[0]).toEqual(['/other', undefined]);
    screen.getByText('host back').click();
    expect(await screen.findByText('Other page')).toBeTruthy();
  });

  // Needs a kernel carrying `replace` on the wire: run with ALMADAR_KERNEL_DIR set to a fresh orbital-wasm build.
  it.skipIf(!process.env.ALMADAR_KERNEL_DIR)('rewrites the address in place and keeps the page mounted', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    const replace = vi.spyOn(window.history, 'replaceState');
    render(<MemoryRouter><OrbPreview schema={app(['navigate', '?open=task:t1', null, { replace: true }])} initialPagePath="/board" /></MemoryRouter>);
    expect(await screen.findByText('Board page')).toBeTruthy();
    await vi.waitFor(() => expect(replace).toHaveBeenCalled());
    expect(new URL(String(replace.mock.calls[0]?.[2]), 'http://localhost').searchParams.get('page')).toBe('/board?open=task:t1');
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByText('Other page')).toBeNull();
  });

  it('control: a plain navigate switches the page and pushes history', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    const replace = vi.spyOn(window.history, 'replaceState');
    render(<MemoryRouter><OrbPreview schema={app(['navigate', '/other'])} initialPagePath="/board" /></MemoryRouter>);
    expect(await screen.findByText('Other page')).toBeTruthy();
    expect(push).toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});
