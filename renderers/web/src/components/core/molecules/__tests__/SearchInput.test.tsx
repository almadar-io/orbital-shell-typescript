/**
 * SearchInput Component Tests
 *
 * Tests for search input functionality including event bus integration.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SearchInput } from '../SearchInput';
import { EventBusProvider } from '../../../../core';
import { useEventBus } from '../../../../core';

// Test wrapper with EventBusProvider
const TestWrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <EventBusProvider debug={false}>{children}</EventBusProvider>
);

describe('SearchInput', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders with placeholder', () => {
    render(
      <TestWrapper>
        <SearchInput placeholder="Search products..." />
      </TestWrapper>
    );

    expect(screen.getByPlaceholderText('Search products...')).toBeInTheDocument();
  });

  it('calls onSearch callback when typing', async () => {
    const onSearch = vi.fn();

    render(
      <TestWrapper>
        <SearchInput onSearch={onSearch} debounceMs={100} />
      </TestWrapper>
    );

    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'test query' } });

    // Advance timers to trigger debounced callback
    vi.advanceTimersByTime(100);

    expect(onSearch).toHaveBeenCalledWith('test query');
  });

  it('emits UI:SEARCH event when event prop is provided', async () => {
    const eventListener = vi.fn();

    // Component that listens to events
    const EventListener: React.FC = () => {
      const eventBus = useEventBus();
      React.useEffect(() => {
        const unsubscribe = eventBus.on('UI:SEARCH', eventListener);
        return unsubscribe;
      }, [eventBus]);
      return null;
    };

    render(
      <TestWrapper>
        <EventListener />
        <SearchInput event="SEARCH" debounceMs={100} />
      </TestWrapper>
    );

    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'laptop' } });

    // Advance timers to trigger debounced event
    vi.advanceTimersByTime(100);

    expect(eventListener).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'UI:SEARCH',
        payload: { searchTerm: 'laptop' },
      })
    );
  });

  it('emits only the declared event, never a second UI:SEARCH', () => {
    const search = vi.fn();
    const typed = vi.fn();

    const EventListener: React.FC = () => {
      const eventBus = useEventBus();
      React.useEffect(() => {
        const offSearch = eventBus.on('UI:SEARCH', search);
        const offTyped = eventBus.on('UI:TYPED', typed);
        return () => { offSearch(); offTyped(); };
      }, [eventBus]);
      return null;
    };

    render(
      <TestWrapper>
        <EventListener />
        <SearchInput event="TYPED" debounceMs={100} />
      </TestWrapper>
    );

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'laptop' } });
    vi.advanceTimersByTime(100);

    expect(typed).toHaveBeenCalledTimes(1);
    expect(search).not.toHaveBeenCalled();
  });

  it('emits UI:CLEAR_SEARCH event when cleared', async () => {
    const eventListener = vi.fn();

    const EventListener: React.FC = () => {
      const eventBus = useEventBus();
      React.useEffect(() => {
        const unsubscribe = eventBus.on('UI:CLEAR_SEARCH', eventListener);
        return unsubscribe;
      }, [eventBus]);
      return null;
    };

    render(
      <TestWrapper>
        <EventListener />
        <SearchInput event="SEARCH" debounceMs={100} clearable />
      </TestWrapper>
    );

    // Type something first
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'test' } });
    vi.advanceTimersByTime(100);

    // Clear the input (find the clear button)
    const clearButton = screen.getByRole('button');
    fireEvent.click(clearButton);

    expect(eventListener).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'UI:CLEAR_SEARCH',
        payload: { searchTerm: '' },
      })
    );
  });

  it('does NOT emit events when event prop is not provided', async () => {
    const eventListener = vi.fn();

    const EventListener: React.FC = () => {
      const eventBus = useEventBus();
      React.useEffect(() => {
        const unsubscribe = eventBus.on('UI:SEARCH', eventListener);
        return unsubscribe;
      }, [eventBus]);
      return null;
    };

    render(
      <TestWrapper>
        <EventListener />
        <SearchInput debounceMs={100} />
      </TestWrapper>
    );

    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'test' } });

    // Advance timers
    vi.advanceTimersByTime(100);

    // Should NOT have emitted any events
    expect(eventListener).not.toHaveBeenCalled();
  });

  it('keeps the field enabled and focused while a search is loading', () => {
    const { rerender } = render(
      <TestWrapper>
        <SearchInput placeholder="Find" isLoading={false} />
      </TestWrapper>
    );
    const input = screen.getByPlaceholderText('Find');
    input.focus();
    rerender(
      <TestWrapper>
        <SearchInput placeholder="Find" isLoading />
      </TestWrapper>
    );
    const loading = screen.getByPlaceholderText('Find');
    expect(loading).not.toBeDisabled();
    expect(document.activeElement).toBe(loading);
    expect(loading.getAttribute('aria-busy')).toBe('true');
  });

  it('control: not busy when idle', () => {
    render(
      <TestWrapper>
        <SearchInput placeholder="Find" />
      </TestWrapper>
    );
    expect(screen.getByPlaceholderText('Find').getAttribute('aria-busy')).not.toBe('true');
  });
});

describe('SearchInput and the program value', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const box = (value: string, onSearch?: (term: string) => void) => (
    <TestWrapper>
      <SearchInput value={value} query="TaskQuery" debounceMs={100} onSearch={onSearch} />
    </TestWrapper>
  );
  const type = (text: string) => {
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } });
  };
  const shown = () => screen.getByRole<HTMLInputElement>('searchbox').value;

  it('keeps newer typing when a slow echo of an earlier term lands', () => {
    const { rerender } = render(box(''));
    type('inv');
    act(() => { vi.advanceTimersByTime(100); });
    type('invoice');
    act(() => { vi.advanceTimersByTime(100); });
    rerender(box('inv'));
    expect(shown()).toBe('invoice');
    rerender(box('invoice'));
    expect(shown()).toBe('invoice');
  });

  it('control: a value the box never sent replaces the text and cancels the pending search', () => {
    const onSearch = vi.fn();
    const { rerender } = render(box('', onSearch));
    type('inv');
    rerender(box('receipts', onSearch));
    act(() => { vi.advanceTimersByTime(100); });
    expect(shown()).toBe('receipts');
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('sends the pending term once when the box loses focus', () => {
    const onSearch = vi.fn();
    render(box('', onSearch));
    type('inv');
    fireEvent.blur(screen.getByRole('searchbox'));
    act(() => { vi.advanceTimersByTime(100); });
    expect(onSearch.mock.calls).toEqual([['inv']]);
  });

  it('control: blur with nothing pending sends nothing', () => {
    const onSearch = vi.fn();
    render(box('', onSearch));
    fireEvent.blur(screen.getByRole('searchbox'));
    expect(onSearch).not.toHaveBeenCalled();
  });

  it('shows the program value on return, not an earlier term of the same query name', () => {
    const first = render(box(''));
    type('inv');
    act(() => { vi.advanceTimersByTime(100); });
    first.unmount();
    render(box(''));
    expect(shown()).toBe('');
  });
});

describe('SearchInput states nothing on its own', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function Listen({ heard }: { heard: () => void }) {
    const bus = useEventBus();
    React.useEffect(() => bus.on('UI:SEARCH', heard), [bus, heard]);
    return null;
  }
  const typed = (props: Partial<React.ComponentProps<typeof SearchInput>>) => {
    const onSearch = vi.fn();
    const heard = vi.fn();
    render(
      <TestWrapper>
        <Listen heard={heard} />
        <SearchInput entity="Task" query="TaskQuery" onSearch={onSearch} {...props} />
      </TestWrapper>
    );
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'inv' } });
    return { onSearch, heard };
  };

  it('no delay and no event unless stated', () => {
    const { onSearch, heard } = typed({});
    expect(onSearch).toHaveBeenCalledWith('inv');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(heard).not.toHaveBeenCalled();
  });

  it('control: a stated delay and event are honoured', () => {
    const { onSearch, heard } = typed({ debounceMs: 100, event: 'SEARCH' });
    expect(onSearch).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(100); });
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
