/**
 * A tile's secondary text is its own muted line under the value, never glued to it: Friday's Overview
 * showed "41 %TARGET 80 %, TREND 33" because the target line was passed as the value's suffix (owner 2026-12-08).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { StatDisplay } from '../StatDisplay';
import { EventBusProvider } from '../../../../core';

const wrap = (ui: React.ReactElement) =>
  render(ui, { wrapper: ({ children }) => <EventBusProvider>{children}</EventBusProvider> });

describe('StatDisplay caption', () => {
  it('renders the caption as its own line, apart from the value', () => {
    wrap(<StatDisplay label="Utilisation" value="41 %" caption="target 80 %, trend 33" />);
    const value = screen.getByText('41 %');
    const caption = screen.getByText('target 80 %, trend 33');
    expect(value).not.toBe(caption);
    expect(value.textContent).toBe('41 %');
    expect(caption.closest('[data-stat-caption]')).not.toBeNull();
  });

  it('control: a suffix still joins the value text', () => {
    wrap(<StatDisplay label="Latency" value={12} suffix=" ms" />);
    expect(screen.getByText('12 ms')).toBeInTheDocument();
  });

  it('control: no caption renders no caption line', () => {
    const { container } = wrap(<StatDisplay label="Over scope" value="6" />);
    expect(container.querySelector('[data-stat-caption]')).toBeNull();
  });

  it('edge: an empty caption renders no caption line', () => {
    const { container } = wrap(<StatDisplay label="Over scope" value="6" caption="" />);
    expect(container.querySelector('[data-stat-caption]')).toBeNull();
  });

  it('edge: the compact form shows the caption too', () => {
    wrap(<StatDisplay label="Utilisation" value="41 %" caption="target 80 %" compact />);
    expect(screen.getByText('target 80 %').closest('[data-stat-caption]')).not.toBeNull();
  });
});
