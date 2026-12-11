/**
 * DataGrid honours the same declared empty text and negative tone as TableView.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DataGrid, type DataGridField } from '../DataGrid';
import { EventBusProvider } from '../../../../core';

const wrap = (ui: React.ReactElement) =>
  render(ui, { wrapper: ({ children }) => <EventBusProvider>{children}</EventBusProvider> });

const fields: readonly DataGridField[] = [
  { name: 'name', variant: 'h4' },
  { name: 'amount', format: 'currency', tone: 'negative' },
  { name: 'credit', format: 'number', emptyValue: 'None', emptyOnZero: true },
  { name: 'note' },
];

describe('DataGrid empty and tone', () => {
  it('a null numeric field shows a dash', () => {
    wrap(<DataGrid itemClickEvent="OPEN" entity={[{ id: '1', name: 'A', amount: null, credit: 2, note: 'x' }]} fields={fields} />);
    expect(screen.getByText('—')).toBeInTheDocument();
  });
  it('emptyValue shows for null and for zero with emptyOnZero', () => {
    wrap(<DataGrid itemClickEvent="OPEN" entity={[{ id: '1', name: 'A', amount: 1, credit: 0, note: 'x' }, { id: '2', name: 'B', amount: 1, credit: null, note: 'x' }]} fields={fields} />);
    expect(screen.getAllByText('None').length).toBe(2);
  });
  it('control: an empty undeclared text field draws nothing', () => {
    wrap(<DataGrid itemClickEvent="OPEN" entity={[{ id: '1', name: 'A', amount: 1, credit: 1, note: null }]} fields={fields} />);
    expect(screen.queryByText('—')).toBeNull();
  });
  it('negative tone is red only below zero', () => {
    wrap(<DataGrid itemClickEvent="OPEN" entity={[{ id: '1', name: 'A', amount: -5, credit: 1, note: 'x' }, { id: '2', name: 'B', amount: 7, credit: 1, note: 'x' }]} fields={fields} />);
    expect(screen.getByText('-5.00').className).toContain('text-error');
    expect(screen.getByText('7.00').className).not.toContain('text-error');
  });
});
