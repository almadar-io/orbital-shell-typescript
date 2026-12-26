import React, { useEffect } from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { PullToRefresh } from '../PullToRefresh';
import { EventBusProvider, useEventBus, beginPending, endPending } from '../../../../core';

function Handler({ onKey }: { onKey: (key: string) => void }) {
  const bus = useEventBus();
  useEffect(
    () =>
      bus.on('UI:REFRESH', (event) => {
        const key = event.source?.pendingKey;
        if (key === undefined) return;
        beginPending(key);
        onKey(key);
      }),
    [bus, onKey],
  );
  return null;
}

function renderPull(onKey?: (key: string) => void) {
  return render(
    <EventBusProvider debug={false}>
      {onKey && <Handler onKey={onKey} />}
      <PullToRefresh refreshEvent="REFRESH">
        <span>rows</span>
      </PullToRefresh>
    </EventBusProvider>,
  );
}

function pull() {
  const rows = screen.getByText('rows');
  fireEvent.touchStart(rows, { touches: [{ clientY: 0 }] });
  fireEvent.touchMove(rows, { touches: [{ clientY: 200 }] });
  fireEvent.touchEnd(rows);
}

describe('PullToRefresh', () => {
  it('ends the spinner when the emitted event settles', () => {
    const keys: string[] = [];
    const view = renderPull((key) => keys.push(key));
    pull();
    expect(keys).toHaveLength(1);
    expect(view.container.querySelector('.opacity-100')).not.toBeNull();
    act(() => endPending(keys[0]));
    expect(view.container.querySelector('.opacity-100')).toBeNull();
  });

  it('control: keeps the spinner while the event is open', () => {
    vi.useFakeTimers();
    try {
      const keys: string[] = [];
      const view = renderPull((key) => keys.push(key));
      pull();
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(view.container.querySelector('.opacity-100')).not.toBeNull();
      act(() => endPending(keys[0]));
    } finally {
      vi.useRealTimers();
    }
  });

  it('ends at once when nobody handles the event', () => {
    const view = renderPull();
    pull();
    expect(view.container.querySelector('.opacity-100')).toBeNull();
  });
});
