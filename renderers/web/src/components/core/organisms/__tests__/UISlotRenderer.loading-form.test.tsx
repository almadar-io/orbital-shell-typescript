// @vitest-environment jsdom
/**
 * A loading component draws every prop it was given and a loading form for the absent ones,
 * painted the way a host paints it: from the pattern's props.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { LOADING_STATE_MARKER, PATTERN_PROP_TYPE_ERROR_TESTID } from '@almadar/core';
import { SlotContentRenderer } from '../UISlotRenderer';
import { UISlotProvider } from '../../../../providers/UISlotContext';
import type { SlotContent } from '../../../../hooks/useUISlots';

const paint = (pattern: string, props: SlotContent['props']) =>
  render(
    <UISlotProvider>
      <SlotContentRenderer content={{ id: 'n', pattern, props, priority: 0 }} onDismiss={() => {}} />
    </UISlotProvider>,
  ).container;
const loading = (c: HTMLElement) => c.querySelectorAll(`[${LOADING_STATE_MARKER}]`);
const draws = async (c: HTMLElement) => {
  await waitFor(() => expect(loading(c).length).toBeGreaterThan(0));
  expect(screen.queryByTestId(PATTERN_PROP_TYPE_ERROR_TESTID)).toBeNull();
};

const columns = [{ key: 'name', header: 'Client name' }];
const fields = [{ name: 'name', label: 'Client name' }];
const known = { type: 'typography', content: 'Known' };

describe('awaited data draws a loading form', () => {
  it.each<[string, SlotContent['props'], string[]]>([
    ['typography', { variant: 'h3' }, []],
    ['badge', {}, []],
    ['avatar', {}, []],
    ['progress-bar', { label: 'Budget used' }, ['Budget used']],
    ['card', { title: 'Clients' }, ['Clients']],
    ['tabs', {}, []],
    ['stat-display', { label: 'Clients in total' }, ['Clients in total']],
    ['chart', { chartType: 'bar', title: 'Margin by client' }, ['Margin by client']],
    ['table-view', { columns, itemClickEvent: 'OPENED' }, ['Client name']],
    ['page-header', {}, []],
    ['form', { fields, mode: 'edit' }, ['Client name']],
    ['form-section', { title: 'Contact' }, []],
    ['detail-panel', { title: 'Client', fields }, ['Client', 'Client name']],
    ['data-grid', { itemClickEvent: 'OPENED' }, []],
    ['data-list', { itemClickEvent: 'OPENED' }, []],
    ['section', { title: 'Recent', children: [known] }, ['Recent', 'Known']],
    ['stack', { children: [known] }, ['Known']],
    ['vstack', {}, []],
    ['hstack', {}, []],
    ['box', { children: [known] }, ['Known']],
    ['grid', { children: [known] }, ['Known']],
    ['simple-grid', { children: [known] }, ['Known']],
    ['image', { alt: 'Cover' }, []],
    ['media-gallery', { title: 'Photos' }, ['Photos']],
    ['timeline', { title: 'History' }, ['History']],
    ['gantt', {}, []],
    ['calendar-grid', {}, []],
    ['map-view', {}, []],
    ['graph-view', {}, []],
    ['graph-canvas', {}, []],
    ['agent-chat-feed', { emptyTitle: 'Nothing yet', rawLlmPreferenceKey: 'k', idPrefix: 'p' }, []],
    ['filter-group', { entity: 'Client' }, []],
    ['sidebar', {}, []],
    ['dashboard-grid', {}, []],
  ])('%s', async (pattern, props, real) => {
    const container = paint(pattern, Object.assign({}, props, { isLoading: true }));
    await draws(container);
    for (const text of real) expect(screen.getByText(text)).toBeTruthy();
  });
});

describe('control: data present draws the data', () => {
  it.each<[string, SlotContent['props'], string]>([
    ['typography', { content: 'Ready' }, 'Ready'],
    ['badge', { label: 'Ready' }, 'Ready'],
    ['progress-bar', { value: 40, label: 'Budget used' }, 'Budget used'],
    ['tabs', { items: [{ id: 'a', label: 'Alpha' }] }, 'Alpha'],
    ['stat-display', { label: 'Invoiced', value: 12 }, '12'],
    ['table-view', { columns, itemClickEvent: 'OPENED', entity: [{ id: '1', name: 'Noor' }] }, 'Noor'],
    ['page-header', { title: 'All clients' }, 'All clients'],
    ['chart', { chartType: 'bar', title: 'Margin by client', data: [{ label: 'a', value: 1 }] }, 'Margin by client'],
    ['detail-panel', { fields, entity: { id: '1', name: 'Noor' } }, 'Noor'],
  ])('%s', async (pattern, props, text) => {
    const container = paint(pattern, Object.assign({}, props, { isLoading: true }));
    expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    expect(loading(container)).toHaveLength(0);
  });

  it.each(['stack', 'box', 'grid', 'simple-grid', 'section'])('%s not loading adds no lines', async (pattern) => {
    const container = paint(pattern, { children: [known] });
    await screen.findByText('Known');
    expect(loading(container)).toHaveLength(0);
  });

  it('a missing list on a component that is not loading is still reported', async () => {
    paint('table-view', { columns, itemClickEvent: 'OPENED' });
    expect(await screen.findByTestId(PATTERN_PROP_TYPE_ERROR_TESTID)).toBeTruthy();
  });
});
