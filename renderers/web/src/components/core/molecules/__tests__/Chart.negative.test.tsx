import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Chart } from '../Chart';
import { EventBusProvider } from '../../../../core';

const renderChart = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);
const place = (title: string) => {
  const el = screen.getByTitle(title);
  return { height: el.style.height, bottom: el.style.bottom };
};

describe('Chart vertical bars below zero', () => {
  it('a loss hangs below a zero line with a real height', () => {
    const { container } = renderChart(<Chart data={[{ label: 'Aria', value: -75 }, { label: 'Bled', value: 25 }]} look="bar-vertical" />);
    expect(place('Aria: -75')).toEqual({ height: '75%', bottom: '0%' });
    expect(place('Bled: 25')).toEqual({ height: '25%', bottom: '75%' });
    expect(container.querySelector<HTMLElement>('[data-chart-zero-line]')?.style.bottom).toBe('75%');
  });

  it('all losses still draw', () => {
    renderChart(<Chart data={[{ label: 'Aria', value: -62 }, { label: 'Mlinar', value: -247 }]} look="bar-vertical" />);
    expect(parseFloat(place('Mlinar: -247').height)).toBeGreaterThan(99);
    expect(parseFloat(place('Aria: -62').height)).toBeGreaterThan(24);
  });

  it('control: without a negative value there is no zero line and no offset', () => {
    const { container } = renderChart(<Chart data={[{ label: 'Jan', value: 10 }, { label: 'Feb', value: 20 }]} look="bar-vertical" />);
    expect(place('Jan: 10')).toEqual({ height: '50%', bottom: '' });
    expect(container.querySelector('[data-chart-zero-line]')).toBeNull();
  });
});
