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

/** A board whose one button navigates to `first`, and to `second` on the next press. */
function pressApp(first: string, second: string): OrbitalSchema {
  const go = (to: string): unknown[] => (to.startsWith('?') ? ['navigate', to, null, { replace: true }] : ['navigate', to]);
  const board = orbital('Board', '/board', []);
  const paint = ['render-ui', 'main', { type: 'button', label: 'Open', event: 'PRESS' }];
  return {
    ...app(['navigate', '/other']),
    orbitals: [{
      ...board,
      traits: [{
        name: 'BoardView',
        linkedEntity: 'BoardState', dispatch: 'client',
        stateMachine: {
          states: [{ name: 'idle', isInitial: true }, { name: 'opened' }],
          events: [{ key: 'PRESS', name: 'PRESS' }],
          transitions: [
            { from: 'idle', to: 'idle', event: 'INIT', effects: [paint] },
            { from: 'idle', to: 'opened', event: 'PRESS', effects: [go(first)] },
            { from: 'opened', to: 'opened', event: 'PRESS', effects: [go(second)] },
          ],
        },
      }],
    }, orbital('Other', '/other', [])],
  } as OrbitalSchema;
}

function canvasOf(): HTMLCanvasElement {
  const canvas = document.querySelector('canvas');
  if (canvas === null) throw new Error('no canvas painted');
  return canvas;
}

/** A board with a canvas, one button per language and one that opens the address it is already on. */
function languageApp(): OrbitalSchema {
  const board = orbital('Board', '/board', []);
  const button = (label: string, event: string) => ({ type: 'button', label, event });
  return {
    ...app(['navigate', '/other']),
    locales: ['en', 'ar'],
    messages: { en: { 'board:hello': 'Hello' }, ar: { 'board:hello': 'مرحبا' } },
    orbitals: [{
      ...board,
      traits: [{
        name: 'BoardView',
        linkedEntity: 'BoardState', dispatch: 'client',
        stateMachine: {
          states: [{ name: 'idle', isInitial: true }],
          events: ['ARABIC', 'ENGLISH', 'AGAIN'].map((key) => ({ key, name: key })),
          transitions: [
            { from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'stack', children: [
              { type: 'typography', content: ['i18n/t', 'board:hello'] },
              { type: 'canvas', mode: '2d', painter: 'orbital', worldWidth: 100, worldHeight: 100, drawables: [] },
              button('Arabic', 'ARABIC'), button('English', 'ENGLISH'), button('Again', 'AGAIN'),
            ] }]] },
            { from: 'idle', to: 'idle', event: 'ARABIC', effects: [['locale/set', 'ar']] },
            { from: 'idle', to: 'idle', event: 'ENGLISH', effects: [['locale/set', 'en']] },
            { from: 'idle', to: 'idle', event: 'AGAIN', effects: [['navigate', '/board']] },
          ],
        },
      }],
    }, orbital('Other', '/other', [])],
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

  // A canvas inside the page keeps its scroll and its GPU surface only when the element itself survives (owner 2026-12-23).
  it.skipIf(!process.env.ALMADAR_KERNEL_DIR)('a rewritten address keeps every painted element, the second time too', async () => {
    const changes: Array<[string, boolean | undefined]> = [];
    render(<Host schema={pressApp('?open=task:t1', '?open=task:t2')} start="/board" onChange={(p, r) => changes.push([p, r])} />);
    const button = await screen.findByText('Open');
    button.click();
    await vi.waitFor(() => expect(changes).toEqual([['/board?open=task:t1', true]]));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(button.isConnected).toBe(true);
    screen.getByText('Open').click();
    await vi.waitFor(() => expect(changes).toEqual([['/board?open=task:t1', true], ['/board?open=task:t2', true]]));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(button.isConnected).toBe(true);
  });

  it.skipIf(!process.env.ALMADAR_KERNEL_DIR)('control: leaving a rewritten page for another one replaces what it painted', async () => {
    const changes: Array<[string, boolean | undefined]> = [];
    render(<Host schema={pressApp('?open=task:t1', '/other')} start="/board" onChange={(p, r) => changes.push([p, r])} />);
    const button = await screen.findByText('Open');
    button.click();
    await vi.waitFor(() => expect(changes).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 100));
    screen.getByText('Open').click();
    expect(await screen.findByText('Other page')).toBeTruthy();
    expect(button.isConnected).toBe(false);
  });

  // The kernel mounts the page again under the new language and every trait starts over (EXEC-SEED-9), so an element that
  // reported something to the last mount, as a canvas does its size, has to report it to this one. A button did not.
  it.skipIf(!process.env.ALMADAR_KERNEL_DIR)('a picked language gives the new mount a new canvas, both ways, and keeps the other elements', async () => {
    render(<MemoryRouter><OrbPreview schema={languageApp()} initialPagePath="/board" /></MemoryRouter>);
    expect(await screen.findByText('Hello')).toBeTruthy();
    screen.getByText('Arabic').click();
    expect(await screen.findByText('مرحبا')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const button = screen.getByText('English');
    const arabic = canvasOf();
    button.click();
    expect(await screen.findByText('Hello')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(arabic.isConnected).toBe(false);
    expect(button.isConnected).toBe(true);
    const english = canvasOf();
    screen.getByText('Arabic').click();
    expect(await screen.findByText('مرحبا')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(english.isConnected).toBe(false);
  });

  it.skipIf(!process.env.ALMADAR_KERNEL_DIR)('control: the language already in use, and the address already open, keep the canvas', async () => {
    render(<MemoryRouter><OrbPreview schema={languageApp()} initialPagePath="/board" /></MemoryRouter>);
    await screen.findByText('Hello');
    screen.getByText('Arabic').click();
    await screen.findByText('مرحبا');
    await new Promise((resolve) => setTimeout(resolve, 100));
    const held = canvasOf();
    screen.getByText('Arabic').click();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(held.isConnected).toBe(true);
    screen.getByText('Again').click();
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(held.isConnected).toBe(true);
  });
});
