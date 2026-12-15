// @vitest-environment jsdom
/**
 * Project Friday clients table: "⚠ Over scope" overlapped the next column because the badge column's floor was
 * measured from the raw value ("over") and capped like truncatable text. A badge never truncates, so its floor is
 * the label it draws, plus its icon and padding.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TableView, type TableViewColumn } from '../TableView';
import { EventBusProvider } from '../../../../core';

const columns: readonly TableViewColumn[] = [
  { key: 'scope', header: 'Scope', format: 'badge', labels: { over: 'Over scope', ok: 'In scope' }, iconMap: { over: 'alert-triangle' } },
  { key: 'note', header: 'Note' },
];
const rows = [{ id: '1', scope: 'over', note: 'A long note that may truncate freely' }];

function floors(): number[] {
  const headerRow = screen.getAllByRole('columnheader')[0].parentElement as HTMLElement;
  return (headerRow.style.gridTemplateColumns.match(/minmax\((\d+)ch/g) ?? []).map((t) => Number(/(\d+)ch/.exec(t)?.[1]));
}

describe('TableView badge column floor', () => {
  it('floors a badge column at its drawn label, icon and padding', () => {
    render(<EventBusProvider debug={false}><TableView itemClickEvent="ROW_OPENED" entity={rows} columns={columns} /></EventBusProvider>);
    const [scope] = floors();
    expect(scope).toBeGreaterThanOrEqual('Over scope'.length + 2 + 4);
  });

  it('control: a text column keeps the capped floor so it can truncate', () => {
    render(<EventBusProvider debug={false}><TableView itemClickEvent="ROW_OPENED" entity={rows} columns={columns} /></EventBusProvider>);
    const [, note] = floors();
    expect(note).toBeLessThanOrEqual(8);
  });
});
