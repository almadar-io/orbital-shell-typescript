/**
 * G-ORBITAL-SHELL-TYPESCRIPT-108: the program orders and groups rows, the host paints them as given.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { DataList, type DataListField } from '../DataList';
import { EventBusProvider } from '../../../../core';

const fields: readonly DataListField[] = [{ name: 'title', variant: 'h3' }];
const kernelOrdered = [
  { id: 'r1', title: 'Charlie', kind: 'x' },
  { id: 'r2', title: 'Alpha', kind: 'y' },
  { id: 'r3', title: 'Bravo', kind: 'x' },
];
const paintedTitles = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-entity-row]')).map((row) => row.textContent?.trim());

describe('G-ORBITAL-SHELL-TYPESCRIPT-108: DataList paints rows as the kernel ordered them', () => {
  it('paints rows in the order the program handed them', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <DataList itemClickEvent="ROW_OPENED" entity={kernelOrdered} fields={fields} />
      </EventBusProvider>,
    );
    expect(paintedTitles(container)).toEqual(['Charlie', 'Alpha', 'Bravo']);
  });

  it('does not regroup rows by a groupBy prop', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <DataList itemClickEvent="ROW_OPENED" entity={kernelOrdered} fields={fields} {...({ groupBy: 'kind' } as object)} />
      </EventBusProvider>,
    );
    expect(paintedTitles(container)).toEqual(['Charlie', 'Alpha', 'Bravo']);
  });
});
