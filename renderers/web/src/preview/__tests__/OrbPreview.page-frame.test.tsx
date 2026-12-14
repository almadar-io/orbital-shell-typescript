/**
 * A preview that is the host page (a served app) lays its slots out on the page: the dock is fixed to the viewport
 * and pushes the body. A preview inside a host's box keeps its slots in that box.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import type { OrbitalSchema } from '@almadar/core';
import { OrbPreview } from '../OrbPreview';
import { TEST_TYPE_CONTRACT_VERSION } from '../../test-support/kernel-engine';

const schema: OrbitalSchema = {
  typeContractVersion: TEST_TYPE_CONTRACT_VERSION,
  name: 'docked-app',
  version: '1.0.0',
  orbitals: [{
    name: 'Docked',
    entity: { name: 'Item', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
    traits: [{
      name: 'Panel',
      linkedEntity: 'Item', dispatch: 'client',
      stateMachine: {
        states: [{ name: 'idle', isInitial: true }],
        events: [],
        transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'dock', { type: 'typography', content: 'docked body' }]] }],
      },
    }],
    pages: [{ name: 'Home', path: '/', traits: [{ ref: 'Panel' }] }],
  }],
};

const inset = () => document.documentElement.style.getPropertyValue('--almadar-dock-inset');

function stubDesktop(): void {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty('--almadar-dock-inset');
});

describe('OrbPreview — frame', () => {
  it('page: the dock is fixed to the viewport and pushes the page', async () => {
    stubDesktop();
    render(<OrbPreview schema={schema} isolated height="auto" frame="page" />);
    const dock = await screen.findByRole('complementary');
    expect(await screen.findByText('docked body')).toBeInTheDocument();
    await waitFor(() => expect(dock.className).toMatch(/\bfixed\b/), { timeout: 5000 });
    // The dock sets the inset in a layout effect after it paints.
    await waitFor(() => expect(inset()).toBe('384px'), { timeout: 5000 });
  });

  it('control: by default the dock stays inside the preview box and leaves the page alone', async () => {
    stubDesktop();
    render(<OrbPreview schema={schema} isolated />);
    const dock = await screen.findByRole('complementary');
    expect(dock.className).toMatch(/\babsolute\b/);
    expect(inset()).toBe('');
  });

  it('page: the frame is the viewport, so it draws no border and no rounded corners', async () => {
    stubDesktop();
    const { container } = render(<OrbPreview schema={schema} isolated height="auto" frame="page" />);
    await screen.findByRole('complementary');
    const frame = container.firstElementChild;
    expect(frame?.className).not.toContain('rounded-[var(--radius-md)]');
    expect(frame?.className).not.toContain('border-[var(--color-border)]');
  });

  it('page: the frame is the viewport, so the page box adds no padding around the page', async () => {
    stubDesktop();
    const { container } = render(<OrbPreview schema={schema} isolated height="auto" frame="page" />);
    await screen.findByRole('complementary');
    const pageBox = container.querySelector('.min-h-full.overflow-auto');
    expect(pageBox).not.toBeNull();
    expect(pageBox?.className).not.toMatch(/\bp-4\b/);
  });

  it('control: a contained preview keeps its padding inside its box', async () => {
    stubDesktop();
    const { container } = render(<OrbPreview schema={schema} isolated />);
    await screen.findByRole('complementary');
    expect(container.querySelector('.min-h-full.overflow-auto')?.className).toMatch(/\bp-4\b/);
  });

  it('control: a contained preview draws its box with a border and rounded corners', async () => {
    stubDesktop();
    const { container } = render(<OrbPreview schema={schema} isolated />);
    await screen.findByRole('complementary');
    const frame = container.firstElementChild;
    expect(frame?.className).toContain('rounded-[var(--radius-md)]');
    expect(frame?.className).toContain('border-[var(--color-border)]');
  });
});
