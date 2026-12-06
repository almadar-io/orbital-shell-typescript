import React from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SplitPane } from '../SplitPane';

const stubWidth = (narrow: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({
  matches: narrow && q === '(max-width: 767.98px)', media: q, addEventListener: () => undefined, removeEventListener: () => undefined,
  onchange: null, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
}));

const panes = (responsive?: boolean) => (
  <SplitPane data-testid="split" responsive={responsive} ratio={64} left={<div data-testid="l">l</div>} right={<div data-testid="r">r</div>} />
);

describe('SplitPane responsive', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('narrower than 768px it stacks: one column, panes full width, no resize handle', () => {
    stubWidth(true);
    render(panes(true));
    expect(screen.getByTestId('split').className).toContain('flex-col');
    expect(screen.getByTestId('l').parentElement?.style.width).toBe('');
    const handle = screen.getByTestId('l').parentElement?.nextElementSibling as HTMLElement;
    expect(handle.style.display).toBe('none');
  });

  it('control: wider than 768px it stays side by side at its ratio', () => {
    stubWidth(false);
    render(panes(true));
    expect(screen.getByTestId('split').className).toContain('flex-row');
    expect(screen.getByTestId('l').parentElement?.style.width).toBe('64%');
  });

  it('control: without responsive a narrow screen keeps the split', () => {
    stubWidth(true);
    render(panes());
    expect(screen.getByTestId('split').className).toContain('flex-row');
    expect(screen.getByTestId('l').parentElement?.style.width).toBe('64%');
  });

  it('keeps the same pane elements when the screen narrows', () => {
    stubWidth(false);
    const { rerender } = render(panes(true));
    const right = screen.getByTestId('r').parentElement;
    stubWidth(true);
    rerender(panes(true));
    expect(screen.getByTestId('r').parentElement).toBe(right);
  });
});
