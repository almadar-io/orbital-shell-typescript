/**
 * An empty chart names what is missing, like every list does (UI guidelines §5 empty states).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Chart } from '../Chart';
import { EventBusProvider } from '../../../../core';

const wrap = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);

describe('Chart empty state', () => {
  it('shows the declared empty title and description when there is no data', () => {
    wrap(<Chart chartType="bar" data={[]} emptyTitle="No hours logged yet" emptyDescription="Hours per client show here." />);
    expect(screen.getByText('No hours logged yet')).toBeTruthy();
    expect(screen.getByText('Hours per client show here.')).toBeTruthy();
  });

  it('control: with no declared title it falls back to the shell default', () => {
    wrap(<Chart chartType="bar" data={[]} />);
    expect(screen.getByText('No data available')).toBeTruthy();
  });
});
