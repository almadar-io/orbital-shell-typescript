/**
 * A top-bar action may carry an `id`, sent with its event as `{ id }`, so one event serves several buttons: the app
 * layout's language buttons each send their locale code (G-CROSS-941).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardLayout } from '../DashboardLayout';
import { EventBusProvider, useEventBus } from '../../../../core';

function Listen({ type, fn }: { type: string; fn: (e: { payload?: Record<string, unknown> }) => void }): null {
  const bus = useEventBus();
  React.useEffect(() => bus.on(type, fn), [bus, type, fn]);
  return null;
}

function setup(actions: React.ComponentProps<typeof DashboardLayout>['topBarActions']) {
  const picked = vi.fn();
  render(
    <EventBusProvider debug={false}>
      <Listen type="UI:LANGUAGE_PICKED" fn={picked} />
      <MemoryRouter>
        <DashboardLayout appName="Notes" navItems={[{ label: 'Notes', href: '/', icon: 'file-text' }]} topBarActions={actions}>
          <span>content</span>
        </DashboardLayout>
      </MemoryRouter>
    </EventBusProvider>,
  );
  return picked;
}

describe('DashboardLayout top-bar action id', () => {
  it('sends the action id with its event', () => {
    const picked = setup([{ icon: 'globe', label: 'Slovenščina', event: 'LANGUAGE_PICKED', id: 'sl' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Slovenščina' }));
    expect(picked).toHaveBeenCalledWith(expect.objectContaining({ payload: { id: 'sl' } }));
  });

  it('control: an action with no id sends an empty payload', () => {
    const picked = setup([{ icon: 'globe', label: 'Language', event: 'LANGUAGE_PICKED' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Language' }));
    expect(picked).toHaveBeenCalledWith(expect.objectContaining({ payload: {} }));
  });
});
