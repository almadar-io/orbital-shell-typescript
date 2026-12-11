// @vitest-environment jsdom
/**
 * Month grid: a day with more events than chips reads "+N more" (translated), and a caller whose toolbar
 * already names the month can hide the grid's own heading.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { CalendarGrid } from '../CalendarGrid';
import { EventBusProvider } from '../../../../core';

const events = [1, 2, 3, 4, 5].map((n) => ({ id: `e${n}`, title: `Meeting ${n}`, startTime: '2026-11-10T09:00:00' }));

function renderGrid(props: Partial<React.ComponentProps<typeof CalendarGrid>>) {
  return render(
    <EventBusProvider debug={false}>
      <CalendarGrid weekStart={new Date(2026, 10, 2)} events={events} span="month" {...props} />
    </EventBusProvider>,
  );
}

describe('CalendarGrid month view', () => {
  it('reads overflow as "+N more"', () => {
    const { container } = renderGrid({});
    expect(container.querySelector('[data-calendar-day="10"]')?.textContent).toContain('+2 more');
  });

  it('prints the month heading by default and omits it with hideMonthHeading', () => {
    expect(renderGrid({}).container.querySelectorAll('[data-calendar-span] h5').length).toBe(1);
    expect(renderGrid({ hideMonthHeading: true }).container.querySelectorAll('[data-calendar-span] h5').length).toBe(0);
  });
});
