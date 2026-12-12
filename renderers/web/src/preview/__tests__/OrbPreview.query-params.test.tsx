// @vitest-environment jsdom
/**
 * A page that declares query names (`/connect/callback?code&state`, EXEC-ENDPOINT-7) opened at a URL carrying them
 * hears their values at INIT, as an OAuth provider's return does; an undeclared key never reaches it.
 */
import { describe, expect, it } from 'vitest';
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

function app(path: string): OrbitalSchema {
  return {
    typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
    name: 'site',
    orbitals: [{
      name: 'Connect',
      entity: { name: 'ConnectState', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: [{
        name: 'Callback',
        linkedEntity: 'ConnectState', dispatch: 'client',
        stateMachine: {
          states: [{ name: 'idle', isInitial: true }],
          events: [],
          transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'typography', content: ['str/concat', 'code=', ['default', '@payload.code', 'none'], ' state=', ['default', '@payload.state', 'none'], ' scope=', ['default', '@payload.scope', 'none']] }]] }],
        },
      }],
      pages: [{ name: 'CallbackPage', path, traits: [{ ref: 'Callback' }], access: 'public', indexing: 'index', title: 'Callback' }],
    }],
  } as OrbitalSchema;
}

describe('OrbPreview delivers declared query values', () => {
  it('a declared query name reaches INIT decoded, an undeclared one does not', async () => {
    render(<MemoryRouter><OrbPreview schema={app('/connect/callback?code&state')} initialPagePath="/connect/callback?code=4%2F0Ab&state=s1&scope=x" /></MemoryRouter>);
    expect(await screen.findByText('code=4/0Ab state=s1 scope=none')).toBeTruthy();
  });

  it('control: a page declaring no query names hears none of them', async () => {
    render(<MemoryRouter><OrbPreview schema={app('/connect/callback')} initialPagePath="/connect/callback?code=4%2F0Ab&state=s1" /></MemoryRouter>);
    expect(await screen.findByText('code=none state=none scope=none')).toBeTruthy();
  });
});
