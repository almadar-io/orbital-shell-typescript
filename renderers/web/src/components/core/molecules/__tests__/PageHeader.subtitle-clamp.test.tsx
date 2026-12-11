/**
 * A header's description shows two lines; when it runs longer, a "Show More"
 * control expands it and "Show Less" folds it back. Text that fits gets no control.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { PageHeader } from '../PageHeader';
import { EventBusProvider } from '../../../../core';

const withBus = (ui: React.ReactElement) =>
  render(ui, { wrapper: ({ children }) => <EventBusProvider>{children}</EventBusProvider> });

const original = {
  scroll: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight'),
  client: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight'),
};

function measure(scroll: number, client: number) {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => scroll });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => client });
}

afterEach(() => {
  if (original.scroll) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', original.scroll);
  if (original.client) Object.defineProperty(HTMLElement.prototype, 'clientHeight', original.client);
});

const goal = 'Understand the fundamental mechanisms by which artificial neural networks learn.';

describe('PageHeader subtitle clamp', () => {
  it('clamps a long description to two lines with a Show More control', () => {
    measure(120, 40);
    withBus(<PageHeader title="Path" subtitle={goal} />);
    expect(screen.getByText(goal).className).toContain('line-clamp-2');
    expect(screen.getByRole('button', { name: 'Show More' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('expands and folds back', () => {
    measure(120, 40);
    withBus(<PageHeader title="Path" subtitle={goal} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show More' }));
    expect(screen.getByText(goal).className).not.toContain('line-clamp-2');
    fireEvent.click(screen.getByRole('button', { name: 'Show Less' }));
    expect(screen.getByText(goal).className).toContain('line-clamp-2');
  });

  it('expands when the clamped text itself is clicked, and only Show Less folds it', () => {
    measure(120, 40);
    withBus(<PageHeader title="Path" subtitle={goal} />);
    fireEvent.click(screen.getByText(goal));
    expect(screen.getByText(goal).className).not.toContain('line-clamp-2');
    fireEvent.click(screen.getByText(goal));
    expect(screen.getByText(goal).className).not.toContain('line-clamp-2');
    fireEvent.click(screen.getByRole('button', { name: 'Show Less' }));
    expect(screen.getByText(goal).className).toContain('line-clamp-2');
  });

  it('control: text that fits does not react to a click', () => {
    measure(40, 40);
    withBus(<PageHeader title="Path" subtitle="Short goal." />);
    expect(screen.getByText('Short goal.').parentElement?.className).not.toContain('cursor-pointer');
  });

  it('control: a description that fits gets no control', () => {
    measure(40, 40);
    withBus(<PageHeader title="Path" subtitle="Short goal." />);
    expect(screen.queryByRole('button', { name: 'Show More' })).toBeNull();
  });
});
