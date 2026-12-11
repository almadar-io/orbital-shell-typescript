/**
 * A prompt-style form (KFlow's goal box): the page's heading asks the question, so the field's
 * label names it for assistive technology only, a form drawn with no surface has no divider
 * above its actions, and on a phone the actions span the width.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Form, type SchemaField } from '../Form';
import { EventBusProvider } from '../../../../core';

function renderForm(fields: SchemaField[], surface?: 'auto' | 'none'): HTMLFormElement {
  render(<EventBusProvider debug={false}><Form fields={fields} submitEvent="SAVE" submitLabel="Create" surface={surface} /></EventBusProvider>);
  return document.querySelector('form') as HTMLFormElement;
}

const goal: SchemaField = { name: 'goal', label: 'Your goal', type: 'string', inputType: 'textarea' };

describe('Form prompt style', () => {
  it('a field with hideLabel is still named by its label, which is not shown', () => {
    renderForm([{ ...goal, hideLabel: true }]);
    expect(screen.getByLabelText('Your goal').getAttribute('name')).toBe('goal');
    expect(screen.getByText('Your goal').closest('label')?.className).toContain('sr-only');
  });

  it('control: a field without hideLabel shows its label', () => {
    renderForm([goal]);
    expect(screen.getByText('Your goal').closest('label')?.className).not.toContain('sr-only');
  });

  it('a form with no surface draws no divider above its actions', () => {
    renderForm([goal], 'none');
    const actions = screen.getByRole('button', { name: 'Create' }).parentElement;
    expect(actions?.className).not.toContain('border-t');
  });

  it('control: a form on a surface keeps the divider', () => {
    renderForm([goal]);
    const actions = screen.getByRole('button', { name: 'Create' }).parentElement;
    expect(actions?.className).toContain('border-t');
  });

  it('on a phone the submit button spans the width', () => {
    renderForm([goal]);
    expect(screen.getByRole('button', { name: 'Create' }).className).toContain('max-sm:w-full');
  });
});
