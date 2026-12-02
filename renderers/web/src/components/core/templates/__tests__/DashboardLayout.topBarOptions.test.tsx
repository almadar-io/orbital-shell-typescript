/**
 * A top-bar action with `options` opens a dropdown; picking an option sends the action's event with that option's id.
 * The app layout's language picker is one globe dropdown of every language, the current one ticked.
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

const languages = [
  { icon: 'globe', label: 'Language', event: 'LANGUAGE_PICKED', options: [{ id: 'en', label: 'English', selected: true }, { id: 'sl', label: 'Slovenščina', selected: false }] },
];

describe('DashboardLayout top-bar action options', () => {
  it('opens a dropdown listing every option', () => {
    setup(languages);
    fireEvent.click(screen.getByRole('button', { name: 'Language' }));
    expect(screen.getByRole('menuitem', { name: /English/ })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: /Slovenščina/ })).toBeTruthy();
  });

  it('sends the picked option id with the action event', () => {
    const picked = setup(languages);
    fireEvent.click(screen.getByRole('button', { name: 'Language' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Slovenščina/ }));
    expect(picked).toHaveBeenCalledWith(expect.objectContaining({ payload: { id: 'sl' } }));
  });

  it('does not send the event when the dropdown only opens', () => {
    const picked = setup(languages);
    fireEvent.click(screen.getByRole('button', { name: 'Language' }));
    expect(picked).not.toHaveBeenCalled();
  });

  it('control: an action with no options stays a plain button that sends its id', () => {
    const picked = setup([{ icon: 'globe', label: 'Slovenščina', event: 'LANGUAGE_PICKED', id: 'sl' }]);
    fireEvent.click(screen.getByRole('button', { name: 'Slovenščina' }));
    expect(screen.queryByRole('menuitem')).toBeNull();
    expect(picked).toHaveBeenCalledWith(expect.objectContaining({ payload: { id: 'sl' } }));
  });
});
