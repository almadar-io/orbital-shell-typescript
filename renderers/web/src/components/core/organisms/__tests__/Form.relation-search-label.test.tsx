import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, fireEvent, act, screen } from '@testing-library/react';
import { Form, type SchemaField } from '../Form';
import { EventBusProvider } from '../../../../core';

function openPicker(fields: SchemaField[]): HTMLInputElement {
  render(
    <EventBusProvider debug={false}>
      <Form fields={fields} submitEvent="SAVE" relationsData={{ clientId: [{ value: 'c1', label: 'Aria Hotels' }] }} />
    </EventBusProvider>,
  );
  act(() => { fireEvent.click(screen.getByRole('button', { name: /Select Client/ })); });
  return screen.getByRole('combobox') as HTMLInputElement;
}

describe('Form relation picker search names the field, not the entity', () => {
  it('a labelled relation field searches by its label', () => {
    const combo = openPicker([{ name: 'clientId', label: 'Client', type: 'relation', relation: { entity: 'ClientAccount' } }]);
    expect(combo.placeholder).toContain('Client');
    expect(combo.placeholder).not.toContain('ClientAccount');
  });
});
