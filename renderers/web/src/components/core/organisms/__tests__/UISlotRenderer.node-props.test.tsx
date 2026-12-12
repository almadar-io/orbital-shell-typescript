// @vitest-environment jsdom
/**
 * G-ORBITAL-SHELL-TYPESCRIPT-191: every prop the pattern registry types `node` is a render node, whatever its
 * name. A typeless `{ children: [...] }` body on alert's `actions` (registry: node) reached Alert as a plain object and
 * painted nothing, while the same body on a name a hand list carried (`logo`) rendered.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SlotContentRenderer } from '../UISlotRenderer';
import { UISlotProvider } from '../../../../providers/UISlotContext';
import type { SlotContent } from '../../../../hooks/useUISlots';

const body = (text: string) => ({ children: [{ type: 'typography', content: text }] });
const paint = (pattern: string, props: SlotContent['props']): SlotContent => ({ id: 'n', pattern, props, priority: 0 });

describe('SlotContentRenderer: node-typed props are render nodes', () => {
  it('renders a typeless body given to alert actions, a node prop outside the old hand list', async () => {
    render(
      <UISlotProvider>
        <SlotContentRenderer content={paint('alert', { message: 'Queued', actions: body('Cancel request') })} onDismiss={() => {}} />
      </UISlotProvider>,
    );
    expect(await screen.findByText('Cancel request')).toBeTruthy();
  });

  it('renders a typeless body given to header actions', async () => {
    render(
      <UISlotProvider>
        <SlotContentRenderer content={paint('header', { title: 'Home', actions: body('Sign out') })} onDismiss={() => {}} />
      </UISlotProvider>,
    );
    expect(await screen.findByText('Sign out')).toBeTruthy();
  });

  it('control: a typeless body given to header logo renders as before', async () => {
    render(
      <UISlotProvider>
        <SlotContentRenderer content={paint('header', { title: 'Home', logo: body('Almadar') })} onDismiss={() => {}} />
      </UISlotProvider>,
    );
    expect(await screen.findByText('Almadar')).toBeTruthy();
  });
});
