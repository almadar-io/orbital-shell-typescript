import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { RelationSelect } from '../RelationSelect';
import { Input } from '../../../../core';
import { INPUT_FIELD_SURFACE } from '../../../../core/atoms/Input';
import { EventBusProvider } from '../../../../core';

const OPTIONS = [{ value: 'a', label: 'Acme' }];

function trigger(value?: string): HTMLElement {
  render(
    <EventBusProvider debug={false}>
      <RelationSelect options={OPTIONS} value={value} />
    </EventBusProvider>,
  );
  return screen.getAllByRole('button')[0];
}

describe('RelationSelect trigger reads as a form field', () => {
  it('the trigger carries the input field surface, not a button fill, so its chosen label is readable', () => {
    const el = trigger('a');
    expect(el.textContent).toContain('Acme');
    for (const cls of INPUT_FIELD_SURFACE.split(' ')) expect(el.className).toContain(cls);
    expect(el.className).not.toMatch(/\bbg-secondary\b/);
  });

  it('control: a text input carries the same field surface', () => {
    render(<Input name="n" value="x" onChange={() => undefined} />);
    const input = screen.getByRole('textbox');
    for (const cls of INPUT_FIELD_SURFACE.split(' ')) expect(input.className).toContain(cls);
  });
});
