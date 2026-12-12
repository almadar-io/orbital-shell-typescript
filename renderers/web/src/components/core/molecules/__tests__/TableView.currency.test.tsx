// @vitest-environment jsdom
/**
 * A column states its own currency (`currency: "EUR"`), so Project Friday's money reads in euros while a column
 * with no currency keeps the host's default.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { TableView } from '../TableView';
import { EventBusProvider, FormatLocale } from '../../../../core';

const rows = [{ id: 'a1', total: 1234.5 }];

const table = (currency: string | undefined, hostCurrency?: string) => (
  <EventBusProvider debug={false}>
   <FormatLocale value={undefined} currency={hostCurrency}>
    <TableView itemClickEvent="ROW_OPENED" entity={rows} columns={[{ key: 'total', field: 'total', header: 'Total', format: 'currency', ...(currency === undefined ? {} : { currency }) }]} />
     </FormatLocale>
  </EventBusProvider>
);

describe('TableView currency column', () => {
  it('writes the column in the currency it states', () => {
    const { container } = render(table('EUR', 'USD'));
    expect(container.textContent ?? '').toContain('€');
    expect(container.textContent ?? '').not.toContain('$');
  });

  it('control: a column that states none keeps the host default', () => {
    const { container } = render(table(undefined, 'USD'));
    expect(container.textContent ?? '').toContain('$');
  });
});
