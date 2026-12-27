import React, { useEffect } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { Carousel, type CarouselProps } from '../Carousel';
import { EventBusProvider, useEventBus } from '../../../../core';

const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
const asked = vi.fn();

function Listen() {
  const bus = useEventBus();
  useEffect(() => bus.on('UI:MORE', asked), [bus]);
  return null;
}

const tree = (props: Partial<CarouselProps>) => (
  <EventBusProvider>
    <Listen />
    <Carousel items={items} renderItem={(i) => <span>{i.id}</span>} aria-label="Feed" {...props} />
  </EventBusProvider>
);
const selected = () => screen.getAllByRole('tab').map((t) => t.getAttribute('aria-selected'));
const press = (key: string) => fireEvent.keyDown(screen.getByRole('region'), { key });
const paging = { loadMoreEvent: 'MORE', hasMore: true } as const;

afterEach(() => {
  asked.mockReset();
  vi.useRealTimers();
});

describe('Carousel paging', () => {
  it('asks again when the viewer moves after a load that added nothing', () => {
    const view = render(tree(paging));
    view.rerender(tree({ ...paging, isLoadingMore: true }));
    view.rerender(tree({ ...paging, isLoadingMore: false }));
    expect(asked).toHaveBeenCalledTimes(1);
    press('ArrowRight');
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('control: does not ask twice while the load is in flight', () => {
    const view = render(tree(paging));
    view.rerender(tree({ ...paging, isLoadingMore: true }));
    press('ArrowRight');
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

describe('Carousel autoplay', () => {
  const auto = { autoPlay: true, autoPlayInterval: 1000, slideChangeEvent: 'SLID' } as const;

  it('advances while the program repaints faster than the interval', () => {
    vi.useFakeTimers();
    const view = render(tree({ ...auto, slideChangePayload: { n: 0 } }));
    for (let n = 1; n <= 3; n += 1) {
      act(() => { vi.advanceTimersByTime(400); });
      view.rerender(tree({ ...auto, slideChangePayload: { n } }));
    }
    expect(selected()).toEqual(['false', 'true', 'false']);
  });

  it('control: advances once per interval without repaints', () => {
    vi.useFakeTimers();
    render(tree(auto));
    act(() => { vi.advanceTimersByTime(1000); });
    expect(selected()).toEqual(['false', 'true', 'false']);
  });
});

describe('Carousel autoplay interval', () => {
  it('does not advance when no interval is stated', () => {
    vi.useFakeTimers();
    render(tree({ autoPlay: true }));
    act(() => { vi.advanceTimersByTime(20000); });
    expect(selected()).toEqual(['true', 'false', 'false']);
  });

  it('control: a stated interval advances', () => {
    vi.useFakeTimers();
    render(tree({ autoPlay: true, autoPlayInterval: 5000 }));
    act(() => { vi.advanceTimersByTime(5000); });
    expect(selected()).toEqual(['false', 'true', 'false']);
  });
});
