import React, { useEffect } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { DataList } from '../DataList';
import { DataGrid } from '../DataGrid';
import { EventBusProvider, useEventBus } from '../../../../core';

const asked = vi.fn();

/** Reports an element in view once, on observe, as the browser does for an unchanged intersection. */
function stubObserver() {
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private cb: (entries: Array<{ isIntersecting: boolean }>) => void) {}
    observe() { this.cb([{ isIntersecting: true }]); }
    disconnect() { /* nothing to release */ }
  });
}

function Listen() {
  const bus = useEventBus();
  useEffect(() => bus.on('UI:MORE', asked), [bus]);
  return null;
}

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i), title: `Row ${i}` }));
const fields = [{ name: 'title', variant: 'h4' as const }];

afterEach(() => {
  asked.mockReset();
  vi.unstubAllGlobals();
});

describe.each([['DataList', DataList], ['DataGrid', DataGrid]] as const)('%s infinite scroll', (_name, List) => {
  const tree = (n: number) => (
    <EventBusProvider>
      <Listen />
      <List entity={rows(n)} fields={fields} infiniteScroll loadMoreEvent="MORE" itemClickEvent="OPEN" hasMore />
    </EventBusProvider>
  );

  it('asks again when a page adds one row and the end is still in view', () => {
    stubObserver();
    const view = render(tree(2));
    asked.mockClear();
    view.rerender(tree(3));
    expect(asked).toHaveBeenCalledTimes(1);
  });

  it('control: a repaint with the same rows does not ask again', () => {
    stubObserver();
    const view = render(tree(2));
    asked.mockClear();
    view.rerender(tree(2));
    expect(asked).not.toHaveBeenCalled();
  });
});

describe.each([['DataList', DataList], ['DataGrid', DataGrid]] as const)('%s without hasMore', (_name, List) => {
  const tree = (hasMore?: boolean) => (
    <EventBusProvider>
      <Listen />
      <List entity={rows(2)} fields={fields} infiniteScroll loadMoreEvent="MORE" itemClickEvent="OPEN" hasMore={hasMore} />
    </EventBusProvider>
  );

  it('asks for no page', () => {
    stubObserver();
    render(tree());
    expect(asked).not.toHaveBeenCalled();
  });

  it('control: with hasMore it asks', () => {
    stubObserver();
    // The listener is on the bus before the list is painted, as a mounted page's is.
    const view = render(<EventBusProvider><Listen /></EventBusProvider>);
    view.rerender(tree(true));
    expect(asked).toHaveBeenCalled();
  });
});
