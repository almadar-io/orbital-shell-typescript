import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { TourSpotlight } from '../TourSpotlight';
import { EventBusProvider, useEventBus } from '../../../../core';

const original = HTMLElement.prototype.scrollIntoView;

function Listen({ event, onHear }: { event: string; onHear: () => void }) {
  const bus = useEventBus();
  React.useEffect(() => bus.on(`UI:${event}`, onHear), [bus, event, onHear]);
  return null;
}

function page(node: React.ReactNode) {
  return render(
    <EventBusProvider debug={false}>
      <div id="rate-slider" style={{ width: 40, height: 10 }}>slider</div>
      {node}
    </EventBusProvider>,
  );
}

describe('TourSpotlight', () => {
  afterEach(() => {
    HTMLElement.prototype.scrollIntoView = original;
  });

  it('scrolls the named element into view, rings it, and opens the step card titled by the step', () => {
    const scrolled: string[] = [];
    HTMLElement.prototype.scrollIntoView = vi.fn(function (this: HTMLElement) {
      scrolled.push(this.id);
    });
    page(<TourSpotlight targetId="rate-slider" title="The learning rate" content={<span>Drag it</span>} />);
    expect(scrolled).toEqual(['rate-slider']);
    expect(screen.getByRole('dialog', { name: 'The learning rate' })).toBeTruthy();
    expect(screen.getByText('Drag it')).toBeTruthy();
    expect(document.querySelector('[data-tour-ring]')).not.toBeNull();
  });

  it('the close button announces the dismiss event', () => {
    HTMLElement.prototype.scrollIntoView = vi.fn();
    const heard = vi.fn();
    page(
      <>
        <Listen event="TOUR_SKIP_PRESS" onHear={heard} />
        <TourSpotlight targetId="rate-slider" title="Step" content="x" dismissEvent="TOUR_SKIP_PRESS" />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('control: an empty target shows nothing and moves nothing', () => {
    const spy = vi.fn();
    HTMLElement.prototype.scrollIntoView = spy;
    page(<TourSpotlight targetId="" title="Step" content="x" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
  });
  it('the dimmed page lets clicks through, so a bottom bar under it still works', () => {
    HTMLElement.prototype.scrollIntoView = vi.fn();
    page(<TourSpotlight targetId="rate-slider" title="Step" content="x" />);
    const scrims = Array.from(document.querySelectorAll('.bg-scrim'));
    expect(scrims.length).toBe(4);
    for (const el of scrims) expect(el.className).toContain('pointer-events-none');
  });
  it('docked: the card stays in a fixed corner whatever the page does, and the element is ringed without dimming', () => {
    HTMLElement.prototype.scrollIntoView = vi.fn();
    page(<TourSpotlight targetId="rate-slider" title="Your turn" content={<span>Drag it</span>} docked dim={false} />);
    const card = screen.getByRole('dialog', { name: 'Your turn' });
    expect(card.getAttribute('data-tour-docked')).not.toBeNull();
    expect(card.className).toContain('fixed');
    expect(screen.getByText('Drag it')).toBeTruthy();
    expect(document.querySelector('[data-tour-ring]')).not.toBeNull();
    expect(document.querySelectorAll('.bg-scrim').length).toBe(0);
  });
});
