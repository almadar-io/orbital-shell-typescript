/**
 * The icon rail marks the menu item of the page the viewer is on, also when the page path the runtime supplies is
 * the declared route pattern with its query (`/clients?open`), and each rail item names itself in a tooltip on hover.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardLayout } from '../DashboardLayout';
import { CurrentPagePathProvider } from '../../../../providers/CurrentPagePathContext';

class WideObserver implements ResizeObserver {
  constructor(private readonly cb: ResizeObserverCallback) {}
  observe(target: Element): void {
    const contentRect = { x: 0, y: 0, width: 1440, height: 0, top: 0, left: 0, right: 1440, bottom: 0, toJSON: () => ({}) };
    this.cb([{ target, contentRect, borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] }], this);
  }
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => { vi.stubGlobal('ResizeObserver', WideObserver); window.localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const NAV = [
  { label: 'Clients', href: '/clients', icon: 'briefcase' },
  { label: 'People', href: '/people', icon: 'users' },
];

function renderRail(pagePath: string) {
  return render(
    <MemoryRouter initialEntries={['/elsewhere']}>
      <CurrentPagePathProvider value={pagePath}>
        <DashboardLayout appName="Friday" layoutMode="rail" navItems={NAV}>
          <span>content</span>
        </DashboardLayout>
      </CurrentPagePathProvider>
    </MemoryRouter>,
  );
}

function current(): string[] {
  return Array.from(document.querySelectorAll('a[aria-current="page"]')).map((a) => a.getAttribute('href') ?? '');
}

describe('DashboardLayout rail', () => {
  it('marks the item of a page whose path carries its declared query', () => {
    renderRail('/clients?open');
    expect(current()).toEqual(['/clients']);
  });

  it('marks the item of a nested route pattern with a query', () => {
    renderRail('/clients/:id?tab&open');
    expect(current()).toEqual(['/clients']);
  });

  it('control: a page under no menu item marks nothing', () => {
    renderRail('/settings?open');
    expect(current()).toEqual([]);
  });

  it('names the item in a tooltip on hover', () => {
    vi.useFakeTimers();
    renderRail('/clients?open');
    const link = screen.getByRole('link', { name: 'People' });
    expect(link.getAttribute('title')).toBeNull();
    fireEvent.mouseEnter(link);
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.getByRole('tooltip').textContent).toContain('People');
  });

  it('control: the expanded menu shows its labels and no tooltip', () => {
    vi.useFakeTimers();
    window.localStorage.setItem('almadar.dashboardLayout.railExpanded', '1');
    renderRail('/clients?open');
    const link = screen.getByRole('link', { name: /People/ });
    expect(link.textContent).toContain('People');
    fireEvent.mouseEnter(link);
    act(() => { vi.advanceTimersByTime(500); });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(current()).toEqual(['/clients']);
  });
});
