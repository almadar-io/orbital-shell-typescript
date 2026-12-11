/**
 * An `iconOnly` row action draws no label text (the label is its accessible name
 * and tooltip) and, being small, stays on a custom row on every pointer instead
 * of hiding behind hover or "⋯". `image` replaces the icon with a picture.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { EntityRow } from '@almadar/core';
import { DataList, type DataListItemAction } from '../DataList';
import { EventBusProvider, useEventBus } from '../../../../core';

function Spy({ event, onFire }: { event: string; onFire: (p: object) => void }) {
  const bus = useEventBus();
  React.useEffect(() => bus.on(`UI:${event}`, (e) => onFire(e.payload ?? {})), [bus, event, onFire]);
  return null;
}

const rows = [{ id: 'c1', title: 'Chain Rule' }];
const renderRow = (item: EntityRow) => <span>{String(item.title)}</span>;
const hoverHidden = (el: HTMLElement) => el.closest('.opacity-0') !== null;
const coarseOnly = (el: HTMLElement) => el.closest('[class*="hidden [@media(pointer:coarse)]:block"]') !== null;
const fineOnly = (el: HTMLElement) => el.closest('[class*="[@media(pointer:coarse)]:hidden"]') !== null;

const connect: DataListItemAction = { label: 'Learn with others', event: 'CONNECT', iconOnly: true, image: '/img/mark.svg' };
const hide: DataListItemAction = { label: 'Hide', event: 'HIDE' };

function List({ actions, custom = true }: { actions: DataListItemAction[]; custom?: boolean }) {
  return (
    <EventBusProvider debug={false}>
      {custom
        ? <DataList itemClickEvent="ROW_OPENED" entity={rows} itemActions={actions} renderItem={renderRow} />
        : <DataList itemClickEvent="ROW_OPENED" entity={rows} itemActions={actions} fields={[{ name: 'title' }]} />}
    </EventBusProvider>
  );
}

describe('DataList icon-only row action', () => {
  it('names the button by its label and tooltip, with no label text drawn', () => {
    render(<List actions={[connect]} />);
    const btn = screen.getByRole('button', { name: 'Learn with others' });
    expect(btn.getAttribute('title')).toBe('Learn with others');
    expect(btn.textContent).toBe('');
  });

  it('stays on a custom row on every pointer', () => {
    render(<List actions={[connect]} />);
    const btn = screen.getByRole('button', { name: 'Learn with others' });
    expect(hoverHidden(btn)).toBe(false);
    expect(coarseOnly(btn)).toBe(false);
    expect(fineOnly(btn)).toBe(false);
    expect(screen.queryByRole('button', { name: /actions/i })).toBeNull();
  });

  it('draws the image in place of the icon', () => {
    render(<List actions={[connect]} />);
    const btn = screen.getByRole('button', { name: 'Learn with others' });
    const img = btn.querySelector('img');
    expect(img?.getAttribute('src')).toBe('/img/mark.svg');
    expect(img?.getAttribute('alt')).toBe('');
  });

  it('fires its event with the row and does not open the row', () => {
    const onAction = vi.fn();
    const onOpen = vi.fn();
    render(
      <EventBusProvider debug={false}>
        <Spy event="CONNECT" onFire={onAction} />
        <Spy event="ROW_OPENED" onFire={onOpen} />
        <DataList itemClickEvent="ROW_OPENED" entity={rows} itemActions={[connect]} renderItem={renderRow} />
      </EventBusProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Learn with others' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0]).toMatchObject({ id: 'c1' });
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('control: a labelled action beside it keeps the hover cluster and phone kebab', () => {
    render(<List actions={[connect, hide]} />);
    expect(hoverHidden(screen.getByRole('button', { name: 'Learn with others' }))).toBe(false);
    const hideBtn = screen.getByRole('button', { name: /Hide/ });
    expect(hoverHidden(hideBtn)).toBe(true);
    expect(screen.getByRole('button', { name: /actions/i })).toBeTruthy();
  });

  it('fields-based rows draw it without label text too', () => {
    render(<List actions={[connect]} custom={false} />);
    const btn = screen.getByRole('button', { name: 'Learn with others' });
    expect(btn.textContent).toBe('');
    expect(btn.querySelector('img')?.getAttribute('src')).toBe('/img/mark.svg');
  });

  it('control: an action without iconOnly still shows its label', () => {
    render(<List actions={[{ label: 'Hide', event: 'HIDE', icon: 'eye-off' }]} custom={false} />);
    expect(screen.getByRole('button', { name: /Hide/ }).textContent).toContain('Hide');
  });
});
