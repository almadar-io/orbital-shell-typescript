/**
 * A search box given a scope (Project Friday feedback: "on a client, project or task page the search should look
 * inside it first, with one click to search everywhere") shows that place as a chip; removing it emits the declared
 * scope event so the program searches everywhere. A box with no scope draws no chip.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SearchInput } from '../SearchInput';
import { EventBusProvider, useEventBus } from '../../../../core';

function Listen({ type, fn }: { type: string; fn: (e: { payload?: Record<string, unknown> }) => void }): null {
  const bus = useEventBus();
  React.useEffect(() => bus.on(type, fn), [bus, type, fn]);
  return null;
}

describe('SearchInput scope chip', () => {
  it('shows the scope and emits the scope event when it is removed', () => {
    const cleared = vi.fn();
    render(
      <EventBusProvider debug={false}>
        <Listen type="UI:QUICK_SEARCH_SCOPE_CLEAR" fn={cleared} />
        <SearchInput scopeLabel="Aria Hotels" scopeEvent="QUICK_SEARCH_SCOPE_CLEAR" />
      </EventBusProvider>,
    );
    const chip = document.querySelector('[data-search-scope]');
    expect(chip?.textContent).toContain('Aria Hotels');
    fireEvent.click(chip as Element);
    expect(cleared).toHaveBeenCalledTimes(1);
  });

  it('control: a box with no scope draws no chip', () => {
    render(
      <EventBusProvider debug={false}>
        <SearchInput />
      </EventBusProvider>,
    );
    expect(document.querySelector('[data-search-scope]')).toBeNull();
    expect(screen.getByRole('searchbox')).toBeTruthy();
  });
});
