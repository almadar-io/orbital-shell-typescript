/**
 * The warm-up sits inline above an open lesson: the question and a thoughts box, no Continue/Skip gate.
 * Thoughts save when the box is left, and only when they changed.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ActivationBlock } from '../ActivationBlock';
import { EventBusProvider, useEventBus } from '../../../../core';

function Spy({ onEvent }: { onEvent: (payload: unknown) => void }) {
  const { on } = useEventBus();
  React.useEffect(() => on('UI:SAVE_ACTIVATION', (e: { payload?: unknown }) => onEvent(e.payload)), [on, onEvent]);
  return null;
}

function setup(saved?: string) {
  const onEvent = vi.fn();
  render(
    <EventBusProvider debug={false}>
      <Spy onEvent={onEvent} />
      <ActivationBlock question="How would you find the faulty station?" savedResponse={saved} />
    </EventBusProvider>,
  );
  return onEvent;
}

describe('ActivationBlock inline', () => {
  it('shows the question and a thoughts box with no Continue or Skip', () => {
    setup();
    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Continue/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Skip/ })).toBeNull();
  });

  it('saves the thoughts when the box is left after typing', () => {
    const onEvent = setup();
    const box = screen.getByRole('textbox');
    fireEvent.change(box, { target: { value: 'Trace it back station by station' } });
    fireEvent.blur(box);
    expect(onEvent).toHaveBeenCalledWith({ response: 'Trace it back station by station' });
  });

  it('control: leaving the box without a change saves nothing, and saved thoughts show in the box', () => {
    const onEvent = setup('Already thought');
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(box.value).toBe('Already thought');
    fireEvent.blur(box);
    expect(onEvent).not.toHaveBeenCalled();
  });
});
