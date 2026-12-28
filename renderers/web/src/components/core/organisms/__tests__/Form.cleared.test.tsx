/**
 * A field the viewer emptied is saved empty: neither the bound row's value nor the
 * declared default comes back, and a required one stops the submit.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, fireEvent, act, screen } from '@testing-library/react';
import type { EntityRow } from '@almadar/core';
import { Form, type FormSection, type SchemaField } from '../Form';
import { EventBusProvider, useEventBus } from '../../../../core';

interface Mounted {
  spy: ReturnType<typeof vi.fn>;
  form: HTMLFormElement;
}

function mount(fields: SchemaField[], initialData: EntityRow, sections?: FormSection[]): Mounted {
  const spy = vi.fn();
  function Listen(): null {
    const bus = useEventBus();
    React.useEffect(() => bus.on('UI:SAVE', (e) => spy(e.payload)), [bus]);
    return null;
  }
  render(
    <EventBusProvider debug={false}>
      <Listen />
      <Form
        fields={fields}
        sections={sections}
        initialData={initialData}
        submitEvent="SAVE"
        relationsData={{ ownerId: [{ value: 'u1', label: 'One' }], memberIds: [{ value: 'u1', label: 'One' }] }}
      />
    </EventBusProvider>,
  );
  return { spy, form: document.querySelector('form') as HTMLFormElement };
}

const press = (form: HTMLFormElement) => act(() => { fireEvent.click(form.querySelector('button[type=submit]') as Element); });
const qtyInput = (form: HTMLFormElement) => form.querySelector('input[name=qty]') as HTMLInputElement;
const empty = (form: HTMLFormElement) => act(() => { fireEvent.change(qtyInput(form), { target: { value: '' } }); });

const qty = (required: boolean): SchemaField => ({ name: 'qty', label: 'Qty', type: 'number', defaultValue: 3, required });
const owner: SchemaField = { name: 'ownerId', label: 'Owner', type: 'relation', relation: { entity: 'User' } };
const members = (required: boolean): SchemaField => ({
  name: 'memberIds', label: 'Members', type: 'relation', required, relation: { entity: 'User', cardinality: 'many' },
});

describe('Form cleared fields', () => {
  it('a cleared number stays empty and is submitted empty, over the row and the default', () => {
    const { spy, form } = mount([qty(false)], { id: '1', qty: 5 });
    empty(form);
    expect(qtyInput(form).value).toBe('');
    press(form);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ data: { id: '1', qty: null } }));
  });

  it('control: an untouched number is submitted as the row holds it', () => {
    const { spy, form } = mount([qty(false)], { id: '1', qty: 5 });
    press(form);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ data: { id: '1', qty: 5 } }));
  });

  it('a cleared section field is submitted empty', () => {
    const { spy, form } = mount([], { id: '1', qty: 5 }, [{ id: 'more', title: 'More', fields: [qty(false)] }]);
    empty(form);
    expect(qtyInput(form).value).toBe('');
    press(form);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ data: { id: '1', qty: null } }));
  });

  it('a cleared required number stays empty and the form refuses to submit', () => {
    const { spy, form } = mount([qty(true)], { id: '1', qty: 5 });
    empty(form);
    expect(qtyInput(form).value).toBe('');
    expect(qtyInput(form).validity.valueMissing).toBe(true);
    press(form);
    expect(spy).not.toHaveBeenCalled();
  });

  it.each(['date', 'datetime'])('a cleared %s is submitted as null, which an optional instant admits', (type) => {
    const { spy, form } = mount([{ name: 'due', label: 'Due', type }], { id: '1', due: '2026-12-02T10:00:00.000Z' });
    act(() => { fireEvent.change(form.querySelector('input[name=due]') as HTMLInputElement, { target: { value: '' } }); });
    press(form);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ data: { id: '1', due: null } }));
  });

  it('a cleared linked record is submitted empty', () => {
    const { spy, form } = mount([owner], { id: '1', ownerId: 'u1' });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Clear' })); });
    press(form);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ data: { id: '1', ownerId: null } }));
  });

  it('a required list of linked records emptied by the viewer stops the submit', () => {
    const { spy, form } = mount([members(true)], { id: '1', memberIds: ['u1'] });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Clear selection: One' })); });
    expect(form.checkValidity()).toBe(false);
    press(form);
    expect(spy).not.toHaveBeenCalled();
  });

  it('control: a required list that holds a record submits', () => {
    const { spy, form } = mount([members(true)], { id: '1', memberIds: ['u1'] });
    press(form);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ data: { id: '1', memberIds: ['u1'] } }));
  });

  it('a cleared number whose type cannot be empty stops the submit and keeps the other edits', () => {
    const { spy, form } = mount(
      [{ name: 'qty', label: 'Qty', type: 'number', nullable: false }, { name: 'title', label: 'Title', type: 'string' }],
      { id: '1', qty: 5, title: 'Old' },
    );
    const title = form.querySelector('input[name=title]') as HTMLInputElement;
    act(() => { fireEvent.change(title, { target: { value: 'New' } }); });
    empty(form);
    expect(qtyInput(form).validity.valueMissing).toBe(true);
    press(form);
    expect(spy).not.toHaveBeenCalled();
    expect(title.value).toBe('New');
  });

  it('a cleared linked record whose type cannot be empty stops the submit', () => {
    const { spy, form } = mount([{ ...owner, nullable: false }], { id: '1', ownerId: 'u1' });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Clear' })); });
    press(form);
    expect(spy).not.toHaveBeenCalled();
  });

  it('control: a cleared optional number is submitted as null', () => {
    const { spy, form } = mount([{ name: 'qty', label: 'Qty', type: 'number', nullable: true }], { id: '1', qty: 5 });
    empty(form);
    press(form);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ data: { id: '1', qty: null } }));
  });

  it('control: cleared text is submitted as empty text', () => {
    const { spy, form } = mount([{ name: 'title', label: 'Title', type: 'string', nullable: false }], { id: '1', title: 'Old' });
    act(() => { fireEvent.change(form.querySelector('input[name=title]') as HTMLInputElement, { target: { value: '' } }); });
    press(form);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ data: { id: '1', title: '' } }));
  });

  it('control: an untouched default on a new record is submitted', () => {
    const { spy, form } = mount([{ name: 'qty', label: 'Qty', type: 'number', defaultValue: 3, nullable: false }], {});
    press(form);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ data: { qty: 3 } }));
  });

  it('control: a list that is not required is submitted empty', () => {
    const { spy, form } = mount([members(false)], { id: '1', memberIds: ['u1'] });
    act(() => { fireEvent.click(screen.getByRole('button', { name: 'Clear selection: One' })); });
    press(form);
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ data: { id: '1', memberIds: [] } }));
  });
});
