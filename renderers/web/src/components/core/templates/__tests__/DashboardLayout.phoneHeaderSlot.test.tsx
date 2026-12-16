/**
 * Project Friday e2e (2026-12-16): on a phone the app's own header slot (its
 * search box) shared the app-bar row with the app name, shrank to no width and
 * painted its icon over the name, so the search could not be typed into. On a
 * phone the slot gets its own full-width row under the app bar.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardLayout } from '../DashboardLayout';

let observedWidth = 0;

function rect(width: number): DOMRectReadOnly {
  return { x: 0, y: 0, width, height: 0, top: 0, left: 0, right: width, bottom: 0, toJSON: () => ({}) };
}

class FixedWidthObserver implements ResizeObserver {
  constructor(private readonly cb: ResizeObserverCallback) {}
  observe(target: Element): void {
    const entry: ResizeObserverEntry = {
      target,
      contentRect: rect(observedWidth),
      borderBoxSize: [],
      contentBoxSize: [],
      devicePixelContentBoxSize: [],
    };
    this.cb([entry], this);
  }
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => { vi.stubGlobal('ResizeObserver', FixedWidthObserver); });
afterEach(() => { vi.unstubAllGlobals(); });

function renderLayout(width: number, props: Partial<React.ComponentProps<typeof DashboardLayout>> = {}) {
  observedWidth = width;
  return render(
    <MemoryRouter>
      <DashboardLayout appName="Project Friday" navItems={[{ label: 'Tasks', href: '/', icon: 'check-square' }]} {...props}>
        <span>content</span>
      </DashboardLayout>
    </MemoryRouter>,
  );
}

const slotContent = <input aria-label="app search" />;

describe('DashboardLayout header slot on a phone', () => {
  it('puts the app header slot in its own row under the app bar, not beside the app name', () => {
    const { container } = renderLayout(390, { headerActions: slotContent });
    const slot = container.querySelector('[data-dashboard-header-slot]');
    expect(slot).not.toBeNull();
    const header = container.querySelector('header');
    const appBar = header?.firstElementChild;
    expect(appBar?.contains(slot)).toBe(false);
    expect(header?.contains(slot)).toBe(true);
    expect(slot?.querySelector('input[aria-label="app search"]')).not.toBeNull();
  });

  it('control: on a wide screen the slot stays in the app-bar row', () => {
    const { container } = renderLayout(1440, { headerActions: slotContent });
    const slot = container.querySelector('[data-dashboard-header-slot]');
    const appBar = container.querySelector('header')?.firstElementChild;
    expect(appBar?.contains(slot)).toBe(true);
  });

  it('edge: with no header slot content a phone draws no second row', () => {
    const { container } = renderLayout(390, {});
    expect(container.querySelector('[data-dashboard-header-slot]')).toBeNull();
  });
});
