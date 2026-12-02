/**
 * At most three primary filters sit in the bar; a fourth primary goes behind More filters
 * like any other (UI guidelines §2 Hick: 3-4 primary filters).
 */
import React from 'react';
import { afterEach, describe, it, expect } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { FilterGroup, type FilterDefinition } from '../FilterGroup';
import { EventBusProvider } from '../../../../core';

const primaries: FilterDefinition[] = [
  { field: 'status', label: 'Status', options: ['open', 'done'], primary: true },
  { field: 'owner', label: 'Owner', options: ['ana', 'luka'], primary: true },
  { field: 'client', label: 'Client', options: ['a', 'b'], primary: true },
  { field: 'priority', label: 'Priority', options: ['low', 'high'], primary: true },
];

const withBus = (ui: React.ReactElement) =>
  render(ui, { wrapper: ({ children }) => <EventBusProvider>{children}</EventBusProvider> });

afterEach(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
});

describe('FilterGroup inline cap', () => {
  it('shows the first three primaries inline and puts the fourth behind More filters', () => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1200 });
    withBus(<FilterGroup entity="Task" filters={primaries} />);
    const bar = screen.getByTestId('filter-bar');
    expect(within(bar).getAllByRole('combobox').map((c) => c.getAttribute('aria-label'))).toEqual(['Status', 'Owner', 'Client']);
    fireEvent.click(screen.getByRole('button', { name: /more filters/i }));
    expect(within(screen.getByTestId('filter-panel')).getByLabelText('Priority')).toBeTruthy();
  });

  it('control: three primaries all stay inline with no Filters button', () => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1200 });
    withBus(<FilterGroup entity="Task" filters={primaries.slice(0, 3)} />);
    expect(within(screen.getByTestId('filter-bar')).getAllByRole('combobox')).toHaveLength(3);
    expect(screen.queryByRole('button', { name: /filters/i })).toBeNull();
  });
});
