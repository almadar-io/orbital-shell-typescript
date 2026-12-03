/**
 * EmojiPicker inline mode: the grid shows in place with no trigger or popover.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { EmojiPicker } from '../EmojiPicker';
import { EventBusProvider, useEventBus } from '../../../../core';

const Listener: React.FC<{ onPick: (e: unknown) => void }> = ({ onPick }) => {
  const eventBus = useEventBus();
  React.useEffect(() => eventBus.on('UI:EMOJI_PICKED', onPick), [eventBus, onPick]);
  return null;
};

describe('EmojiPicker inline', () => {
  it('shows the grid with no trigger and emits the picked emoji', async () => {
    const onPick = vi.fn();
    render(
      <EventBusProvider debug={false}>
        <Listener onPick={onPick} />
        <EmojiPicker inline pickEvent="EMOJI_PICKED" />
      </EventBusProvider>
    );

    expect(screen.queryByTestId('emoji-picker-trigger')).not.toBeInTheDocument();
    expect((await screen.findAllByRole('option')).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByPlaceholderText('Search emoji…'), { target: { value: 'perfect' } });
    fireEvent.click(screen.getByRole('option', { name: '100' }));

    expect(onPick).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'UI:EMOJI_PICKED', payload: { emoji: '💯' } })
    );
  });

  it('without inline shows only the trigger until clicked', () => {
    render(
      <EventBusProvider debug={false}>
        <EmojiPicker />
      </EventBusProvider>
    );

    expect(screen.getByTestId('emoji-picker-trigger')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Search emoji…')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('emoji-picker-trigger'));
    expect(screen.getByPlaceholderText('Search emoji…')).toBeInTheDocument();
  });
});
