/**
 * A write to the row a form is bound to (a tick, another person's save) leaves what the viewer is typing;
 * binding another row replaces it.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, fireEvent, act } from '@testing-library/react';
import { Form, type SchemaField } from '../Form';
import { EventBusProvider } from '../../../../core';

const FIELDS: SchemaField[] = [
  { name: 'title', label: 'Title', type: 'string' },
  { name: 'note', label: 'Note', type: 'string' },
];

type Row = { id: string; title: string; note: string };

function open(row: Row) {
  const view = (r: Row) => <EventBusProvider debug={false}><Form fields={FIELDS} entity={r} /></EventBusProvider>;
  const rendered = render(view(row));
  const input = (name: string) => rendered.container.querySelector(`[name=${name}]`) as HTMLInputElement;
  return {
    input,
    type: (name: string, value: string) => act(() => { fireEvent.change(input(name), { target: { value } }); }),
    write: (r: Row) => act(() => { rendered.rerender(view(r)); }),
  };
}

const ROW: Row = { id: 'N-1', title: 'Old', note: 'a' };

describe('Form bound row', () => {
  it('a write to the bound row keeps the typed field and takes the others', () => {
    const form = open(ROW);
    form.type('title', 'Typing');
    form.write({ ...ROW, note: 'b' });
    expect(form.input('title').value).toBe('Typing');
    expect(form.input('note').value).toBe('b');
  });

  it('once the row holds what was typed, the field follows the row again', () => {
    const form = open(ROW);
    form.type('title', 'Saved');
    form.write({ ...ROW, title: 'Saved' });
    form.write({ ...ROW, title: 'Peer' });
    expect(form.input('title').value).toBe('Peer');
  });

  it('control: binding another row replaces the typed value', () => {
    const form = open(ROW);
    form.type('title', 'Typing');
    form.write({ id: 'N-2', title: 'Second', note: 'z' });
    expect(form.input('title').value).toBe('Second');
  });

  it('control: an untouched form shows a write to its row', () => {
    const form = open(ROW);
    form.write({ ...ROW, title: 'New' });
    expect(form.input('title').value).toBe('New');
  });
});
