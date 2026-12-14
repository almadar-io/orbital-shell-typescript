import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardLayout, HEADER_ICON_BUTTON } from '../DashboardLayout';

class WideObserver implements ResizeObserver {
  constructor(private readonly cb: ResizeObserverCallback) {}
  observe(target: Element): void {
    const rect: DOMRectReadOnly = { x: 0, y: 0, width: 1440, height: 0, top: 0, left: 0, right: 1440, bottom: 0, toJSON: () => ({}) };
    this.cb([{ target, contentRect: rect, borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] }], this);
  }
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => { vi.stubGlobal('ResizeObserver', WideObserver); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('DashboardLayout header icon buttons', () => {
  it('gives the theme toggle, a top-bar action and the bell one shared size', () => {
    render(
      <MemoryRouter>
        <DashboardLayout
          appName="Learn"
          navItems={[{ label: 'Home', href: '/', icon: 'home' }]}
          notifications={[{ id: 'n1', message: 'Note', read: false }]}
          topBarActions={[{ icon: 'clock', label: 'Timer', event: 'TIMER' }]}
        >
          <span>content</span>
        </DashboardLayout>
      </MemoryRouter>,
    );
    const sizeClasses = HEADER_ICON_BUTTON.split(' ').filter((c) => c.startsWith('h-') || c.startsWith('min-w-'));
    expect(sizeClasses.length).toBeGreaterThan(0);
    const buttons = [
      screen.getByRole('button', { name: 'Timer' }),
      screen.getByRole('button', { name: 'Notifications' }),
      screen.getAllByRole('button').find((b) => /theme|dark|light/i.test(b.getAttribute('aria-label') ?? '')),
    ];
    for (const button of buttons) {
      expect(button).toBeTruthy();
      for (const c of sizeClasses) expect(button?.className).toContain(c);
    }
  });
});
