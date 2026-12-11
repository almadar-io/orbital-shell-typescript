/**
 * More than five tabs: five show, the rest sit under a "More" menu, and the
 * active tab always stays visible.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { Tabs, type TabItem } from '../Tabs';

const make = (n: number): TabItem[] => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, label: `Tab ${i + 1}`, badge: i === 6 ? 3 : undefined }));

describe('Tabs More menu', () => {
  it('shows five tabs and a More button for seven', () => {
    render(<Tabs items={make(7)} />);
    expect(screen.getAllByRole('tab').length).toBe(5);
    expect(screen.getByTestId('tabs-more')).toBeTruthy();
  });

  it('control: five tabs have no More button', () => {
    render(<Tabs items={make(5)} />);
    expect(screen.queryByTestId('tabs-more')).toBeNull();
  });

  it('the active tab past the cap is swapped into view', () => {
    render(<Tabs items={make(7)} activeTab="t7" />);
    const labels = screen.getAllByRole('tab').map((t) => t.getAttribute('data-testid'));
    expect(labels).toContain('tab-t7');
    expect(labels).not.toContain('tab-t5');
    expect(labels.length).toBe(5);
  });

  it('picking a tab from More activates it and brings it into view', () => {
    render(<Tabs items={make(7)} />);
    fireEvent.click(screen.getByTestId('tabs-more'));
    fireEvent.click(screen.getByText('Tab 7'));
    expect(screen.getByTestId('tab-t7').getAttribute('aria-selected')).toBe('true');
  });
});
