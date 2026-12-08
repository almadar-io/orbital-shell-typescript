// @vitest-environment jsdom
/**
 * Columns share the width instead of overflowing it (Project Friday: the time entries table needed horizontal
 * scrolling on a 1280px screen). A column's floor is small and capped; its share of the free width follows the
 * length of its longest value, so long columns still get the most room.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TableView, type TableViewColumn } from '../TableView';
import { EventBusProvider } from '../../../../core';

const columns: readonly TableViewColumn[] = [
  { key: 'project', header: 'Project' },
  { key: 'hours', header: 'Hours', format: 'number' },
];
const rows = [{ id: '1', project: 'Aria website relaunch and brand refresh', hours: 2 }];

function tracks(): string[] {
  const headerRow = screen.getAllByRole('columnheader')[0].parentElement as HTMLElement;
  return (headerRow.style.gridTemplateColumns.match(/minmax\([^)]*\)/g) ?? []);
}

describe('TableView fits its width', () => {
  it('caps a long column floor so the row can shrink to the space it has', () => {
    render(<EventBusProvider debug={false}><TableView itemClickEvent="ROW_OPENED" entity={rows} columns={columns} /></EventBusProvider>);
    const [project] = tracks();
    const floor = Number(/minmax\((\d+)ch/.exec(project)?.[1]);
    expect(floor).toBeLessThanOrEqual(8);
  });

  it('control: a short column keeps its full content floor and the long column gets the larger share', () => {
    render(<EventBusProvider debug={false}><TableView itemClickEvent="ROW_OPENED" entity={rows} columns={columns} /></EventBusProvider>);
    const [project, hours] = tracks();
    expect(hours).toBe('minmax(5ch, 5fr)');
    const share = (t: string) => Number(/(\d+)fr/.exec(t)?.[1]);
    expect(share(project)).toBeGreaterThan(share(hours));
  });
});
