/**
 * An unresolved list binding shows a visible error, never an empty grid.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DataGrid } from '../DataGrid';
import { EventBusProvider } from '../../../../core';

describe('DataGrid unresolved list binding', () => {
  it('names the prop that is not a list', () => {
    render(
      // @ts-expect-error fields deliberately not a list
      <DataGrid itemClickEvent="OPEN" entity={[{ id: '1', name: 'A' }]} fields="@config.fields" />,
      { wrapper: ({ children }) => <EventBusProvider>{children}</EventBusProvider> },
    );
    expect(screen.getByText(/fields is not a list/)).toBeInTheDocument();
  });
});
