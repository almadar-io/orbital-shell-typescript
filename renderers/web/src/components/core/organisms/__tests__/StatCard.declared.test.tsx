import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatCard } from '../StatCard';
import { EventBusProvider } from '../../../../core';

const wrap = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);

describe('StatCard paints what the program computed', () => {
  it('a metric paints its declared value', () => {
    wrap(<StatCard metrics={[{ label: 'Tickets', value: 3 }]} />);
    expect(screen.getByText('3')).toBeTruthy();
  });

  it('a metric with no value paints 0 and counts nothing', () => {
    wrap(<StatCard metrics={[{ label: 'Tickets' }]} />);
    expect(screen.getByText('0')).toBeTruthy();
  });

  it('several metrics each paint their own value', () => {
    wrap(<StatCard metrics={[{ label: 'Pending', value: 2 }, { label: 'Shipped', value: 5 }]} />);
    expect(screen.getByText('Pending')).toBeTruthy();
    expect(screen.getByText('2')).toBeTruthy();
    expect(screen.getByText('Shipped')).toBeTruthy();
    expect(screen.getByText('5')).toBeTruthy();
  });

  it('a trend with no stated direction paints neutral', () => {
    const { container } = wrap(<StatCard label="Sales" value={10} trend={12} />);
    expect(container.querySelector('.text-muted-foreground')).not.toBeNull();
    expect(container.querySelector('.text-success')).toBeNull();
  });

  it('a stated direction paints its tone', () => {
    const { container } = wrap(<StatCard label="Sales" value={10} trend={12} trendDirection="up" />);
    expect(container.querySelector('.text-success')).not.toBeNull();
  });

  it('a loading card paints a skeleton', () => {
    const { container } = wrap(<StatCard label="Loading" isLoading />);
    expect(container.querySelector('[data-skeleton]')).not.toBeNull();
  });
});
