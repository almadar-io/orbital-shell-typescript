/**
 * A wide markdown table scrolls inside a named group a keyboard can reach (axe scrollable-region-focusable).
 */
import React from 'react';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MarkdownContent } from '../MarkdownContent';

// jsdom measures no layout; a scroller is a tab stop only while its content overflows (useScrollRegionStop), so these tests state an overflowing box.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => 300 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 100 });
});
afterAll(() => {
  delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

describe('MarkdownContent tables', () => {
  it('a table sits in a named, focusable group', () => {
    render(<MarkdownContent content={'| Tag | Meaning |\n|---|---|\n| runtime | in memory |'} />);
    const group = screen.getByRole('group', { name: 'Table' });
    expect(group.getAttribute('tabindex')).toBe('0');
    expect(group.querySelector('table')).not.toBeNull();
  });

  it('control: text without a table has no such group', () => {
    render(<MarkdownContent content={'Just a sentence.'} />);
    expect(screen.queryByRole('group', { name: 'Table' })).toBeNull();
  });
});
