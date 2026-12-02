/**
 * The default filter bar keeps a page's primary filters inline and puts the
 * rest behind one Filters button (UI guidelines §2 Hick: 3-4 primary filters;
 * §6 active filters as removable chips). Below md of its own container every
 * filter goes behind the button (G-CROSS-018). Popover keeps its panel
 * visibility:hidden until measured, which jsdom never does, so panel queries
 * find controls by their label or pass hidden: true.
 */
import React from 'react';
import { afterEach, describe, it, expect } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { FilterGroup, type FilterDefinition } from '../FilterGroup';
import { EventBusProvider } from '../../../../core';

const filters: FilterDefinition[] = [
  { field: 'status', label: 'Status', options: ['active', 'disabled'], primary: true },
  { field: 'method', label: 'Method', options: ['GET', 'POST'] },
  { field: 'owner', label: 'Owner', options: ['ana', 'luka'], optionLabels: { ana: 'Ana Novak', luka: 'Luka Kovač' } },
];

const withBus = (ui: React.ReactElement) =>
  render(ui, { wrapper: ({ children }) => <EventBusProvider>{children}</EventBusProvider> });

function containerWidth(px: number): void {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => px });
}

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
});

const bar = () => screen.getByTestId('filter-bar');

describe('FilterGroup default bar: primary filters inline, the rest behind Filters', () => {
  it('shows only the primary filter inline and the others behind More filters', () => {
    containerWidth(1200);
    withBus(<FilterGroup entity="Route" filters={filters} />);
    expect(within(bar()).getAllByRole('combobox')).toHaveLength(1);
    expect(within(bar()).getByRole('combobox', { name: 'Status' })).toBeTruthy();
    expect(screen.queryByText('Method')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /more filters/i }));
    const panel = screen.getByTestId('filter-panel');
    expect(within(panel).getByLabelText('Method')).toBeTruthy();
    expect(within(panel).getByLabelText('Owner')).toBeTruthy();
  });

  it('control: every filter primary draws no Filters button', () => {
    containerWidth(1200);
    withBus(<FilterGroup entity="Route" filters={filters.map((f) => ({ ...f, primary: true }))} />);
    expect(screen.queryByRole('button', { name: /filters/i })).toBeNull();
    expect(within(bar()).getAllByRole('combobox')).toHaveLength(3);
  });

  it('edge: no primary filter draws only the Filters button', () => {
    containerWidth(1200);
    withBus(<FilterGroup entity="Route" filters={filters.map((f) => ({ ...f, primary: false }))} />);
    expect(within(bar()).queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.getByRole('button', { name: /^filters$/i })).toBeTruthy();
  });

  it('counts the active filters behind the button and chips them with their labels', () => {
    containerWidth(1200);
    withBus(<FilterGroup entity="Route" filters={filters} />);
    fireEvent.click(screen.getByRole('button', { name: /more filters/i }));
    fireEvent.change(within(screen.getByTestId('filter-panel')).getByLabelText('Owner'), { target: { value: 'ana' } });
    expect(screen.getByRole('button', { name: /more filters\s*1/i })).toBeTruthy();
    const chip = screen.getByRole('button', { name: /Remove filter Owner: Ana Novak/i });
    fireEvent.click(chip);
    expect(screen.queryByRole('button', { name: /Remove filter Owner/i })).toBeNull();
  });

  it('control: an inline filter does not count on the button', () => {
    containerWidth(1200);
    withBus(<FilterGroup entity="Route" filters={filters} />);
    fireEvent.change(within(bar()).getByRole('combobox', { name: 'Status' }), { target: { value: 'active' } });
    expect(screen.getByRole('button', { name: /^more filters$/i })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Remove filter Status: active/i })).toBeTruthy();
  });

  it('narrow container: every filter, primary too, goes behind the button', () => {
    containerWidth(400);
    withBus(<FilterGroup entity="Route" filters={filters} />);
    expect(within(bar()).queryAllByRole('combobox')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /^filters$/i }));
    expect(within(screen.getByTestId('filter-panel')).getAllByRole('combobox', { hidden: true })).toHaveLength(3);
  });

  it('edge: an explicit variant is honoured at any width', () => {
    containerWidth(400);
    withBus(<FilterGroup entity="Route" filters={filters} variant="vertical" />);
    expect(screen.queryByRole('button', { name: /filters/i })).toBeNull();
    expect(screen.getByText('Method')).toBeTruthy();
  });

  it('popover-trigger look puts even primary filters behind the button', () => {
    containerWidth(1200);
    withBus(<FilterGroup entity="Route" filters={filters} look="popover-trigger" />);
    expect(within(bar()).queryAllByRole('combobox')).toHaveLength(0);
    expect(screen.getByRole('button', { name: /^filters$/i })).toBeTruthy();
  });

  it('a date range chip clears both of its dates', () => {
    containerWidth(1200);
    const seen: Array<[string, string | null]> = [];
    withBus(
      <FilterGroup
        entity="Entry"
        filters={[{ field: 'date', label: 'Date', filterType: 'daterange', primary: true }]}
        onFilterChange={(f, v) => seen.push([f, v])}
      />,
    );
    expect(screen.getByRole('button', { name: 'Date' }).textContent).toContain('Any time');
    fireEvent.click(screen.getByRole('button', { name: 'Date' }));
    const [from, to] = Array.from(document.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
    fireEvent.change(from, { target: { value: '2026-12-01' } });
    fireEvent.change(to, { target: { value: '2026-12-31' } });
    fireEvent.click(screen.getByRole('button', { name: /Remove filter Date/i }));
    expect(seen.slice(-2)).toEqual([['date_from', null], ['date_to', null]]);
  });
});
