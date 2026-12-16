import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, fireEvent } from '@testing-library/react';
import { EventBusProvider, Stack, useEventBus } from '../../index';

function Listener({ sink }: { sink: string[] }) {
  const bus = useEventBus();
  React.useEffect(() => {
    const offs = ['UI:NEXT', 'UI:PREV'].map((k) => bus.on(k, () => sink.push(k)));
    return () => offs.forEach((off) => off());
  }, [bus, sink]);
  return null;
}

function mount(keyMap?: Record<string, string>) {
  const sink: string[] = [];
  render(
    <EventBusProvider debug={false}>
      <Listener sink={sink} />
      <Stack keyMap={keyMap}>
        <input data-testid="field" />
      </Stack>
    </EventBusProvider>,
  );
  return sink;
}

describe('Stack keyMap', () => {
  it('a mapped key anywhere in the window emits its event', () => {
    const sink = mount({ ArrowRight: 'NEXT', ArrowLeft: 'PREV' });
    fireEvent.keyDown(window, { code: 'ArrowRight' });
    fireEvent.keyDown(window, { code: 'ArrowLeft' });
    expect(sink).toEqual(['UI:NEXT', 'UI:PREV']);
  });

  it('control: an unmapped key emits nothing', () => {
    const sink = mount({ ArrowRight: 'NEXT' });
    fireEvent.keyDown(window, { code: 'KeyZ' });
    expect(sink).toEqual([]);
  });

  it('control: a stack with no keyMap routes no keys', () => {
    const sink = mount(undefined);
    fireEvent.keyDown(window, { code: 'ArrowRight' });
    expect(sink).toEqual([]);
  });

  it('control: a keystroke inside an input never routes', () => {
    const sink = mount({ ArrowRight: 'NEXT' });
    const input = document.querySelector('[data-testid="field"]') as HTMLElement;
    fireEvent.keyDown(input, { code: 'ArrowRight' });
    expect(sink).toEqual([]);
  });
});
