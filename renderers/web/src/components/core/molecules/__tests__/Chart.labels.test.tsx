/**
 * Axis labels are read whole or left out: the launchpad's per-minute bars showed "03…" under every column, and
 * horizontal bars cut every name at 80 pixels.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Chart } from '../Chart';

const minutes = Array.from({ length: 30 }, (_, i) => ({ label: `03:${String(i + 10)}`, value: i }));
let held: PropertyDescriptor | undefined;

beforeEach(() => {
  held = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 420 });
});
afterEach(() => {
  if (held) Object.defineProperty(HTMLElement.prototype, 'clientWidth', held);
  else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
});

const drawn = (container: HTMLElement): string[] =>
  Array.from(container.querySelectorAll('span, p, text, div'))
    .filter((e) => e.children.length === 0)
    .map((e) => e.textContent ?? '')
    .filter((t) => /^03:\d\d$/.test(t));

describe('Chart axis labels', () => {
  for (const look of ['bar-vertical', 'line', 'area'] as const) {
    it(`${look}: more labels than fit are thinned to every n-th, whole`, () => {
      const { container } = render(<Chart look={look} data={minutes} />);
      const labels = drawn(container);
      expect(labels[0]).toBe('03:10');
      expect(labels.length).toBeGreaterThan(3);
      expect(labels.length).toBeLessThanOrEqual(12);
      expect(container.querySelector('.truncate')).toBeNull();
    });
  }

  it('control: labels that fit are all drawn', () => {
    const { container } = render(<Chart look="line" data={minutes.slice(0, 4)} />);
    expect(drawn(container)).toHaveLength(4);
  });

  it('a horizontal bar gives its name room and shows it whole', () => {
    render(<Chart look="bar-horizontal" data={[{ label: 'Browser: waiting for the server', value: 127 }, { label: 'Effects', value: 1 }]} />);
    const name = screen.getByText('Browser: waiting for the server');
    expect(name.className).not.toContain('truncate');
    expect(name.style.width).toBe('min(31ch, 45%)');
  });

  it('every horizontal row gives its value the same room, so equal values draw equal bars', () => {
    render(<Chart look="bar-horizontal" showValues data={[{ label: 'A', value: 100 }, { label: 'B', value: 99.123456789 }]} />);
    const widths = ['100', '99.123456789'].map((value) => screen.getByText(value).style.width);
    expect(widths).toEqual(['max(12ch, 40px)', 'max(12ch, 40px)']);
  });

  it('a last label that would pass the edge ends at its point; control: one inside is centred', () => {
    const { container } = render(<Chart look="line" data={['January 2026', 'Feb', 'December 2026'].map((label, value) => ({ label, value }))} />);
    const anchor = (label: string) => Array.from(container.querySelectorAll('text')).find((t) => t.textContent === label)?.getAttribute('text-anchor');
    expect(anchor('December 2026')).toBe('end');
    expect(anchor('Feb')).toBe('middle');
  });

  it('a colour stated on a point paints that bar; the others keep the series colour', () => {
    render(<Chart look="bar-horizontal" data={[{ label: 'A', value: 2, color: 'var(--color-muted-foreground)' }, { label: 'B', value: 5 }]} />);
    expect(screen.getByTitle('A: 2').style.backgroundColor).toBe('var(--color-muted-foreground)');
    expect(screen.getByTitle('B: 5').style.backgroundColor).toBe('var(--color-primary)');
  });
});
