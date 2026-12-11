// @vitest-environment jsdom
/**
 * Line charts skip an absent point (a gap, never a 0) and draw a dashed segment; bar charts draw a target line.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Chart } from '../Chart';
import { EventBusProvider } from '../../../../core';

const wrap = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);

describe('Chart line gaps and dashes', () => {
  it('an absent point draws no circle and no line through zero', () => {
    const { container } = wrap(
      <Chart chartType="line" series={[
        { name: 'b', data: [{ label: 'Jan', value: 5 }, { label: 'Feb', value: 6 }, { label: 'Mar', value: 7 }] },
        { name: 'a', data: [{ label: 'Jan', value: 10 }, { label: 'Mar', value: 20 }] },
      ]} />,
    );
    const svg = container.querySelector('svg') as SVGElement;
    expect(svg.querySelectorAll('circle').length).toBe(5);
    const paths = Array.from(svg.querySelectorAll('path'));
    // series a: Jan and Mar are not adjacent, so it has no segment at all
    expect(paths.length).toBe(1);
  });

  it('a point flagged dashed draws its segment dashed, the rest solid', () => {
    const { container } = wrap(
      <Chart chartType="line" series={[{ name: 'a', data: [{ label: 'Jan', value: 1 }, { label: 'Feb', value: 2 }, { label: 'Mar', value: 3, dashed: true }] }]} />,
    );
    const dashed = container.querySelector('path[data-chart-dashed]');
    expect(dashed?.getAttribute('stroke-dasharray')).toBe('6 4');
    expect(container.querySelectorAll('path').length).toBe(2);
  });
});

describe('Chart bar reference line', () => {
  it('draws the target line with its caption', () => {
    const { container } = wrap(
      <Chart chartType="bar" referenceLine={{ value: 100, label: 'Target' }} data={[{ label: 'A', value: 40 }, { label: 'B', value: 60 }]} />,
    );
    expect(container.querySelectorAll('[data-chart-reference-line]').length).toBe(2);
    expect(container.textContent).toContain('Target: 100');
  });

  it('control: no referenceLine draws none', () => {
    const { container } = wrap(<Chart chartType="bar" data={[{ label: 'A', value: 40 }]} />);
    expect(container.querySelector('[data-chart-reference-line]')).toBeNull();
  });
});
