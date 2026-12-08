import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TableView, type TableViewColumn } from '../TableView';
import { EventBusProvider } from '../../../../core';

const renderWithProvider = (ui: React.ReactElement) =>
  render(ui, { wrapper: ({ children }) => <EventBusProvider>{children}</EventBusProvider> });

const joined = (extra: Partial<TableViewColumn> = {}): readonly TableViewColumn[] => [
  { key: 'clientName', header: 'Where', keys: ['clientName', 'projectName', 'taskTitle'], separator: ' › ', ...extra },
];

describe('TableView column with keys', () => {
  it('joins the non-empty values with the separator', () => {
    renderWithProvider(<TableView itemClickEvent="ROW_OPENED" entity={[{ id: '1', clientName: 'Aria Hotels', projectName: 'Spring campaign', taskTitle: 'Banner set' }]} columns={joined()} />);
    expect(screen.getByText('Aria Hotels › Spring campaign › Banner set')).toBeInTheDocument();
  });

  it('skips an empty value without a dangling separator', () => {
    renderWithProvider(<TableView itemClickEvent="ROW_OPENED" entity={[{ id: '1', clientName: 'Aria Hotels', projectName: '', taskTitle: 'Banner set' }]} columns={joined()} />);
    expect(screen.getByText('Aria Hotels › Banner set')).toBeInTheDocument();
  });

  it('control: a column without keys reads its own field only', () => {
    renderWithProvider(<TableView itemClickEvent="ROW_OPENED" entity={[{ id: '1', clientName: 'Aria Hotels', projectName: 'Spring campaign' }]} columns={joined({ keys: undefined })} />);
    expect(screen.getByText('Aria Hotels')).toBeInTheDocument();
    expect(screen.queryByText(/Spring campaign/)).toBeNull();
  });
});

describe('TableView layout', () => {
  const cols: readonly TableViewColumn[] = [{ key: 'name', header: 'Name' }, { key: 'due', header: 'Due' }];
  const rows = [{ id: '1', name: 'Spring campaign', due: '2027-01-20' }];

  it('columns keeps the header row and drops the stacked cell labels at any width', () => {
    const { container } = renderWithProvider(<TableView itemClickEvent="ROW_OPENED" entity={rows} columns={cols} layout="columns" />);
    expect(container.querySelector('[data-stacked-label]')).toBeNull();
    expect(container.querySelector('[role="row"]')?.className).not.toContain('hidden');
  });

  it('control: auto stacks a narrow row and hides the header row under the small container', () => {
    const { container } = renderWithProvider(<TableView itemClickEvent="ROW_OPENED" entity={rows} columns={cols} />);
    expect(container.querySelector('[data-stacked-label]')).not.toBeNull();
    expect(container.querySelector('[role="row"]')?.className).toContain('hidden');
  });
});
