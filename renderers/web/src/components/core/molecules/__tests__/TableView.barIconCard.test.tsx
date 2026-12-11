/**
 * Bar cells, value icons on plain cells, and the narrow mobile card layout.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { TableView, type TableViewColumn } from '../TableView';
import { EventBusProvider } from '../../../../core';

const wrap = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);

describe('TableView bar column', () => {
  const columns: readonly TableViewColumn[] = [
    { key: 'name', header: 'Name' },
    { key: 'used', header: 'Budget used', format: 'bar' },
  ];
  it('draws a bar and the percent', () => {
    wrap(<TableView itemClickEvent="OPEN" entity={[{ id: '1', name: 'A', used: 40 }]} columns={columns} />);
    const bar = screen.getByRole('progressbar');
    expect(bar.getAttribute('aria-valuenow')).toBe('40');
    expect(screen.getByText('40%')).toBeTruthy();
  });
  it('clamps over 100 for the bar, keeps the real percent in text', () => {
    wrap(<TableView itemClickEvent="OPEN" entity={[{ id: '1', name: 'A', used: 130 }]} columns={columns} />);
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('100');
    expect(screen.getByText('130%')).toBeTruthy();
  });
  it('control: an empty value shows a dash and no bar', () => {
    wrap(<TableView itemClickEvent="OPEN" entity={[{ id: '1', name: 'A', used: null }]} columns={columns} />);
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(screen.getByText('—')).toBeTruthy();
  });
});

describe('TableView iconMap on a plain cell', () => {
  const columns: readonly TableViewColumn[] = [
    { key: 'name', header: 'Name' },
    { key: 'health', header: 'Health', iconMap: { risk: 'alert-triangle' }, colorMap: { risk: 'warning' } },
  ];
  it('leads with the icon, tinted by colorMap, for a mapped value only', () => {
    wrap(<TableView itemClickEvent="OPEN" entity={[{ id: '1', name: 'A', health: 'risk' }, { id: '2', name: 'B', health: 'fine' }]} columns={columns} />);
    const icons = screen.getAllByTestId('cell-icon');
    expect(icons.length).toBe(1);
    expect(icons[0].className).toContain('text-warning');
  });
});

describe('TableView mobileCard', () => {
  const columns: readonly TableViewColumn[] = [
    { key: 'name', header: 'Client' },
    { key: 'owner', header: 'Owner' },
    { key: 'city', header: 'City' },
    { key: 'tier', header: 'Tier' },
  ];
  const entity = [{ id: '1', name: 'Acme', owner: 'Maja', city: 'Ljubljana', tier: 'Gold' }];
  const mobileCard = { primary: 'name', secondary: 'owner', meta: ['city', 'tier'] } as const;
  afterEach(() => { vi.unstubAllGlobals(); });

  function mockWidth(width: number): void {
    class FixedWidthObserver implements ResizeObserver {
      private readonly cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) { this.cb = cb; }
      observe(target: Element): void {
        const entry: ResizeObserverEntry = {
          target,
          contentRect: new DOMRect(0, 0, width, 100),
          borderBoxSize: [],
          contentBoxSize: [],
          devicePixelContentBoxSize: [],
        };
        this.cb([entry], this);
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', FixedWidthObserver);
  }

  it('narrow: two-line card with a meta line', () => {
    mockWidth(390);
    wrap(<TableView itemClickEvent="OPEN" entity={entity} columns={columns} mobileCard={mobileCard} />);
    const card = document.querySelector('[data-mobile-card]');
    expect(card).not.toBeNull();
    expect(screen.getByText('Acme')).toBeTruthy();
    expect(screen.getByText('Maja')).toBeTruthy();
    expect(screen.getByText('Ljubljana · Gold')).toBeTruthy();
  });
  it('control: wide keeps the column layout', () => {
    mockWidth(900);
    wrap(<TableView itemClickEvent="OPEN" entity={entity} columns={columns} mobileCard={mobileCard} />);
    expect(document.querySelector('[data-mobile-card]')).toBeNull();
    expect(screen.getByText('Ljubljana')).toBeTruthy();
  });
  it('control: narrow without mobileCard config keeps columns', () => {
    mockWidth(390);
    wrap(<TableView itemClickEvent="OPEN" entity={entity} columns={columns} />);
    expect(document.querySelector('[data-mobile-card]')).toBeNull();
  });
});
