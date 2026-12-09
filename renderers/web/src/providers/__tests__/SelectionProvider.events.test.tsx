// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect } from 'vitest';
import type { EventPayload } from '@almadar/core';
import { render, act } from '@testing-library/react';
import { EventBusProvider, useEventBus } from '../../core';
import { SelectionProvider, useSelection } from '../SelectionProvider';

function Probe({ onReady }: { onReady: (bus: ReturnType<typeof useEventBus>, selected: () => unknown) => void }) {
  const bus = useEventBus();
  const { selected } = useSelection();
  onReady(bus, () => selected);
  return null;
}

function mount(props: { selectEvents?: readonly string[]; deselectEvents?: readonly string[] }) {
  let bus: ReturnType<typeof useEventBus> | undefined;
  let read: () => unknown = () => null;
  render(
    <EventBusProvider debug={false}>
      <SelectionProvider {...props}>
        <Probe onReady={(b, r) => { bus = b; read = r; }} />
      </SelectionProvider>
    </EventBusProvider>,
  );
  return { emit: (type: string, payload: EventPayload) => act(() => { bus?.emit(type, payload); }), selected: () => read() };
}

describe('SelectionProvider events', () => {
  it('selects on a declared select event and clears on a declared deselect event', () => {
    const m = mount({ selectEvents: ['PICK'], deselectEvents: ['DROP'] });
    m.emit('UI:PICK', { row: { id: 'a' } });
    expect(m.selected()).toEqual({ id: 'a' });
    m.emit('UI:DROP', {});
    expect(m.selected()).toBeNull();
  });

  it('control: a provider that names no event selects nothing on VIEW', () => {
    const m = mount({});
    m.emit('UI:VIEW', { row: { id: 'a' } });
    expect(m.selected()).toBeNull();
  });
});
