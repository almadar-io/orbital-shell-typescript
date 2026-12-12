/**
 * A section's `fields` take names (std-modal's ModalSection) or field objects;
 * a sectioned field draws once, inside its section, not again in the flat list.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Form, type SchemaField } from '../Form';
import { EventBusProvider } from '../../../../core';

const FIELDS: SchemaField[] = [
  { name: 'name', label: 'Name', type: 'string' },
  { name: 'email', label: 'Email', type: 'string' },
];

function draw(sections: React.ComponentProps<typeof Form>['sections']): HTMLElement {
  render(<EventBusProvider debug={false}><Form fields={FIELDS} sections={sections} /></EventBusProvider>);
  return document.querySelector('form') as HTMLElement;
}

describe('Form sections', () => {
  it('names in a section draw inside that section and not in the flat list', () => {
    const form = draw([{ id: 'who', title: 'Who', fields: ['name'] }]);
    const box = form.querySelector('fieldset') as HTMLElement;
    expect(box.querySelectorAll('[name=name]')).toHaveLength(1);
    expect(form.querySelectorAll('[name=name]')).toHaveLength(1);
    expect(form.querySelectorAll('[name=email]')).toHaveLength(1);
    expect(box.querySelector('[name=email]')).toBeNull();
  });

  it('control: field objects in a section draw the same way', () => {
    const form = draw([{ id: 'who', title: 'Who', fields: [{ name: 'name', label: 'Name', type: 'string' }] }]);
    const box = form.querySelector('fieldset') as HTMLElement;
    expect(box.querySelectorAll('[name=name]')).toHaveLength(1);
    expect(form.querySelectorAll('[name=name]')).toHaveLength(1);
  });
});
