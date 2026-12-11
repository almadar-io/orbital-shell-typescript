/**
 * An `iconOnly` header action draws its icon or `image` with no label text (the
 * label is its accessible name and tooltip), stays visible at every width, and
 * does not count toward the two labelled actions or enter the overflow menu.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PageHeader } from '../PageHeader';
import { EventBusProvider } from '../../../../core';

const withBus = (ui: React.ReactElement) =>
  render(ui, { wrapper: ({ children }) => <EventBusProvider>{children}</EventBusProvider> });

const connect = { label: 'Learn with others', event: 'CONNECT', iconOnly: true, image: '/img/mark.svg' };
const next = { label: 'Add the next level', event: 'NEXT', variant: 'primary' as const };

describe('PageHeader icon-only action', () => {
  it('names the button by its label and draws only the image', () => {
    withBus(<PageHeader title="Path" actions={[next, connect]} />);
    const btn = screen.getByRole('button', { name: 'Learn with others' });
    expect(btn.getAttribute('title')).toBe('Learn with others');
    expect(btn.textContent).toBe('');
    expect(btn.querySelector('img')?.getAttribute('src')).toBe('/img/mark.svg');
  });

  it('stays visible on narrow headers and leaves no overflow behind', () => {
    withBus(<PageHeader title="Path" actions={[next, connect]} />);
    const btn = screen.getByRole('button', { name: 'Learn with others' });
    expect(btn.className).not.toContain('hidden');
    expect(screen.queryByTestId('page-header-overflow-compact')).toBeNull();
    expect(screen.queryByTestId('page-header-overflow')).toBeNull();
  });

  it('does not take one of the two labelled places', () => {
    const third = { label: 'Export', event: 'EXPORT' };
    withBus(<PageHeader title="Path" actions={[next, connect, third]} />);
    expect(screen.getByTestId('action-EXPORT')).toBeTruthy();
    expect(screen.queryByTestId('page-header-overflow')).toBeNull();
  });

  it('control: a labelled second action still hides on narrow headers', () => {
    withBus(<PageHeader title="Path" actions={[next, { label: 'Export', event: 'EXPORT' }]} />);
    expect(screen.getByTestId('action-EXPORT').className).toContain('hidden sm:inline-flex');
    expect(screen.getByTestId('page-header-overflow-compact')).toBeTruthy();
  });
});
