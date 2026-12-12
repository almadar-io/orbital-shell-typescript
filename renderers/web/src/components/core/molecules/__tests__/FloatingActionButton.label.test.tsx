// @vitest-environment jsdom
/**
 * A label passed to the floating button is visible beside the icon (from sm up) and is always the tooltip and
 * accessible name.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FloatingActionButton } from '../FloatingActionButton';
import { EventBusProvider } from '../../../../core';

describe('FloatingActionButton label', () => {
  it('shows the label as text, tooltip and accessible name', () => {
    render(<EventBusProvider debug={false}><FloatingActionButton icon="plus" label="New meeting" action="NEW" /></EventBusProvider>);
    const button = screen.getByRole('button', { name: 'New meeting' });
    expect(button.getAttribute('title')).toBe('New meeting');
    const text = screen.getByText('New meeting');
    expect(text.className).not.toContain('sr-only ');
    expect(text.className).toContain('max-sm:sr-only');
  });

  it('the label takes the button colour, not the page text colour', () => {
    render(<EventBusProvider debug={false}><FloatingActionButton icon="plus" label="New meeting" action="NEW" /></EventBusProvider>);
    const text = screen.getByText('New meeting');
    expect(text.className).toContain('text-inherit');
    expect(text.className).not.toContain('text-foreground');
  });

  it('control: the hint bubble on the card keeps the page text colour', () => {
    render(<EventBusProvider debug={false}><FloatingActionButton icon="plus" label="New meeting" hint="Ask me" action="NEW" /></EventBusProvider>);
    expect(screen.getByText('Ask me').className).toContain('text-foreground');
  });

  it('control: no label keeps the default accessible name and no tooltip', () => {
    render(<EventBusProvider debug={false}><FloatingActionButton icon="plus" action="NEW" /></EventBusProvider>);
    expect(screen.getByRole('button').hasAttribute('title')).toBe(false);
  });
});
