/**
 * A people grid declares `imageLook: "avatar"`: each card shows a small round avatar beside
 * the name, the person's initials when there is no photo, never the wide photo placeholder.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import type { EntityRow } from '@almadar/core';
import { DataGrid, type DataGridField } from '../DataGrid';
import { EventBusProvider } from '../../../../core';

const wrap = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);
const fields: readonly DataGridField[] = [{ name: 'name', variant: 'h4' }];
const rows: EntityRow[] = [
  { id: 'p1', name: 'Ana Novak', avatar: 'https://example.com/ana.jpg' },
  { id: 'p2', name: 'Luka Kovač' },
];

describe('DataGrid avatar look', () => {
  it('shows initials for a person without a photo and no wide media placeholder', () => {
    const { container, getByText } = wrap(<DataGrid itemClickEvent="ROW_OPENED" entity={rows} fields={fields} imageField="avatar" imageLook="avatar" cols={3} />);
    expect(container.querySelector('[data-media-placeholder]')).toBeNull();
    expect(container.querySelector('.aspect-video')).toBeNull();
    expect(getByText('LK')).toBeTruthy();
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  it('control: the default media look keeps the wide placeholder', () => {
    const { container } = wrap(<DataGrid itemClickEvent="ROW_OPENED" entity={rows} fields={fields} imageField="avatar" cols={3} />);
    expect(container.querySelector('[data-media-placeholder]')?.className).toContain('aspect-video');
  });
});
