// @vitest-environment jsdom
/**
 * The theme's `primary` is a fill colour; text on the page never takes it, because a light primary (Project
 * Friday's lime) is unreadable on white. A primary stat's value is drawn in the foreground colour, and the calendar
 * marks today with a primary chip whose text uses `primary-foreground`, the colour the theme pairs with that fill.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatDisplay } from '../StatDisplay';
import { CalendarGrid } from '../CalendarGrid';
import { EventBusProvider } from '../../../../core';

describe('primary is never a text colour', () => {
  it('a primary stat value uses the foreground colour', () => {
    render(<EventBusProvider debug={false}><StatDisplay label="Total hours" value={42} variant="primary" /></EventBusProvider>);
    const value = screen.getByText('42');
    expect(value.className).toContain('text-foreground');
    expect(value.className).not.toMatch(/(^|\s)text-primary(\s|$)/);
  });

  it('control: a success stat keeps its own text-safe colour', () => {
    render(<EventBusProvider debug={false}><StatDisplay label="Done" value={7} variant="success" /></EventBusProvider>);
    expect(screen.getByText('7').className).toContain('text-success');
  });

  it('the calendar marks today with the primary fill and its paired text colour', () => {
    const today = new Date();
    const { container } = render(
      <EventBusProvider debug={false}>
        <CalendarGrid weekStart={new Date(today.getFullYear(), today.getMonth(), 1)} events={[]} span="month" />
      </EventBusProvider>,
    );
    const mark = container.querySelector(`[data-calendar-day="${today.getDate()}"] .bg-primary`);
    expect(mark).not.toBeNull();
    expect(mark?.className).toContain('text-primary-foreground');
    expect(container.querySelector(`[data-calendar-day="${today.getDate()}"] .text-primary`)).toBeNull();
  });
});
