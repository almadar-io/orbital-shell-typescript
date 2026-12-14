/**
 * A program's `formatLocale` and `currency` reach its pages even when the page binds its own catalog: the page's
 * locale provider keeps the region and currency the program declared.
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

function program(withCatalog: boolean): OrbitalSchema {
  return {
    typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
    name: 'money',
    locales: ['en'],
    formatLocale: 'sl-SI',
    currency: 'EUR',
    ...(withCatalog ? { messages: { en: { 'money:label': 'Revenue' } } } : {}),
    orbitals: [{
      name: 'Home',
      entity: { name: 'HomeState', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: [{
        name: 'HomeView',
        linkedEntity: 'HomeState',
        dispatch: 'client',
        stateMachine: {
          states: [{ name: 'idle', isInitial: true }],
          events: [],
          transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', {
            type: 'typography', variant: 'body', format: 'currency', content: 38000,
          }]] }],
        },
      }],
      pages: [{ name: 'HomePage', path: '/', traits: [{ ref: 'HomeView' }], access: 'public' }],
    }],
  } as OrbitalSchema;
}

const slEuro = new Intl.NumberFormat('sl-SI', { style: 'currency', currency: 'EUR' }).format(38000).replace(/\s/g, ' ');

describe("a page keeps its program's format region and currency", () => {
  it('formats money in sl-SI euros when the page binds its own catalog', async () => {
    render(<MemoryRouter><OrbPreview schema={program(true)} initialPagePath="/" isolated /></MemoryRouter>);
    expect(await screen.findByText(slEuro)).toBeTruthy();
  });

  it('control: a program with no catalog of its own formats the same way', async () => {
    render(<MemoryRouter><OrbPreview schema={program(false)} initialPagePath="/" isolated /></MemoryRouter>);
    expect(await screen.findByText(slEuro)).toBeTruthy();
  });
});
