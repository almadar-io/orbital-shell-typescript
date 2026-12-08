// @vitest-environment jsdom
/**
 * A `datetime` column shows the date and the time of day (Project Friday's audit log showed only the date); a
 * `date` column keeps showing the date alone.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { TableView } from '../TableView';
import { EventBusProvider } from '../../../../core';

const rows = [{ id: 'a1', when: '2026-11-30T14:05:00.000Z' }];

describe('TableView datetime column', () => {
  it('shows the time of day', () => {
    const { container } = render(<EventBusProvider debug={false}><TableView itemClickEvent="ROW_OPENED" entity={rows} columns={[{ key: 'when', field: 'when', header: 'When', format: 'datetime' }]} /></EventBusProvider>);
    expect(container.textContent ?? '').toMatch(/\d{1,2}[:.]\d{2}/);
  });

  it('control: a date column shows no time', () => {
    const { container } = render(<EventBusProvider debug={false}><TableView itemClickEvent="ROW_OPENED" entity={rows} columns={[{ key: 'when', field: 'when', header: 'When', format: 'date' }]} /></EventBusProvider>);
    expect(container.textContent ?? '').not.toMatch(/\d{1,2}:\d{2}/);
  });
});
