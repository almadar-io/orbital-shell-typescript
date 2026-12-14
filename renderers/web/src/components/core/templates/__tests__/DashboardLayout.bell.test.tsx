import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardLayout } from '../DashboardLayout';

function rect(width: number): DOMRectReadOnly {
  return { x: 0, y: 0, width, height: 0, top: 0, left: 0, right: width, bottom: 0, toJSON: () => ({}) };
}

let observedWidth = 1440;

class FixedWidthObserver implements ResizeObserver {
  constructor(private readonly cb: ResizeObserverCallback) {}
  observe(target: Element): void {
    const entry: ResizeObserverEntry = { target, contentRect: rect(observedWidth), borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] };
    this.cb([entry], this);
  }
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => { vi.stubGlobal('ResizeObserver', FixedWidthObserver); });
afterEach(() => { vi.unstubAllGlobals(); });

const NOTIFICATIONS = [
  { id: 'n1', message: 'First note', read: false },
  { id: 'n2', message: 'Second note', read: true },
];

function renderLayout(props: Partial<React.ComponentProps<typeof DashboardLayout>>) {
  return render(
    <MemoryRouter>
      <DashboardLayout appName="Learn" navItems={[{ label: 'Home', href: '/', icon: 'home' }]} notifications={NOTIFICATIONS} {...props}>
        <span>content</span>
      </DashboardLayout>
    </MemoryRouter>,
  );
}

describe('DashboardLayout bell display', () => {
  it('drawer mode opens a right drawer listing the notifications on click', () => {
    renderLayout({ notificationDisplay: 'drawer' });
    expect(screen.queryByText('First note')).toBeNull();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Notifications' })); });
    expect(screen.getByText('First note')).toBeTruthy();
    expect(screen.getByText('Second note')).toBeTruthy();
    expect(screen.getByText('See all notifications')).toBeTruthy();
  });

  it('control: popover mode lists the same items and is the default', () => {
    renderLayout({});
    expect(screen.queryByText('First note')).toBeNull();
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Notifications' })); });
    expect(screen.getByText('First note')).toBeTruthy();
    expect(screen.getByText('Second note')).toBeTruthy();
  });
});

describe('DashboardLayout rail mode', () => {
  const aside = (): HTMLElement | null => document.querySelector('aside');
  beforeEach(() => { window.localStorage.clear(); });

  it('starts as an icons-only rail on desktop: no labels, an expand toggle', () => {
    observedWidth = 1440;
    renderLayout({ layoutMode: 'rail' });
    expect(aside()?.className).toContain('w-16');
    expect(aside()?.hasAttribute('inert')).toBe(false);
    expect(screen.queryByText('Learn')).toBeNull();
    expect(screen.getByRole('button', { name: 'Expand the menu' })).toBeTruthy();
  });

  it('the toggle expands it to labels, and the choice is kept for the next layout', () => {
    observedWidth = 1440;
    const first = renderLayout({ layoutMode: 'rail' });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Expand the menu' })); });
    expect(aside()?.className).toContain('w-64');
    expect(screen.getByText('Learn')).toBeTruthy();
    first.unmount();
    renderLayout({ layoutMode: 'rail' });
    expect(aside()?.className).toContain('w-64');
    expect(screen.getByRole('button', { name: 'Collapse the menu' })).toBeTruthy();
  });

  it('control: on a phone it is a closed drawer with no rail toggle', () => {
    observedWidth = 390;
    renderLayout({ layoutMode: 'rail' });
    expect(aside()?.hasAttribute('inert')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Expand the menu' })).toBeNull();
  });

  it('control: the sidebar layout has no rail toggle', () => {
    observedWidth = 1440;
    renderLayout({});
    expect(aside()?.className).toContain('w-64');
    expect(screen.queryByRole('button', { name: 'Expand the menu' })).toBeNull();
  });
});
