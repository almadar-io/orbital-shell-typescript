// @vitest-environment jsdom
/**
 * The option that clears a select filter shows the label the pattern passes (std-filter: "All · 6"), and the
 * localized "All" when none is passed.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { FilterGroup } from '../FilterGroup';
import { EventBusProvider } from '../../../../core';

const filters = [{ primary: true, field: 'status', label: 'Status', options: ['active'] }];

function optionsOf(container: HTMLElement): Array<[string, string]> {
  return Array.from(container.querySelectorAll('option')).map((o) => [o.value, o.textContent ?? '']);
}

describe('FilterGroup allLabel', () => {
  it('shows the passed label on the clearing option', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <FilterGroup entity="Project" filters={filters} allLabel="All · 6" />
      </EventBusProvider>,
    );
    expect(optionsOf(container)).toEqual(expect.arrayContaining([['all', 'All · 6']]));
  });

  it('control: no allLabel keeps the localized All', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <FilterGroup entity="Project" filters={filters} />
      </EventBusProvider>,
    );
    expect(optionsOf(container)).toEqual(expect.arrayContaining([['all', 'All']]));
  });
});
