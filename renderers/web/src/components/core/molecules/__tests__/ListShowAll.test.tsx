/**
 * A list longer than its declared page shows the page and one "Show all (N)" that reveals every row at once:
 * stepping by a page left lone tails ("Show More (1 remaining)" on a 6-row list, owner 2026-12-08).
 */
import React from 'react';
import { beforeAll, describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DataList, type DataListField } from '../DataList';
import { DataGrid, type DataGridField } from '../DataGrid';
import { TableView, type TableViewColumn } from '../TableView';
import { EventBusProvider } from '../../../../core';
import { loadTestKernel } from '../../../../test-support/kernel-engine';

const wrap = (ui: React.ReactElement) =>
  render(ui, { wrapper: ({ children }) => <EventBusProvider>{children}</EventBusProvider> });

const rowsOf = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, name: `Person ${i + 1}` }));
const listFields: readonly DataListField[] = [{ name: 'name', variant: 'h4' }];
const gridFields: readonly DataGridField[] = [{ name: 'name', variant: 'h3' }];
const columns: readonly TableViewColumn[] = [{ key: 'name', header: 'Name' }];

const mounts: ReadonlyArray<readonly [string, (n: number) => ReturnType<typeof render>]> = [
  ['DataList', (n) => wrap(<DataList itemClickEvent="ROW_OPENED" entity={rowsOf(n)} fields={listFields} pageSize={5} />)],
  ['DataGrid', (n) => wrap(<DataGrid itemClickEvent="ROW_OPENED" entity={rowsOf(n)} fields={gridFields} pageSize={5} />)],
  ['TableView', (n) => wrap(<TableView itemClickEvent="ROW_OPENED" entity={rowsOf(n)} columns={columns} pageSize={5} />)],
];

describe('long lists show all at once', () => {
  beforeAll(async () => { await loadTestKernel(); });

  for (const [name, mount] of mounts) {
    it(`${name}: one row over the page offers Show all (6) and reveals every row`, () => {
      mount(6);
      expect(screen.queryByText('Person 6')).toBeNull();
      const button = screen.getByRole('button', { name: /show all \(6\)/i });
      fireEvent.click(button);
      expect(screen.getByText('Person 6')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /show all/i })).toBeNull();
    });

    it(`${name}: eleven rows reveal all eleven in one click, never in page steps`, () => {
      mount(11);
      fireEvent.click(screen.getByRole('button', { name: /show all \(11\)/i }));
      expect(screen.getByText('Person 11')).toBeInTheDocument();
      expect(screen.queryByText(/remaining/i)).toBeNull();
    });

    it(`control: ${name} with rows that fit the page shows no button`, () => {
      mount(5);
      expect(screen.getByText('Person 5')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /show all|show more/i })).toBeNull();
    });
  }
});
