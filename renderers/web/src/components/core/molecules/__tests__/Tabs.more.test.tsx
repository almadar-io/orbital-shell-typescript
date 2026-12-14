/**
 * Tab overflow is width-aware: the tabs that fit the strip show, the rest sit
 * under a "More" menu, and the active tab always stays visible. jsdom has no
 * layout, so each test sets the geometry the component measures.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Tabs, fitTabs, type TabItem } from '../Tabs';

const make = (n: number): TabItem[] => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, label: `Tab ${i + 1}`, badge: i === 6 ? 3 : undefined }));

const originals = {
  offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth'),
  clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth'),
};

function useGeometry(tabWidth: number, containerWidth: number, moreWidth = 80): void {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      if (this.getAttribute('role') === 'tab') return tabWidth;
      return this.querySelector('[data-testid="tabs-more"]') && !this.querySelector('[role="tablist"]') ? moreWidth : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() { return this.querySelector('[role="tablist"]') && !this.closest('[role="tablist"]') && this.className.includes('items-stretch') ? containerWidth : 0; },
  });
}

afterEach(() => {
  for (const [key, desc] of Object.entries(originals)) {
    if (desc) Object.defineProperty(HTMLElement.prototype, key, desc);
  }
});

describe('fitTabs', () => {
  it('all fit: nothing overflows', () => {
    expect(fitTabs([100, 100, 100], 300, 80, 0)).toEqual({ shown: [0, 1, 2], overflow: [] });
  });

  it('some overflow: leading tabs that fit beside the More button show', () => {
    expect(fitTabs([100, 100, 100, 100], 380, 80, 0)).toEqual({ shown: [0, 1, 2], overflow: [3] });
  });

  it('the More button width is reserved from the budget', () => {
    expect(fitTabs([100, 100, 100, 100], 350, 120, 0)).toEqual({ shown: [0, 1], overflow: [2, 3] });
  });

  it('an active tab past the fit takes the last visible slot', () => {
    expect(fitTabs([100, 100, 100, 100, 100], 380, 80, 4)).toEqual({ shown: [0, 1, 4], overflow: [2, 3] });
  });

  it('control: an active tab inside the fit keeps the natural order', () => {
    expect(fitTabs([100, 100, 100, 100, 100], 380, 80, 1)).toEqual({ shown: [0, 1, 2], overflow: [3, 4] });
  });

  it('a wide active tab pushes more leading tabs out', () => {
    expect(fitTabs([100, 100, 100, 200], 350, 50, 3)).toEqual({ shown: [0, 3], overflow: [1, 2] });
  });

  it('at least one tab shows when nothing fits', () => {
    expect(fitTabs([500, 500], 100, 80, 0)).toEqual({ shown: [0], overflow: [1] });
    expect(fitTabs([500, 500], 100, 80, 1)).toEqual({ shown: [1], overflow: [0] });
  });

  it('unknown geometry shows everything: zero available, zero width, no tabs', () => {
    expect(fitTabs([100, 100], 0, 80, 0)).toEqual({ shown: [0, 1], overflow: [] });
    expect(fitTabs([100, 0], 50, 80, 0)).toEqual({ shown: [0, 1], overflow: [] });
    expect(fitTabs([], 300, 80, 0)).toEqual({ shown: [], overflow: [] });
  });

  it('an unknown active index (-1) swaps nothing', () => {
    expect(fitTabs([100, 100, 100, 100], 380, 80, -1)).toEqual({ shown: [0, 1, 2], overflow: [3] });
  });
});

describe('Tabs More menu', () => {
  it('without a measurement every tab renders and there is no More', () => {
    render(<Tabs items={make(8)} />);
    expect(screen.getAllByRole('tab').length).toBe(8);
    expect(screen.queryByTestId('tabs-more')).toBeNull();
  });

  it('a narrow strip shows what fits and a More button', () => {
    useGeometry(100, 450);
    render(<Tabs items={make(7)} />);
    expect(screen.getAllByRole('tab').length).toBe(3);
    expect(screen.getByTestId('tabs-more')).toBeTruthy();
  });

  it('control: a wide strip shows all seven and no More', () => {
    useGeometry(100, 900);
    render(<Tabs items={make(7)} />);
    expect(screen.getAllByRole('tab').length).toBe(7);
    expect(screen.queryByTestId('tabs-more')).toBeNull();
  });

  it('the active tab past the fit is swapped into view', () => {
    useGeometry(100, 450);
    render(<Tabs items={make(7)} activeTab="t7" />);
    const ids = screen.getAllByRole('tab').map((t) => t.getAttribute('data-testid'));
    expect(ids).toEqual(['tab-t1', 'tab-t2', 'tab-t7']);
  });

  it('picking a tab from More activates it and brings it into view', () => {
    useGeometry(100, 450);
    render(<Tabs items={make(7)} />);
    fireEvent.click(screen.getByTestId('tabs-more'));
    fireEvent.click(screen.getByText('Tab 7'));
    expect(screen.getByTestId('tab-t7').getAttribute('aria-selected')).toBe('true');
  });
});
