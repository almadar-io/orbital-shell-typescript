/**
 * Numeric columns: empty cells read "—" (or the declared emptyValue), negative
 * tone paints only values below zero, figures are tabular and right-aligned,
 * and the table scrolls inside its own card.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TableView, type TableViewColumn } from '../TableView';
import { EventBusProvider } from '../../../../core';

const wrap = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);

const columns: readonly TableViewColumn[] = [
  { key: 'name', header: 'Name' },
  { key: 'amount', header: 'Amount', format: 'currency', tone: 'negative' },
  { key: 'credit', header: 'Credit note', format: 'number', emptyValue: 'None', emptyOnZero: true },
  { key: 'note', header: 'Note' },
];

const rows = [
  { id: '1', name: 'Neg', amount: -5, credit: 0, note: null },
  { id: '2', name: 'Pos', amount: 7, credit: 3, note: 'x' },
  { id: '3', name: 'Missing', amount: null, credit: null, note: '' },
];

describe('TableView numeric columns', () => {
  it('shows a dash for a null numeric cell and never 0 or NaN', () => {
    wrap(<TableView itemClickEvent="OPEN" entity={rows} columns={columns} />);
    expect(screen.getAllByText('—').length).toBe(1);
    expect(screen.queryByText('NaN')).toBeNull();
  });

  it('shows the declared emptyValue for null and for zero when emptyOnZero', () => {
    wrap(<TableView itemClickEvent="OPEN" entity={rows} columns={columns} />);
    expect(screen.getAllByText('None').length).toBe(2);
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('control: a non-numeric empty cell stays blank', () => {
    wrap(<TableView itemClickEvent="OPEN" entity={rows} columns={columns} />);
    expect(screen.queryAllByText('—').length).toBe(1);
  });

  it('negative tone is red only below zero', () => {
    wrap(<TableView itemClickEvent="OPEN" entity={rows} columns={columns} />);
    expect(screen.getByText('-5.00').className).toContain('text-error');
    expect(screen.getByText('7.00').className).not.toContain('text-error');
  });

  it('numeric cells are tabular and right-aligned by default; text cells are not', () => {
    wrap(<TableView itemClickEvent="OPEN" entity={rows} columns={columns} />);
    const numCell = screen.getByText('7.00').closest('[role="cell"]');
    expect(numCell?.className).toContain('tabular-nums');
    expect(numCell?.className).toContain('text-right');
    const textCell = screen.getByText('Pos').closest('[role="cell"]');
    expect(textCell?.className).not.toContain('tabular-nums');
  });

  it('the table scrolls horizontally inside its own box', () => {
    wrap(<TableView itemClickEvent="OPEN" entity={rows} columns={columns} />);
    expect(screen.getByRole('table').className).toContain('overflow-x-auto');
  });

  it('Show all appears only when rows are hidden', () => {
    const many = Array.from({ length: 4 }, (_, i) => ({ id: String(i), name: `R${i}`, amount: 1, credit: 1, note: 'n' }));
    const { unmount } = wrap(<TableView itemClickEvent="OPEN" entity={many} columns={columns} pageSize={2} />);
    expect(screen.getByText(/Show all/)).toBeTruthy();
    unmount();
    wrap(<TableView itemClickEvent="OPEN" entity={many} columns={columns} pageSize={10} />);
    expect(screen.queryByText(/Show all/)).toBeNull();
  });
});
