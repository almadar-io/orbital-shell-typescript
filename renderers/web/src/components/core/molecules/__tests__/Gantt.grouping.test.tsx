// @vitest-environment jsdom
/**
 * Each group header is followed by all of that group's bars, whatever order the rows arrive in. A row of a group
 * already shown used to be drawn under whichever header came last (Project Friday: "Live save check" of Aria Hotels
 * showed under Bled Wellness).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Gantt } from '../Gantt';
import { EventBusProvider } from '../../../../core';

const rows = [
  { id: 'a1', title: 'Wireframes', start: '2026-11-23', end: '2026-11-25', status: 'todo', project: 'Aria' },
  { id: 'b1', title: 'Monthly report', start: '2026-11-24', end: '2026-11-26', status: 'todo', project: 'Bled' },
  { id: 'a2', title: 'Live save check', start: '2026-11-27', end: '2026-11-28', status: 'todo', project: 'Aria' },
];

function order(container: HTMLElement): string[] {
  const text = container.textContent ?? '';
  return ['Aria', 'Wireframes', 'Live save check', 'Bled', 'Monthly report'].map((s) => `${s}@${text.indexOf(s)}`);
}

describe('Gantt grouping', () => {
  it('draws every row under its own group header', () => {
    const { container } = render(<EventBusProvider debug={false}><Gantt tasks={rows} groupField="project" /></EventBusProvider>);
    const text = container.textContent ?? '';
    const at = (s: string) => text.indexOf(s);
    expect(at('Live save check')).toBeLessThan(at('Bled'));
    expect(at('Wireframes')).toBeLessThan(at('Bled'));
    expect(at('Monthly report')).toBeGreaterThan(at('Bled'));
    expect(order(container).length).toBe(5);
  });

  it('control: without a group field the rows keep their order', () => {
    const { container } = render(<EventBusProvider debug={false}><Gantt tasks={rows} /></EventBusProvider>);
    const text = container.textContent ?? '';
    expect(text.indexOf('Monthly report')).toBeLessThan(text.indexOf('Live save check'));
  });
});
