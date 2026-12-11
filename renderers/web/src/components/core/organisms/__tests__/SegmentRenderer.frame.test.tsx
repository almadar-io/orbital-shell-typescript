import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { SegmentRenderer } from '../SegmentRenderer';
import { EventBusProvider } from '../../../../core';

describe('SegmentRenderer frame', () => {
  it('draws its border and padding only from the md breakpoint, so a phone lesson runs edge to edge', () => {
    const { container } = render(<EventBusProvider debug={false}><SegmentRenderer segments={[{ type: 'markdown', content: 'Intro' }]} /></EventBusProvider>);
    const classes = (container.querySelector('[class*="space-y-6"]')?.className ?? '').split(/\s+/);
    expect(classes).not.toContain('border');
    expect(classes).not.toContain('p-2');
    expect(classes).toContain('md:border');
    expect(classes).toContain('md:p-4');
  });

  it('control: an empty lesson renders nothing', () => {
    const { container } = render(<EventBusProvider debug={false}><SegmentRenderer segments={[]} /></EventBusProvider>);
    expect(container.querySelector('[class*="space-y-6"]')).toBeNull();
  });
});
