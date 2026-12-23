/**
 * A program paints its messages from its own catalogs even when it runs inside another app's view (a review guest):
 * with no session locale bound, the page reads the program's catalog in the inherited locale, never the host's.
 */
import { describe, expect, it } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { OrbitalSchema } from '@almadar/core';
import { OrbPreview } from '../OrbPreview';
import { I18nProvider, createTranslate } from '../../core/hooks/useTranslate';
import { TEST_TYPE_CONTRACT_VERSION } from '../../test-support/kernel-engine';

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver ??= ResizeObserverStub;

function program(messages?: OrbitalSchema['messages'], locales: string[] = ['en'], picks?: string): OrbitalSchema {
  return {
    typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
    name: 'guest',
    locales,
    ...(messages !== undefined ? { messages } : {}),
    orbitals: [{
      name: 'Home',
      entity: { name: 'HomeState', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
      traits: [{
        name: 'HomeView',
        linkedEntity: 'HomeState', dispatch: 'client',
        stateMachine: {
          states: [{ name: 'idle', isInitial: true }],
          events: [],
          transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [...(picks === undefined ? [] : [['locale/set', picks]]), ['render-ui', 'main', {
            type: 'data-list',
            entity: [{ id: 'r1', title: 'First' }],
            renderItem: ['fn', 'item', { type: 'typography', content: ['str/concat', ['i18n/t', 'guest:hello'], ' ', '@item.title'] }],
          }]] }],
        },
      }],
      pages: ['/', '/ar'].map((path) => ({ name: path === '/' ? 'HomePage' : 'HomePageAr', path, traits: [{ ref: 'HomeView' }], access: 'public' })),
    }],
  } as OrbitalSchema;
}

const hostCatalog = { 'host:only': 'Host' };
function inHost(child: React.ReactNode) {
  return (
    <I18nProvider value={{ locale: 'en', direction: 'ltr', messages: hostCatalog, t: createTranslate(hostCatalog, 'en') }}>
      <MemoryRouter>{child}</MemoryRouter>
    </I18nProvider>
  );
}

describe('a program inside another app paints from its own catalog', () => {
  it('reads its own message, not the host catalog, when no session locale is bound', async () => {
    render(inHost(<OrbPreview schema={program({ en: { 'guest:hello': 'Hello from the guest' } })} initialPagePath="/" isolated />));
    expect(await screen.findByText('Hello from the guest First')).toBeTruthy();
  });

  it('control: a program with no catalogs of its own keeps the inherited one', async () => {
    const hostHas = { 'guest:hello': 'Hello from the host' };
    render(
      <I18nProvider value={{ locale: 'en', direction: 'ltr', messages: hostHas, t: createTranslate(hostHas, 'en') }}>
        <MemoryRouter><OrbPreview schema={program()} initialPagePath="/" isolated /></MemoryRouter>
      </I18nProvider>,
    );
    expect(await screen.findByText('Hello from the host First')).toBeTruthy();
  });
});

describe('a program inside another app reads in its own language and direction', () => {
  const messages = { en: { 'guest:hello': 'Hello' }, ar: { 'guest:hello': 'مرحبا' } };
  const shownIn = async (text: string): Promise<HTMLElement | null> => (await screen.findByText(text)).closest<HTMLElement>('[dir]');

  it('its Arabic page reads right to left, in Arabic, while the page around it stays as it is', async () => {
    render(inHost(<OrbPreview schema={program(messages, ['en', 'ar'])} initialPagePath="/ar" isolated />));
    const box = await shownIn('مرحبا First');
    expect([box?.dir, box?.lang]).toEqual(['rtl', 'ar']);
    expect(document.documentElement.dir).toBe('');
  });

  it('control: its English page reads left to right', async () => {
    render(inHost(<OrbPreview schema={program(messages, ['en', 'ar'])} initialPagePath="/" isolated />));
    const box = await shownIn('Hello First');
    expect([box?.dir, box?.lang]).toEqual(['ltr', 'en']);
  });

  it('an English program inside an Arabic app reads left to right', async () => {
    render(
      <I18nProvider value={{ locale: 'ar', direction: 'rtl', t: createTranslate({}, 'ar') }}>
        <MemoryRouter><OrbPreview schema={program(messages, ['en'])} initialPagePath="/" isolated /></MemoryRouter>
      </I18nProvider>,
    );
    expect((await shownIn('Hello First'))?.dir).toBe('ltr');
  });

  it('control: a preview that is not a guest sets no direction of its own', async () => {
    render(inHost(<OrbPreview schema={program(messages, ['en', 'ar'])} initialPagePath="/" />));
    expect(await shownIn('Hello First')).toBeNull();
  });
});

describe('an app whose person picks another language', () => {
  const messages = { en: { 'guest:hello': 'Hello' }, ar: { 'guest:hello': 'مرحبا' } };
  const shownIn = async (text: string): Promise<HTMLElement | null> => (await screen.findByText(text)).closest<HTMLElement>('[dir]');

  it('reads in that language and its direction, on an address in the first language', async () => {
    render(inHost(<OrbPreview schema={program(messages, ['en', 'ar'], 'ar')} initialPagePath="/" />));
    const box = await shownIn('مرحبا First');
    expect([box?.dir, box?.lang]).toEqual(['rtl', 'ar']);
  });

  it('a left-to-right pick on a right-to-left address reads left to right', async () => {
    render(
      <I18nProvider value={{ locale: 'ar', direction: 'rtl', t: createTranslate({}, 'ar') }}>
        <MemoryRouter><OrbPreview schema={program(messages, ['ar', 'en'], 'en')} initialPagePath="/ar" /></MemoryRouter>
      </I18nProvider>,
    );
    expect((await shownIn('Hello First'))?.dir).toBe('ltr');
  });
});
