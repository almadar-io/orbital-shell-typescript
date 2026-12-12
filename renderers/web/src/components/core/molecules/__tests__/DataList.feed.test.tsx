/**
 * The `feed` variant lays every row out left-aligned under its author, as a
 * team chat reads: one author header for consecutive rows from the same sender
 * inside the grouping window, a replies line that emits its own event, and the
 * row actions as icon buttons.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DataList } from '../DataList';
import { EventBusProvider, NavStackProvider, useEventBus } from '../../../../core';

const withBus = (ui: React.ReactElement) =>
  render(ui, { wrapper: ({ children }) => <EventBusProvider>{children}</EventBusProvider> });

const fields = [{ name: 'content', variant: 'body' as const }, { name: 'sentAt', format: 'datetime' as const }];

const row = (id: string, sender: string, name: string, sentAt: string, extra: Record<string, string | number | string[]> = {}) =>
  ({ id, content: `text ${id}`, sender, senderName: name, sentAt, ...extra });

describe('DataList feed variant', () => {
  it('shows one author header for consecutive rows from one sender inside the window', () => {
    const rows = [
      row('a', 'u1', 'Ana Novak', '2026-11-24T09:00:00Z'),
      row('b', 'u1', 'Ana Novak', '2026-11-24T09:03:00Z'),
    ];
    const { container } = withBus(<DataList itemClickEvent="ROW_OPENED" entity={rows} variant="feed" fields={fields} senderField="sender" senderLabelField="senderName" />);
    expect(screen.getAllByText('Ana Novak')).toHaveLength(1);
    expect(container.querySelectorAll('[data-feed-continuation]')).toHaveLength(1);
  });

  it('starts a new header when the gap passes the window (control)', () => {
    const rows = [
      row('a', 'u1', 'Ana Novak', '2026-11-24T09:00:00Z'),
      row('b', 'u1', 'Ana Novak', '2026-11-24T09:30:00Z'),
    ];
    const { container } = withBus(<DataList itemClickEvent="ROW_OPENED" entity={rows} variant="feed" fields={fields} senderField="sender" senderLabelField="senderName" />);
    expect(container.querySelectorAll('[data-feed-continuation]')).toHaveLength(0);
  });

  it('starts a new header when the sender changes (control)', () => {
    const rows = [
      row('a', 'u1', 'Ana Novak', '2026-11-24T09:00:00Z'),
      row('b', 'u2', 'Bor Kranjc', '2026-11-24T09:01:00Z'),
    ];
    const { container } = withBus(<DataList itemClickEvent="ROW_OPENED" entity={rows} variant="feed" fields={fields} senderField="sender" senderLabelField="senderName" />);
    expect(container.querySelectorAll('[data-feed-continuation]')).toHaveLength(0);
  });

  it('never right-aligns the viewer’s own rows', () => {
    const rows = [row('a', 'u1', 'Ana Novak', '2026-11-24T09:00:00Z')];
    const { container } = withBus(<DataList itemClickEvent="ROW_OPENED" entity={rows} variant="feed" fields={fields} senderField="sender" currentUser="u1" />);
    const el = container.querySelector('[data-entity-row]');
    expect(el?.className).not.toContain('justify-end');
  });

  it('shows the replies line only above zero and emits replyEvent with the row', () => {
    const seen = vi.fn();
    const Probe = () => {
      const bus = useEventBus();
      React.useEffect(() => bus.on('UI:OPEN_THREAD', (e) => seen(e.payload)), [bus]);
      return null;
    };
    const rows = [
      row('a', 'u1', 'Ana Novak', '2026-11-24T09:00:00Z', { replyCount: 2, repliers: ['Bor Kranjc', 'Cene Zupan'] }),
      row('b', 'u2', 'Bor Kranjc', '2026-11-24T09:10:00Z', { replyCount: 0 }),
    ];
    withBus(
      <>
        <Probe />
        <DataList itemClickEvent="ROW_OPENED" entity={rows} variant="feed" fields={fields} senderField="sender" senderLabelField="senderName" replyCountField="replyCount" repliersField="repliers" replyEvent="OPEN_THREAD" />
      </>,
    );
    const lines = screen.getAllByTestId('feed-replies');
    expect(lines).toHaveLength(1);
    fireEvent.click(lines[0]);
    expect(seen).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });

  it('renders row actions as labelled icon buttons', () => {
    const rows = [row('a', 'u1', 'Ana Novak', '2026-11-24T09:00:00Z')];
    withBus(<DataList itemClickEvent="ROW_OPENED" entity={rows} variant="feed" fields={fields} senderField="sender" itemActions={[{ label: 'Reply in thread', event: 'REPLY', icon: 'message-square' }]} />);
    expect(screen.getAllByRole('button', { name: 'Reply in thread' }).length).toBeGreaterThan(0);
  });
  it('fits the avatar to its gutter and sets the body at the name size, as a team chat row reads', () => {
    const rows = [row('a', 'u1', 'Ana Novak', '2026-11-24T09:00:00Z')];
    const { container } = withBus(<DataList itemClickEvent="ROW_OPENED" entity={rows} variant="feed" fields={fields} senderField="sender" senderLabelField="senderName" />);
    const gutter = container.querySelector('[data-entity-row] > div');
    expect(gutter?.className).toContain('w-9');
    expect(gutter?.querySelector('.w-9.h-9')).not.toBeNull();
    expect(screen.getByText('text a').className).toContain('text-sm');
  });

  it('draws a caption field as a chip under the text and skips it when blank (control)', () => {
    const withCaption = [...fields, { name: 'reactions', variant: 'caption' as const }];
    const rows = [
      row('a', 'u1', 'Ana Novak', '2026-11-24T09:00:00Z', { reactions: '👍 2' }),
      row('b', 'u2', 'Luka Kovač', '2026-11-24T10:00:00Z', { reactions: '' }),
    ];
    withBus(<DataList itemClickEvent="ROW_OPENED" entity={rows} variant="feed" fields={withCaption} senderField="sender" senderLabelField="senderName" />);
    expect(screen.getByText('👍 2').className).toContain('rounded-full');
    expect(screen.getAllByText(/👍/)).toHaveLength(1);
  });
});

describe('DataList feed field hrefField', () => {
  const linkFields = [{ name: 'content', variant: 'body' as const }, { name: 'linkLabel', variant: 'badge' as const, hrefField: 'linkHref' }];
  const renderFeed = (rows: ReadonlyArray<Record<string, string>>, urls: string[], fieldDefs: typeof linkFields) =>
    render(
      <EventBusProvider>
        <NavStackProvider trail={[]} back={() => undefined} navLabel={() => undefined} navItems={() => undefined} navigate={(url) => { urls.push(url); }}>
          <DataList itemClickEvent="ROW_OPENED" entity={rows} variant="feed" fields={fieldDefs} senderField="sender" senderLabelField="senderName" />
        </NavStackProvider>
      </EventBusProvider>,
    );
  const linked = { id: 'a', content: 'see task', sender: 'u1', senderName: 'Ana', linkLabel: 'Fix login', linkHref: '/tasks/t1' };

  it('navigates to the href when the linked badge is clicked', () => {
    const urls: string[] = [];
    renderFeed([linked], urls, linkFields);
    fireEvent.click(screen.getByTestId('feed-field-link'));
    expect(urls).toEqual(['/tasks/t1']);
  });

  it('control: a badge without hrefField stays static', () => {
    const urls: string[] = [];
    renderFeed([linked], urls, [linkFields[0], { name: 'linkLabel', variant: 'badge' as const }] as typeof linkFields);
    expect(screen.getByText('Fix login')).toBeTruthy();
    expect(screen.queryByTestId('feed-field-link')).toBeNull();
    expect(urls).toEqual([]);
  });

  it('edge: hrefField set but the row value empty stays static', () => {
    const urls: string[] = [];
    renderFeed([{ ...linked, linkHref: '' }], urls, linkFields);
    expect(screen.getByText('Fix login')).toBeTruthy();
    expect(screen.queryByTestId('feed-field-link')).toBeNull();
  });
});
