import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardLayout } from '../DashboardLayout';

function rect(width: number): DOMRectReadOnly {
  return { x: 0, y: 0, width, height: 0, top: 0, left: 0, right: width, bottom: 0, toJSON: () => ({}) };
}

class PhoneObserver implements ResizeObserver {
  constructor(private readonly cb: ResizeObserverCallback) {}
  observe(target: Element): void {
    this.cb([{ target, contentRect: rect(390), borderBoxSize: [], contentBoxSize: [], devicePixelContentBoxSize: [] }], this);
  }
  unobserve(): void {}
  disconnect(): void {}
}

beforeEach(() => { vi.stubGlobal('ResizeObserver', PhoneObserver); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('DashboardLayout brand link', () => {
  it('the phone app bar brand link goes to the declared homeHref', () => {
    render(
      <MemoryRouter>
        <DashboardLayout appName="Reader" homeHref="/tasks">
          <span>content</span>
        </DashboardLayout>
      </MemoryRouter>,
    );
    const brand = screen.getAllByRole('link').filter((l) => l.textContent?.includes('Reader'));
    expect(brand.length).toBeGreaterThan(0);
    for (const l of brand) expect(l.getAttribute('href')).toBe('/tasks');
  });
});
