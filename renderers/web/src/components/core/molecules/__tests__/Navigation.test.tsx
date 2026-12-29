import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Navigation } from '../Navigation';
import { EventBusProvider } from '../../../../core';

const items = [{ id: 'home', label: 'Home', href: '/' }];
const wrap = (ui: React.ReactElement) => render(<EventBusProvider debug={false}>{ui}</EventBusProvider>);

describe('Navigation', () => {
  it('keeps the items it has while they load again', () => {
    wrap(<Navigation items={items} isLoading />);
    expect(screen.getByRole('navigation').getAttribute('aria-busy')).toBe('true');
    expect(screen.getByRole('link', { name: 'Home' })).toBeInTheDocument();
  });

  it('shows the shared loading state while it has no items yet', () => {
    wrap(<Navigation items={[]} isLoading />);
    expect(screen.getByRole('navigation').getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByRole('link', { name: 'Home' })).toBeNull();
    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });

  it('shows the shared error state instead of stale items', () => {
    wrap(<Navigation items={items} error={{ message: 'Navigation unavailable' }} />);
    expect(screen.getByRole('alert').textContent).toContain('Navigation unavailable');
    expect(screen.queryByRole('link', { name: 'Home' })).toBeNull();
  });

  it('renders items when neither state is set', () => {
    wrap(<Navigation items={items} />);
    expect(screen.getByRole('link', { name: 'Home' }).getAttribute('href')).toBe('/');
    expect(screen.getByRole('navigation').getAttribute('aria-busy')).toBeNull();
  });
});
