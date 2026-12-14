import { useRef } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useScrollRegionStop } from '../useScrollRegionStop';

function Scroller() {
  const ref = useRef<HTMLDivElement>(null);
  const tabIndex = useScrollRegionStop(ref);
  return (
    <div ref={ref} role="group" aria-label="scroller" tabIndex={tabIndex}>
      content
    </div>
  );
}

function stubGeometry(scrollWidth: number, clientWidth: number): () => void {
  const proto = HTMLElement.prototype;
  const scrollDesc = Object.getOwnPropertyDescriptor(proto, 'scrollWidth');
  const clientDesc = Object.getOwnPropertyDescriptor(proto, 'clientWidth');
  Object.defineProperty(proto, 'scrollWidth', { configurable: true, get: () => scrollWidth });
  Object.defineProperty(proto, 'clientWidth', { configurable: true, get: () => clientWidth });
  return () => {
    if (scrollDesc) Object.defineProperty(proto, 'scrollWidth', scrollDesc);
    else delete (proto as { scrollWidth?: number }).scrollWidth;
    if (clientDesc) Object.defineProperty(proto, 'clientWidth', clientDesc);
    else delete (proto as { clientWidth?: number }).clientWidth;
  };
}

describe('useScrollRegionStop', () => {
  it('keeps a non-overflowing scroller out of the tab order', () => {
    const restore = stubGeometry(100, 100);
    render(<Scroller />);
    expect(screen.getByRole('group', { name: 'scroller' }).hasAttribute('tabindex')).toBe(false);
    restore();
  });

  it('makes an overflowing scroller a tab stop', () => {
    const restore = stubGeometry(300, 100);
    render(<Scroller />);
    expect(screen.getByRole('group', { name: 'scroller' }).getAttribute('tabindex')).toBe('0');
    restore();
  });
});
