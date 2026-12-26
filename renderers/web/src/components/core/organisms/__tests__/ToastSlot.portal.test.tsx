import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ToastSlot } from '../ToastSlot';
import { EventBusProvider, useEventBus } from '../../../../core';

function Recorder({ seen }: { seen: string[] }) {
  const bus = useEventBus();
  React.useEffect(() => bus.onAny?.((e) => { seen.push(e.type); }), [bus, seen]);
  return null;
}

describe('B19: a dismissed toast sends the program no event it did not name', () => {
  const dismiss = (seen: string[]) => {
    render(
      <EventBusProvider debug={false}>
        <Recorder seen={seen} />
        <ToastSlot duration={0}>Saved</ToastSlot>
      </EventBusProvider>,
    );
    fireEvent.click(screen.getByRole('button'));
    fireEvent.animationEnd(screen.getByRole('status'));
  };

  it('emits neither DISMISS nor CLOSE, and the toast leaves', () => {
    const seen: string[] = [];
    dismiss(seen);
    expect(seen).toEqual([]);
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('control: before the dismiss the toast is shown', () => {
    renderSlot('Saved');
    expect(screen.getByText('Saved')).not.toBeNull();
  });
});

function renderSlot(children: React.ReactNode) {
  return render(
    <EventBusProvider debug={false}>
      <div style={{ containerType: 'inline-size' }}>
        <ToastSlot duration={0}>{children}</ToastSlot>
      </div>
    </EventBusProvider>,
  );
}

describe('ToastSlot', () => {
  it('portals its fixed toast out of the rendering container', () => {
    const { container } = renderSlot('Saved');
    const text = screen.getByText('Saved');
    expect(container.contains(text)).toBe(false);
    expect(document.body.contains(text)).toBe(true);
  });

  it('control: renders nothing without content', () => {
    renderSlot(null);
    expect(screen.queryByText('Saved')).toBeNull();
  });

  it('G-ORB-688: its toast paints above an open drawer (z-[60]) and a modal (z-[1000])', () => {
    renderSlot('Saved');
    let layer = 0;
    for (let p: HTMLElement | null = screen.getByText('Saved'); p; p = p.parentElement) {
      const m = /(?:^|\s)z-(?:\[(\d+)\]|(\d+))(?:\s|$)/.exec(p.className.toString());
      if (m) { layer = Number(m[1] ?? m[2]); break; }
    }
    expect(layer).toBeGreaterThan(1000);
  });
});
