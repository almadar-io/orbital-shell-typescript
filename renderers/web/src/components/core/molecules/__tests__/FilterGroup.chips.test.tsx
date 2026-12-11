// @vitest-environment jsdom
/**
 * Multi-field filters as one line of "Label: value" chips: a set chip is removable, Clear shows only while a filter is active.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { FilterGroup } from '../FilterGroup';
import { EventBusProvider } from '../../../../core';

const filters = [
  { field: 'role', label: 'Role', options: ['dev', 'pm'] },
  { field: 'status', label: 'Status', options: ['active', 'away'], optionLabels: { active: 'Active', away: 'Away' } },
];

const wrap = (selections: readonly { field: string; value: string }[] = []) => (
  <EventBusProvider debug={false}>
    <FilterGroup entity="Person" filters={filters} look="chips" selections={selections} />
  </EventBusProvider>
);

const triggers = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-testid="filter-chip-trigger"]')).map((b) => b.textContent);

describe('FilterGroup chips look', () => {
  it('draws one chip per filter on one non-wrapping line, with no Clear while nothing is set', () => {
    const { container } = render(wrap());
    expect(triggers(container)).toEqual(['Role:All', 'Status:All']);
    expect(container.querySelector('[data-testid="filter-bar"]')?.className).toContain('flex-nowrap');
    expect(container.querySelector('[data-testid="filter-clear"]')).toBeNull();
    expect(container.querySelector('[aria-label^="Remove filter"]')).toBeNull();
  });

  it('shows the value on a set chip, a × on it only, and Clear', () => {
    const { container } = render(wrap([{ field: 'status', value: 'active' }]));
    expect(triggers(container)).toEqual(['Role:All', 'Status:Active']);
    expect(container.querySelectorAll('[aria-label^="Remove filter"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="filter-clear"]')).not.toBeNull();
  });

  it('removes one chip with its ×', () => {
    const { container } = render(wrap([{ field: 'status', value: 'active' }, { field: 'role', value: 'dev' }]));
    fireEvent.click(container.querySelector('[aria-label="Remove filter Status: Active"]') as HTMLElement);
    expect(triggers(container)).toEqual(['Role:dev', 'Status:All']);
  });

  it('Clear resets every chip and disappears', () => {
    const { container } = render(wrap([{ field: 'status', value: 'active' }, { field: 'role', value: 'dev' }]));
    fireEvent.click(screen.getByText('Clear'));
    expect(triggers(container)).toEqual(['Role:All', 'Status:All']);
    expect(container.querySelector('[data-testid="filter-clear"]')).toBeNull();
  });
});
