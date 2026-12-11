// @vitest-environment jsdom
/**
 * Status filter as a segmented control: exactly one segment is selected and it follows the value,
 * with or without a query binding, and across re-renders that change the labels (counts loading).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import { FilterGroup } from '../FilterGroup';
import { EventBusProvider } from '../../../../core';

const status = (labels?: Record<string, string>) => [
  { primary: true, field: 'status', label: 'Status', options: ['active', 'onboarding'], optionLabels: labels },
];

const wrap = (node: React.ReactNode) => <EventBusProvider debug={false}>{node}</EventBusProvider>;

function pressed(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('[aria-pressed="true"]')).map((b) => b.textContent ?? '');
}

describe('FilterGroup segmented status filter', () => {
  it('selecting a segment unselects All and selects exactly that segment', () => {
    const { container } = render(wrap(<FilterGroup entity="Client" filters={status()} variant="pills" />));
    expect(pressed(container)).toEqual(['All']);
    fireEvent.click(screen.getByText('onboarding'));
    expect(pressed(container)).toEqual(['onboarding']);
  });

  it('keeps the selection when the labels re-render with counts', () => {
    const ui = (labels?: Record<string, string>, all?: string) =>
      wrap(<FilterGroup entity="Client" filters={status(labels)} variant="pills" allLabel={all} />);
    const { container, rerender } = render(ui());
    fireEvent.click(screen.getByText('onboarding'));
    rerender(ui({ active: 'active 5', onboarding: 'onboarding 2' }, 'All 7'));
    expect(pressed(container)).toEqual(['onboarding 2']);
  });

  it('keeps the selection when the bar is remounted with the applied selections passed in', () => {
    const { container } = render(wrap(<FilterGroup entity="Client" filters={status()} variant="pills" selections={[{ field: 'status', value: 'onboarding' }]} />));
    expect(pressed(container)).toEqual(['onboarding']);
  });

  it('control: choosing All again selects only All', () => {
    const { container } = render(wrap(<FilterGroup entity="Client" filters={status()} variant="pills" />));
    fireEvent.click(screen.getByText('onboarding'));
    fireEvent.click(screen.getByText('All'));
    expect(pressed(container)).toEqual(['All']);
  });

  it('follows the selections prop when it changes', () => {
    const ui = (value: string) => wrap(<FilterGroup entity="Client" filters={status()} variant="pills" selections={value ? [{ field: 'status', value }] : []} />);
    const { container, rerender } = render(ui('onboarding'));
    rerender(ui('active'));
    expect(pressed(container)).toEqual(['active']);
    rerender(ui(''));
    expect(pressed(container)).toEqual(['All']);
  });

  it('keeps the segments on one non-wrapping line', () => {
    const { container } = render(wrap(<FilterGroup entity="Client" filters={status()} variant="pills" />));
    expect(container.firstElementChild?.className).toContain('flex-nowrap');
    expect(container.firstElementChild?.className).toContain('overflow-x-auto');
  });
});
