import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MermaidDiagram } from '../markdown/MermaidDiagram';
import { EventBusProvider } from '../../../../core';
import { DIAGRAM_SCOPE_VARS, scopeRule } from '../../../../test-support/diagram-tones';

const initialize = vi.fn();
const renderDiagram = vi.fn();

vi.mock('mermaid', () => ({
  default: {
    initialize: (...args: unknown[]) => initialize(...args),
    render: (...args: unknown[]) => renderDiagram(...args) as Promise<{ svg: string }>,
  },
}));

// A drawing paints only with the theme tones declared on its scope (no default palette).
const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <EventBusProvider debug={false}>
    <style>{scopeRule('[data-testid="mermaid-diagram"]', DIAGRAM_SCOPE_VARS)}</style>
    {children}
  </EventBusProvider>
);

const GRAPH = 'graph LR\n  A --> B';

describe('MermaidDiagram full screen', () => {
  beforeEach(() => {
    initialize.mockReset();
    renderDiagram.mockReset();
    renderDiagram.mockResolvedValue({ svg: '<svg viewBox="0 0 900 120" data-diagram="ok"><g>A→B</g></svg>' });
  });

  it('opens the drawn diagram full screen at its own width', async () => {
    render(<MermaidDiagram code={GRAPH} />, { wrapper: Wrapper });
    const open = await screen.findByRole('button', { name: 'Open full screen' });
    fireEvent.click(open);
    const dialog = await screen.findByRole('dialog');
    const copy = dialog.querySelector('[data-testid="mermaid-full"]');
    expect(copy?.innerHTML).toContain('data-diagram="ok"');
    expect((copy as HTMLElement).style.width).toBe('900px');
  });

  it('zooms the full-screen copy in and out', async () => {
    render(<MermaidDiagram code={GRAPH} />, { wrapper: Wrapper });
    fireEvent.click(await screen.findByRole('button', { name: 'Open full screen' }));
    const dialog = await screen.findByRole('dialog');
    const copy = dialog.querySelector('[data-testid="mermaid-full"]') as HTMLElement;
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(copy.style.width).toBe('1125px');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(copy.style.width).toBe('720px');
  });

  it('tapping the diagram itself opens it full screen', async () => {
    render(<MermaidDiagram code={GRAPH} />, { wrapper: Wrapper });
    await screen.findByRole('button', { name: 'Open full screen' });
    fireEvent.click(screen.getByTestId('mermaid-diagram'));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('control: a diagram that could not be drawn offers no full screen', async () => {
    renderDiagram.mockRejectedValue(new Error('parse'));
    render(<MermaidDiagram code={GRAPH} />, { wrapper: Wrapper });
    await screen.findByTestId('mermaid-unrenderable');
    expect(screen.queryByRole('button', { name: 'Open full screen' })).toBeNull();
  });
});
