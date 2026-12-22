/**
 * A list paints every row its program gives; a partial page exists only because a `.lolo` line makes it (owner 2026-12-22).
 */
import React from 'react';
import { afterEach, beforeAll, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DataList, type DataListField } from '../DataList';
import { DataGrid, type DataGridField } from '../DataGrid';
import { TableView, type TableViewColumn } from '../TableView';
import { EventBusProvider, useEventBus, type EventBusContextType } from '../../../../core';
import { loadTestKernel } from '../../../../test-support/kernel-engine';

const wrap = (ui: React.ReactElement) =>
  render(ui, { wrapper: ({ children }) => <EventBusProvider debug={false}>{children}</EventBusProvider> });

const rows = Array.from({ length: 12 }, (_, i) => ({ id: `r${i + 1}`, name: `Person ${i + 1}` }));
const listFields: readonly DataListField[] = [{ name: 'name', variant: 'h4' }];
const gridFields: readonly DataGridField[] = [{ name: 'name', variant: 'h3' }];
const columns: readonly TableViewColumn[] = [{ key: 'name', header: 'Name' }];

const mounts: ReadonlyArray<readonly [string, () => ReturnType<typeof render>]> = [
  ['DataList', () => wrap(<DataList itemClickEvent="ROW_OPENED" entity={rows} fields={listFields} />)],
  ['DataGrid', () => wrap(<DataGrid itemClickEvent="ROW_OPENED" entity={rows} fields={gridFields} />)],
  ['TableView', () => wrap(<TableView itemClickEvent="ROW_OPENED" entity={rows} columns={columns} />)],
];

describe('lists paint every row given', () => {
  beforeAll(async () => { await loadTestKernel(); });
  afterEach(() => { vi.unstubAllGlobals(); });

  for (const [name, mount] of mounts) {
    it(`${name}: 12 rows paint 12, with no show-all button`, () => {
      mount();
      for (const row of rows) expect(screen.getByText(row.name)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /show all|show more/i })).toBeNull();
    });
  }

  it("control: the program's own loadMoreEvent still fires", () => {
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private readonly callback: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() { this.callback([{ isIntersecting: true }]); }
      disconnect() {}
    });
    let bus: EventBusContextType | undefined;
    const heard: string[] = [];
    function Listen() {
      const current = useEventBus();
      if (!bus) {
        bus = current;
        current.on('UI:MORE', (event) => { heard.push(event.type); });
      }
      return null;
    }
    wrap(
      <>
        <Listen />
        <DataList itemClickEvent="ROW_OPENED" entity={rows} fields={listFields} infiniteScroll loadMoreEvent="MORE" hasMore />
      </>,
    );
    expect(heard).toContain('UI:MORE');
  });
});
