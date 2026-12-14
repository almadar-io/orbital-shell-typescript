import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { Select } from '../Select';
import { EventBusProvider, useEventBus } from '../../../core';

const PEOPLE = [
  { value: 'u1', label: 'Amira Haddad' },
  { value: 'u2', label: 'Jonas Weber' },
  { value: 'u3', label: 'Lea Novak' },
];

function renderMulti(value: string[] | undefined) {
  return render(
    <EventBusProvider debug={false}>
      <Select label="Handed off to" multiple options={PEOPLE} value={value} placeholder="Add people" />
    </EventBusProvider>,
  );
}

describe('multi-select shows picked labels', () => {
  it('shows the placeholder and no chips when nothing is picked', () => {
    renderMulti([]);
    expect(screen.getByRole('combobox').textContent).toBe('Add people');
    expect(screen.queryByTestId('select-chips')).toBeNull();
  });

  it('shows the name of one picked option, not a count', () => {
    renderMulti(['u2']);
    const chips = screen.getByTestId('select-chips');
    expect(within(chips).getByText('Jonas Weber')).toBeTruthy();
    expect(screen.queryByText(/selected/i)).toBeNull();
  });

  it('shows every picked name', () => {
    renderMulti(['u1', 'u3']);
    const chips = screen.getByTestId('select-chips');
    expect(within(chips).getByText('Amira Haddad')).toBeTruthy();
    expect(within(chips).getByText('Lea Novak')).toBeTruthy();
    expect(within(chips).queryByText('Jonas Weber')).toBeNull();
  });

  it('removes a picked person from its chip', () => {
    const received: Array<string | string[]> = [];
    function Probe() {
      const bus = useEventBus();
      React.useEffect(() => bus.on('UI:PICK', (e) => {
        const v = e.payload?.value;
        if (Array.isArray(v) && v.every((x): x is string => typeof x === 'string')) received.push(v);
      }), [bus]);
      return null;
    }
    render(
      <EventBusProvider debug={false}>
        <Probe />
        <Select label="Handed off to" multiple options={PEOPLE} value={['u1', 'u3']} action="PICK" />
      </EventBusProvider>,
    );
    fireEvent.click(within(screen.getByTestId('select-chips')).getAllByRole('button')[0]);
    expect(received).toEqual([['u3']]);
  });
});
