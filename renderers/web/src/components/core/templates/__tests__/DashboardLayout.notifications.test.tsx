/**
 * The bell opens a dropdown of the notifications; a row emits the item event with
 * `{ id, link }`, "See all" emits the bell click event.
 */
import React, { useEffect } from 'react';
import { describe, it, expect } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardLayout, type NotificationItem } from '../DashboardLayout';
import { EventBusProvider, NavStackProvider, useEventBus } from '../../../../core';

interface Seen { type: string; payload: Record<string, string> | undefined }

function Probe({ seen }: { seen: Seen[] }): null {
  const bus = useEventBus();
  useEffect(() => {
    const offItem = bus.on('UI:OPEN_NOTE', (e) => seen.push({ type: 'item', payload: e.payload as Record<string, string> | undefined }));
    const offBell = bus.on('UI:BELL', (e) => seen.push({ type: 'bell', payload: e.payload as Record<string, string> | undefined }));
    return () => { offItem(); offBell(); };
  }, [bus, seen]);
  return null;
}

function renderLayout(notifications: NotificationItem[], seen: Seen[]) {
  return render(
    <EventBusProvider isolated>
      <MemoryRouter>
        <NavStackProvider trail={[]} back={() => undefined} navLabel={() => undefined} navItems={() => undefined} navigate={() => undefined}>
          <Probe seen={seen} />
          <DashboardLayout
            appName="Studio"
            notifications={notifications}
            notificationItemEvent="OPEN_NOTE"
            notificationClickEvent="BELL"
          >
            <span>content</span>
          </DashboardLayout>
        </NavStackProvider>
      </MemoryRouter>
    </EventBusProvider>,
  );
}

const items: NotificationItem[] = [
  { id: 'n1', message: 'Order shipped', link: '/orders/1', read: false },
  { id: 'n2', message: 'Welcome aboard', read: true },
];

describe('DashboardLayout notifications dropdown', () => {
  it('opens the list on bell click and a row emits the item event then closes', () => {
    const seen: Seen[] = [];
    renderLayout(items, seen);
    expect(screen.queryByText('Order shipped')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(screen.getByRole('button', { name: 'Notifications' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Order shipped')).toBeTruthy();
    expect(screen.getByText('Welcome aboard')).toBeTruthy();
    fireEvent.click(screen.getByText('Order shipped'));
    expect(seen).toEqual([{ type: 'item', payload: { id: 'n1', link: '/orders/1' } }]);
    expect(screen.getByRole('button', { name: 'Notifications' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('control: See all emits the bell click event with an empty payload', () => {
    const seen: Seen[] = [];
    renderLayout(items, seen);
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    fireEvent.click(screen.getByText('See all'));
    expect(seen).toEqual([{ type: 'bell', payload: {} }]);
  });

  it('edge: an empty list shows the empty text and still offers See all', () => {
    renderLayout([], []);
    fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
    expect(screen.getByText("You're all caught up")).toBeTruthy();
    expect(screen.getByText('See all')).toBeTruthy();
  });
});
