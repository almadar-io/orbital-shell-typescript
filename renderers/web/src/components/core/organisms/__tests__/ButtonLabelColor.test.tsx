// @vitest-environment jsdom
/**
 * Text inside a filled button takes the button's own foreground colour; a label carrying the page's
 * `text-foreground` paints page-coloured text on the button fill (unreadable on a primary fill).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { EventBusProvider } from '../../../../core';
import { ChatBar } from '../ChatBar';
import { ControlButton } from '../../../game/atoms/ControlButton';

function pageColouredLabels(container: HTMLElement, fill: 'bg-primary' | 'bg-secondary'): string[] {
  return [...container.querySelectorAll('button')]
    .filter((b) => b.className.split(/\s+/).includes(fill))
    .flatMap((b) => [...b.querySelectorAll('span, p')])
    .filter((el) => el.className.split(/\s+/).includes('text-foreground'))
    .map((el) => el.textContent ?? '');
}

describe('labels inside filled buttons', () => {
  it('the paused chat bar Resume label takes the primary fill colour', () => {
    const { container } = render(<EventBusProvider debug={false}><ChatBar status="paused" /></EventBusProvider>);
    expect(container.querySelectorAll('button.bg-primary').length).toBeGreaterThan(0);
    expect(pageColouredLabels(container, 'bg-primary')).toEqual([]);
  });

  it('the failed chat bar Retry label takes the secondary fill colour', () => {
    const { container } = render(<EventBusProvider debug={false}><ChatBar status="error" /></EventBusProvider>);
    expect(container.querySelectorAll('button.bg-secondary').length).toBeGreaterThan(0);
    expect(pageColouredLabels(container, 'bg-secondary')).toEqual([]);
  });

  it('a labelled control button takes its fill colour', () => {
    const { container } = render(<EventBusProvider debug={false}><ControlButton label="Jump" variant="primary" /></EventBusProvider>);
    expect(container.querySelectorAll('button.bg-primary').length).toBeGreaterThan(0);
    expect(pageColouredLabels(container, 'bg-primary')).toEqual([]);
  });

  it('control: a label on the page, outside any button, keeps the page text colour', () => {
    const { container } = render(<EventBusProvider debug={false}><ChatBar status="running" activeGate="Building Tasks" /></EventBusProvider>);
    const gate = [...container.querySelectorAll('span, p')].find((el) => el.textContent === 'Building Tasks');
    expect(gate?.closest('button')).toBeFalsy();
  });
});
