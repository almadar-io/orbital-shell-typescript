import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, fireEvent, screen } from '@testing-library/react';
import type { AssetUrl } from '@almadar/core';
import { DataGrid, type DataGridField } from '../DataGrid';
import { EventBusProvider } from '../../../../core';

const fields: readonly DataGridField[] = [{ name: 'title', variant: 'h5' }];
const mark = '/mark.svg' as AssetUrl;
const rows = [{ id: 'a', title: 'Physics' }];

function openMenu(container: HTMLElement) {
  const trigger = container.querySelector('[data-testid="action-overflow"]') ?? screen.getAllByRole('button').find((b) => b.getAttribute('aria-label') !== null);
  if (trigger) fireEvent.click(trigger);
}

describe('DataGrid item action picture', () => {
  it('a menu action that declares an image shows it beside its label', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <DataGrid itemClickEvent="OPEN" entity={rows} fields={fields} itemActions={[{ label: 'Learn with others', event: 'CONNECT', image: mark, variant: 'ghost' }, { label: 'Delete', event: 'DELETE', variant: 'danger' }]} />
      </EventBusProvider>,
    );
    openMenu(container);
    const img = document.querySelector('img[src="/mark.svg"]');
    expect(img).not.toBeNull();
  });

  it('control: an action without an image draws no picture', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <DataGrid itemClickEvent="OPEN" entity={rows} fields={fields} itemActions={[{ label: 'Learn with others', event: 'CONNECT', icon: 'users', variant: 'ghost' }, { label: 'Delete', event: 'DELETE', variant: 'danger' }]} />
      </EventBusProvider>,
    );
    openMenu(container);
    expect(document.querySelector('img[src="/mark.svg"]')).toBeNull();
  });
});
