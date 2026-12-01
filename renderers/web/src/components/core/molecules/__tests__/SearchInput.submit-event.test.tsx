/**
 * `submitEvent` is the declared Enter of a search box: pressing Enter with no suggestion highlighted emits
 * UI:{submitEvent} with the typed text, so a top-bar search opens its results page (Project Friday feedback:
 * "Enter does nothing"). A box that declares none keeps its old Enter: it searches at once.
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

const suggestions = [{ label: 'See all results', value: '/search/aria' }, { label: 'Aria Hotels', value: '/clients/c1' }];

function setup(props: Partial<React.ComponentProps<typeof SearchInput>> = {}) {
  const submitted = vi.fn();
  const picked = vi.fn();
  render(
    <EventBusProvider debug={false}>
      <Listen type="UI:QUICK_SEARCH_SUBMITTED" fn={submitted} />
      <Listen type="UI:PICK" fn={picked} />
      <SearchInput event="TYPED" suggestionEvent="PICK" suggestions={suggestions} debounceMs={50} value="aria" {...props} />
    </EventBusProvider>,
  );
  return { submitted, picked, input: screen.getByRole('combobox') };
}

describe('SearchInput submitEvent', () => {
  it('Enter with nothing highlighted emits the submit event with the typed text', () => {
    const { submitted, picked, input } = setup({ submitEvent: 'QUICK_SEARCH_SUBMITTED' });
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(submitted).toHaveBeenCalledWith(expect.objectContaining({ payload: { searchTerm: 'aria' } }));
    expect(picked).not.toHaveBeenCalled();
  });

  it('control: Enter on a highlighted suggestion still picks it, not submits', () => {
    const { submitted, picked, input } = setup({ submitEvent: 'QUICK_SEARCH_SUBMITTED' });
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(picked).toHaveBeenCalled();
    expect(submitted).not.toHaveBeenCalled();
  });

  it('control: a box with no submitEvent emits none', () => {
    const { submitted, input } = setup();
    fireEvent.focus(input);
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(submitted).not.toHaveBeenCalled();
  });

  it('edge: Enter on an empty box submits nothing', () => {
    const { submitted, input } = setup({ submitEvent: 'QUICK_SEARCH_SUBMITTED', value: '   ' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(submitted).not.toHaveBeenCalled();
  });
});
