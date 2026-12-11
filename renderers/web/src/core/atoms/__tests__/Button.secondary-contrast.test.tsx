/**
 * The secondary button draws from the theme's secondary tokens (fill, foreground, hairline border),
 * never the accent outline; ghost and danger stay distinct looks.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Button } from '../../index';

describe('Button secondary variant', () => {
  it('uses the secondary tokens with a hairline border', () => {
    render(<Button variant="secondary">Step</Button>);
    const cls = screen.getByRole('button', { name: 'Step' }).className;
    expect(cls).toContain('bg-secondary');
    expect(cls).toContain('text-secondary-foreground');
    expect(cls).toContain('border-border');
    expect(cls).toContain('hover:bg-secondary-hover');
  });

  it('draws no accent outline or accent hover fill', () => {
    render(<Button variant="secondary">Run</Button>);
    const cls = screen.getByRole('button', { name: 'Run' }).className;
    expect(cls).not.toContain('border-accent');
    expect(cls).not.toContain('bg-accent');
  });

  it('control: ghost stays transparent and primary stays filled', () => {
    render(<><Button variant="ghost">G</Button><Button variant="primary">P</Button></>);
    expect(screen.getByRole('button', { name: 'G' }).className).toContain('bg-transparent');
    expect(screen.getByRole('button', { name: 'G' }).className).not.toContain('bg-secondary');
    expect(screen.getByRole('button', { name: 'P' }).className).toContain('bg-primary');
  });
});
