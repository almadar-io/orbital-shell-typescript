import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Chart } from '../Chart';

const DATA = [{ label: 'Jul', value: 1200 }, { label: 'Aug', value: 400 }];

describe('Chart axis titles', () => {
  it('a bar chart draws both titles', () => {
    render(<Chart look="bar-vertical" data={DATA} xAxisLabel="Month" yAxisLabel="Revenue" />);
    expect(screen.getByText('Month')).toBeTruthy();
    expect(screen.getByText('Revenue')).toBeTruthy();
  });

  it('a pie chart draws neither', () => {
    render(<Chart look="pie" data={DATA} xAxisLabel="Month" yAxisLabel="Revenue" />);
    expect(screen.queryByText('Month')).toBeNull();
    expect(screen.queryByText('Revenue')).toBeNull();
  });

  it('control: no titles are drawn unless declared', () => {
    const { container } = render(<Chart look="line" data={DATA} />);
    expect(container.textContent).not.toContain('Month');
  });
});
