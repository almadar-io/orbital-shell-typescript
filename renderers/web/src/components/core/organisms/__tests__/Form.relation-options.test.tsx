/**
 * A relation field may offer only the options its program computes from the form's own values: Project Friday's
 * budget form offers the projects of the client picked above. The kernel computes the list (`relationOptions`)
 * from the options the form was handed (`@entity.relationsData`), each stamped with its row's `scope`.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, fireEvent, act, screen } from '@testing-library/react';
import { Form, type SchemaField } from '../Form';
import { EventBusProvider } from '../../../../core';
import type { SExpr } from '@almadar/core';

const FIELDS: SchemaField[] = [
  { name: 'clientId', label: 'Client', type: 'relation', relation: { entity: 'Client' } },
  { name: 'projectId', label: 'Project', type: 'relation', relation: { entity: 'Project' } },
];
const OPTIONS = {
  clientId: [{ value: 'c1', label: 'Aria Hotels' }, { value: 'c2', label: 'Mlinar Bakery' }],
  projectId: [
    { value: 'p1', label: 'Hotel relaunch', scope: 'c1' },
    { value: 'p2', label: 'Bread campaign', scope: 'c2' },
  ],
};
const BY_CLIENT: Record<string, SExpr> = {
  projectId: ['array/filter', ['default', '@entity.relationsData.projectId', []], ['fn', 'o', ['=', '@o.scope', '@entity.formValues.clientId']]],
};

function mount(relationOptions: Record<string, SExpr> | undefined, clientId: string): void {
  render(
    <EventBusProvider debug={false}>
      <Form fields={FIELDS} submitEvent="SAVE" initialData={{ clientId }} relationsData={OPTIONS} relationOptions={relationOptions} />
    </EventBusProvider>,
  );
}

function openProjectPicker(): void {
  act(() => { fireEvent.click(screen.getByRole('button', { name: /Select Project/ })); });
}

describe('Form relationOptions', () => {
  it('offers only the options the kernel computes from the form values', () => {
    mount(BY_CLIENT, 'c1');
    openProjectPicker();
    expect(screen.queryByText('Hotel relaunch')).not.toBeNull();
    expect(screen.queryByText('Bread campaign')).toBeNull();
  });

  it('control: with no relationOptions the field offers every option it was handed', () => {
    mount(undefined, 'c1');
    openProjectPicker();
    expect(screen.queryByText('Hotel relaunch')).not.toBeNull();
    expect(screen.queryByText('Bread campaign')).not.toBeNull();
  });

  it('edge: no client picked offers no project, since no option matches an empty client', () => {
    mount(BY_CLIENT, '');
    openProjectPicker();
    expect(screen.queryByText('Hotel relaunch')).toBeNull();
    expect(screen.queryByText('Bread campaign')).toBeNull();
  });
});
