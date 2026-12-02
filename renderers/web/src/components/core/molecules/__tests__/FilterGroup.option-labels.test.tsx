// @vitest-environment jsdom
/**
 * A filter shows the label its options declare and keeps filtering by the stored value (Project Friday: the
 * project status filter showed "on-hold" and "completed" as raw values).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { FilterGroup } from '../FilterGroup';
import { EventBusProvider } from '../../../../core';

function optionsOf(container: HTMLElement): Array<[string, string]> {
  return Array.from(container.querySelectorAll('option')).map((o) => [o.value, o.textContent ?? '']);
}

describe('FilterGroup option labels', () => {
  it('shows each declared label and keeps the value', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <FilterGroup entity="Project" filters={[{ primary: true, field: 'status', label: 'Status', options: ['on-hold', 'completed'], optionLabels: { 'on-hold': 'On hold', completed: 'Completed' } }]} />
      </EventBusProvider>,
    );
    expect(optionsOf(container)).toEqual(expect.arrayContaining([['on-hold', 'On hold'], ['completed', 'Completed']]));
  });

  it('control: an option with no declared label shows its value', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <FilterGroup entity="Project" filters={[{ primary: true, field: 'status', label: 'Status', options: ['active'] }]} />
      </EventBusProvider>,
    );
    expect(optionsOf(container)).toEqual(expect.arrayContaining([['active', 'active']]));
  });

  it('names the picked option by its label on the active filter chip', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <FilterGroup entity="Task" filters={[{ primary: true, field: 'assignee', label: 'Person', options: ['u-17'], optionLabels: { 'u-17': 'Ana Novak' } }]} />
      </EventBusProvider>,
    );
    fireEvent.change(container.querySelector('select')!, { target: { value: 'u-17' } });
    expect(container.textContent).toContain('Person:Ana Novak');
    expect(container.textContent).not.toContain('Person:u-17');
  });
});
