/**
 * A message box offers what an @ can name (Project Friday 1.2 feedback: "If you write @ it should give you a
 * drop down menu to search to tag people/clients/tasks"). The program hands the narrowed list; the box shows it,
 * Enter picks the highlighted one instead of sending, and with no list Enter still sends.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { InputGroup } from '../InputGroup';
import { EventBusProvider, useEventBus } from '../../../../core';

function Listen({ type, fn }: { type: string; fn: (e: { payload?: Record<string, unknown> }) => void }): null {
  const bus = useEventBus();
  React.useEffect(() => bus.on(type, fn), [bus, type, fn]);
  return null;
}

const people = [
  { label: 'Ana Novak', value: 'person:p1', badge: 'Person' },
  { label: 'Aria Hotels', value: 'client:c1', badge: 'Client' },
];

function setup(props: Partial<React.ComponentProps<typeof InputGroup>> = {}) {
  const sent = vi.fn();
  const picked = vi.fn();
  render(
    <EventBusProvider debug={false}>
      <Listen type="UI:SEND" fn={sent} />
      <Listen type="UI:PICK" fn={picked} />
      <InputGroup inputType="text" value="hello @a" onChange="DRAFT" action="SEND" suggestionEvent="PICK" {...props} />
    </EventBusProvider>,
  );
  return { sent, picked, input: screen.getByRole(props.suggestions !== undefined ? 'combobox' : 'textbox') };
}

describe('InputGroup suggestions', () => {
  it('shows the list with the first suggestion highlighted', () => {
    setup({ suggestions: people });
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual(['Ana NovakPerson', 'Aria HotelsClient']);
    expect(options[0].getAttribute('aria-selected')).toBe('true');
  });

  it('Enter picks the highlighted suggestion and does not send', () => {
    const { sent, picked, input } = setup({ suggestions: people });
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(picked).toHaveBeenCalledWith(expect.objectContaining({ payload: { value: 'client:c1', label: 'Aria Hotels' } }));
    expect(sent).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('a click picks the suggestion', () => {
    const { picked } = setup({ suggestions: people });
    fireEvent.mouseDown(screen.getAllByRole('option')[0]);
    expect(picked).toHaveBeenCalledWith(expect.objectContaining({ payload: { value: 'person:p1', label: 'Ana Novak' } }));
  });

  it('Escape closes the list and the next Enter sends', () => {
    const { sent, picked, input } = setup({ suggestions: people });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ payload: { value: 'hello @a' } }));
    expect(picked).not.toHaveBeenCalled();
  });

  it('control: an empty list shows nothing and Enter sends', () => {
    const { sent, picked, input } = setup({ suggestions: [] });
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(picked).not.toHaveBeenCalled();
  });

  it('control: a box with no suggestions knob is a plain text box', () => {
    const { sent, input } = setup();
    expect(input.getAttribute('role')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('opens above the box when placed on top', () => {
    setup({ suggestions: people, suggestionsPlacement: 'top' });
    expect(screen.getByRole('listbox').className).toContain('bottom-full');
  });
});
