import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardLayout } from '../DashboardLayout';

let observedWidth = 390;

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
      <DashboardLayout appName="Notes" navItems={[{ label: 'Notes', href: '/', icon: 'file-text' }]} {...props}>
        <span>content</span>
      </DashboardLayout>
    </MemoryRouter>,
  );
}

describe('DashboardLayout on a phone-width container', () => {
  it('shows the app title in the top bar', () => {
    renderLayout(390);
    expect(screen.getByRole('banner').textContent).toContain('Notes');
  });

  it('shows the app mark beside the title in the phone top bar', () => {
    renderLayout(390, { logo: <img alt="Notes mark" src="/mark.svg" /> });
    expect(screen.getByRole('banner').querySelector('img[alt="Notes mark"]')).not.toBeNull();
  });

  it('control: with no logo the phone top bar still names the app', () => {
    renderLayout(390);
    expect(screen.getByRole('banner').querySelector('img')).toBeNull();
    expect(screen.getByRole('banner').textContent).toContain('Notes');
  });

  it('on a phone the header slot packs its items to the end without stretching the first', () => {
    const { container } = renderLayout(390, { headerActions: <div className="slot-content contents"><button type="button">find</button></div> });
    const slot = container.querySelector('[data-dashboard-header-slot]');
    expect(slot?.className).toContain('justify-end');
    expect(slot?.className).not.toContain('[&>.slot-content:first-child>*]:flex-1');
  });

  it('on a phone wide header actions are clipped inside their slot and never shrink the right-hand controls under them', () => {
    const { container } = renderLayout(375, { headerActions: <div className="slot-content contents"><button type="button" style={{ width: 120 }}>Start timer</button></div> });
    const slot = container.querySelector('[data-dashboard-header-slot]');
    expect(slot?.className).toMatch(/(^|\s)min-w-0(\s|$)/);
    expect(slot?.className).toMatch(/(^|\s)overflow-hidden(\s|$)/);
    expect(container.querySelector('[data-dashboard-controls]')?.className).toMatch(/(^|\s)shrink-0(\s|$)/);
  });

  it('control: with the built-in search the header actions ride in the right-hand controls, which still do not shrink', () => {
    const { container } = renderLayout(375, { onSearchSubmit: vi.fn(), headerActions: <button type="button">Start timer</button> });
    expect(container.querySelector('[data-dashboard-header-slot]')).toBeNull();
    const controls = container.querySelector('[data-dashboard-controls]');
    expect(controls?.textContent).toContain('Start timer');
    expect(controls?.className).toMatch(/(^|\s)shrink-0(\s|$)/);
  });

  it('control: on a wide container the header slot stretches its first item', () => {
    const { container } = renderLayout(1280, { headerActions: <div className="slot-content contents"><input aria-label="find" /></div> });
    expect(container.querySelector('[data-dashboard-header-slot]')?.className).toContain('[&>.slot-content:first-child>*]:flex-1');
  });

  it('search collapses to a named icon that expands the field', () => {
    const onSearchSubmit = vi.fn();
    renderLayout(390, { onSearchSubmit });
    const toggle = screen.getByRole('button', { name: 'Search' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    act(() => { fireEvent.click(toggle); });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const box = screen.getByRole('searchbox');
    expect(box.closest('[data-dashboard-search]')?.className).not.toMatch(/(^|\s)hidden(\s|$)/);
    fireEvent.change(box, { target: { value: 'pasta' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    expect(onSearchSubmit).toHaveBeenCalledWith('pasta');
  });

  it('control: on a wide container there is no search toggle', () => {
    renderLayout(1280, { showSearch: true });
    expect(screen.queryByRole('button', { name: 'Search' })).toBeNull();
  });

  it('pads the header for the device safe area', () => {
    renderLayout(390);
    expect(screen.getByRole('banner').className).toContain('safe-area-inset-top');
  });

  it('caps page content at the content width', () => {
    renderLayout(1280);
    expect(screen.getByText('content').closest('[data-page-transition]')?.className).toContain('max-w-[1440px]');
  });
});
