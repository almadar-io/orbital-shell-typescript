/**
 * The program buckets and labels rows (std `.lolo`, `groups: [{label, items}]`); DataList paints
 * the sections as given and never regroups by a field.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { EntityRow } from '@almadar/core';
import { DataList } from '../DataList';
import { EventBusProvider } from '../../../../core';

const rows = [
  { id: 'a', title: 'Morning flow', startTime: '2026-10-07T07:00:00.000Z' },
  { id: 'b', title: 'Lunch HIIT', startTime: '2026-10-07T12:30:00.000Z' },
  { id: 'c', title: 'Open lab', startTime: '2026-10-09T18:00:00.000Z' },
];
const groups = [
  { label: 'Wed 7 Oct', items: [rows[0], rows[1]] },
  { label: 'Fri 9 Oct', items: [rows[2]] },
];
const renderRow = (item: EntityRow) => <span>{String(item.title)}</span>;
const wrap = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);

describe('DataList groups', () => {
  it('paints one section per given group, headed by its label', () => {
    wrap(<DataList itemClickEvent="ROW_OPENED" entity={rows} groups={groups} pageSize={0} renderItem={renderRow} />);
    expect(screen.getAllByText('Wed 7 Oct')).toHaveLength(1);
    expect(screen.getByText('Fri 9 Oct')).toBeInTheDocument();
    expect(screen.getByText('Open lab')).toBeInTheDocument();
  });

  it('an empty groups list is no sections: every row paints, ungrouped', () => {
    wrap(<DataList itemClickEvent="ROW_OPENED" entity={rows} groups={[]} pageSize={0} renderItem={renderRow} />);
    expect(screen.getByText('Morning flow')).toBeInTheDocument();
    expect(screen.getByText('Open lab')).toBeInTheDocument();
  });

  it('edge: an empty groups list in the compact variant still paints its rows', () => {
    wrap(<DataList itemClickEvent="ROW_OPENED" entity={rows} groups={[]} variant="compact" pageSize={5} renderItem={renderRow} />);
    expect(screen.getByText('Lunch HIIT')).toBeInTheDocument();
  });

  it('control: without groups there are no section headers', () => {
    wrap(<DataList itemClickEvent="ROW_OPENED" entity={rows} pageSize={0} renderItem={renderRow} />);
    expect(screen.queryByText('Wed 7 Oct')).toBeNull();
    expect(screen.getByText('Morning flow')).toBeInTheDocument();
  });

  it('edge: pageSize trims rows across groups and drops a group left empty', () => {
    wrap(<DataList itemClickEvent="ROW_OPENED" entity={rows} groups={groups} pageSize={2} renderItem={renderRow} />);
    expect(screen.getByText('Lunch HIIT')).toBeInTheDocument();
    expect(screen.queryByText('Open lab')).toBeNull();
    expect(screen.queryByText('Fri 9 Oct')).toBeNull();
  });

  it('a groupBy prop no longer regroups rows', () => {
    wrap(<DataList itemClickEvent="ROW_OPENED" entity={rows} {...({ groupBy: 'startTime' } as object)} pageSize={0} renderItem={renderRow} />);
    expect(screen.queryByText(rows[0].startTime)).toBeNull();
  });
});
