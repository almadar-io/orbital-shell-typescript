// @vitest-environment jsdom
/**
 * On a phone the floating button sits tight in its corner and is smaller, so it covers as little of the page as
 * it can (Project Friday feedback: the assistant button covered content); from the `sm` width up it keeps its
 * usual inset and size.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FloatingActionButton } from '../FloatingActionButton';
import { EventBusProvider } from '../../../../core';

describe('FloatingActionButton on a phone', () => {
  it('a bottom-right button is inset less and smaller below sm', () => {
    const { container } = render(<EventBusProvider debug={false}><FloatingActionButton icon="sparkles" label="Assistant" action="OPEN" /></EventBusProvider>);
    const wrap = container.firstElementChild as HTMLElement;
    expect(wrap.className).toContain('bottom-3');
    expect(wrap.className).toContain('sm:bottom-6');
    const button = screen.getByRole('button');
    expect(button.className).toContain('max-sm:size-11');
  });

  it('control: a top-left button keeps its position classes', () => {
    const { container } = render(<EventBusProvider debug={false}><FloatingActionButton icon="plus" label="Add" action="ADD" position="top-left" /></EventBusProvider>);
    expect((container.firstElementChild as HTMLElement).className).toContain('top-6 left-6');
  });
});
