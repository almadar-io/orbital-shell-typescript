/**
 * A table wider than its column shows which side has more: the cut edge fades out until it is scrolled into view.
 */
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MarkdownContent } from '../MarkdownContent';

const TABLE = '| Domain | How it shows up |\n|---|---|\n| Physics | Related rates |';
const proto = HTMLElement.prototype;
const saved = ['scrollWidth', 'clientWidth'].map((k) => [k, Object.getOwnPropertyDescriptor(proto, k)] as const);

function size(scrollWidth: number, clientWidth: number) {
  Object.defineProperty(proto, 'scrollWidth', { configurable: true, get: () => scrollWidth });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => clientWidth });
}

afterEach(() => {
  for (const [k, d] of saved) if (d) Object.defineProperty(proto, k, d);
});

describe('MarkdownContent table edge', () => {
  it('a table wider than its column marks the end side as having more', () => {
    size(600, 300);
    render(<MarkdownContent content={TABLE} />);
    const group = screen.getByRole('group', { name: 'Table' });
    expect(group.dataset.moreEnd).toBe('true');
    expect(group.dataset.moreStart).toBeUndefined();
  });

  it('scrolled to the end, the start side has more and the end does not', () => {
    size(600, 300);
    render(<MarkdownContent content={TABLE} />);
    const group = screen.getByRole('group', { name: 'Table' });
    group.scrollLeft = 300;
    fireEvent.scroll(group);
    expect(group.dataset.moreStart).toBe('true');
    expect(group.dataset.moreEnd).toBeUndefined();
  });

  it('control: a table that fits shows no edge', () => {
    size(300, 300);
    render(<MarkdownContent content={TABLE} />);
    const group = screen.getByRole('group', { name: 'Table' });
    expect(group.dataset.moreEnd).toBeUndefined();
    expect(group.dataset.moreStart).toBeUndefined();
  });
});
