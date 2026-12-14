/**
 * G-ORBITAL-SHELL-TYPESCRIPT-172: Label declares `text` and renders it before its children.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Label } from '../../src/core/atoms/Label';

describe('label text prop', () => {
  it('renders text as the label content', () => {
    render(<Label text="Name" htmlFor="n" />);
    expect(screen.getByText('Name').tagName).toBe('LABEL');
  });

  it('renders text before children and keeps it off the DOM attributes', () => {
    const { container } = render(<Label text="Name"><span>child</span></Label>);
    const label = container.querySelector('label');
    expect(label?.textContent).toBe('Namechild');
    expect(label?.hasAttribute('text')).toBe(false);
  });
});
