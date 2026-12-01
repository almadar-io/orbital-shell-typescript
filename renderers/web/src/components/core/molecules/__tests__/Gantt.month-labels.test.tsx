// @vitest-environment jsdom
/**
 * At narrow zooms the axis's first-day month label overlapped the next month's label a few columns later
 * (Project Friday timeline, Quarter: "Nov 2026" drawn over "Dec 2026").
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Gantt } from '../Gantt';
import { EventBusProvider } from '../../../../core';

const rows = [{ id: 't1', title: 'Homepage wireframes', start: '2026-11-25', end: '2026-12-10', status: 'todo' }];

function labels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('span, p, div'))
    .map((el) => el.textContent ?? '')
    .filter((t) => /^[A-Z][a-z]{2} 2026$/.test(t));
}

describe('Gantt month labels', () => {
  it('drops the first partial month label when it has no room before the next month', () => {
    const { container } = render(<EventBusProvider debug={false}><Gantt tasks={rows} dayWidth={6} /></EventBusProvider>);
    const found = new Set(labels(container));
    expect(found.has('Nov 2026')).toBe(false);
    expect(found.has('Dec 2026')).toBe(true);
  });

  it('control: at day width both months are labelled', () => {
    const { container } = render(<EventBusProvider debug={false}><Gantt tasks={rows} dayWidth={28} /></EventBusProvider>);
    const found = new Set(labels(container));
    expect(found.has('Nov 2026')).toBe(true);
    expect(found.has('Dec 2026')).toBe(true);
  });
});
