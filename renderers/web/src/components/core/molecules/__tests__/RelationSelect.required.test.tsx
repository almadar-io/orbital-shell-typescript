import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { RelationSelect } from '../RelationSelect';

const options = [{ value: 'p1', label: 'Project One' }];

type Extra = Partial<Omit<React.ComponentProps<typeof RelationSelect>, 'options' | 'name'>>;

const mount = (props: Extra, fieldName?: string) => {
  const passthrough = fieldName === undefined ? {} : { 'data-field-name': fieldName };
  const { container } = render(
    <form>
      <RelationSelect {...props} {...passthrough} options={options} name="project" />
    </form>,
  );
  const form = container.querySelector('form');
  if (!form) throw new Error('form missing');
  return form;
};

describe('RelationSelect required', () => {
  it('is invalid when required and empty, fires invalid, and focuses the trigger', () => {
    const form = mount({ required: true }, 'project');
    const onInvalid = vi.fn();
    form.addEventListener('invalid', onInvalid, true);
    expect(form.checkValidity()).toBe(false);
    expect(onInvalid).toHaveBeenCalled();
    const field = form.querySelector('[data-field-name="project"]');
    expect(field).toBeInstanceOf(HTMLInputElement);
    expect(document.activeElement).toBe(form.querySelector('button[aria-haspopup="listbox"]'));
  });

  it('is valid when required with a value', () => {
    expect(mount({ required: true, value: 'p1' }).checkValidity()).toBe(true);
  });

  it('is valid when not required and empty', () => {
    expect(mount({}).checkValidity()).toBe(true);
  });
});
