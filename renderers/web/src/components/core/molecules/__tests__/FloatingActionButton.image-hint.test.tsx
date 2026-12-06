// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FloatingActionButton } from '../FloatingActionButton';
import { EventBusProvider, useEventBus } from '../../../../core';

function Spy({ on, seen }: { on: string; seen: (p: Record<string, string>) => void }) {
  const bus = useEventBus();
  React.useEffect(() => bus.on(`UI:${on}`, (e) => seen(e.payload as Record<string, string>)), [bus, on, seen]);
  return null;
}

describe('FloatingActionButton image and hint', () => {
  it('shows the image instead of the icon and still opens on click', () => {
    const opened = vi.fn();
    const { container } = render(<EventBusProvider debug={false}><Spy on="OPEN" seen={opened} /><FloatingActionButton image="/img/mark.svg" label="Open Rasan" action="OPEN" /></EventBusProvider>);
    expect(container.querySelector('button img')?.getAttribute('src')).toBe('/img/mark.svg');
    fireEvent.click(screen.getByRole('button', { name: 'Open Rasan' }));
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it('control: without an image the icon button has no picture', () => {
    const { container } = render(<EventBusProvider debug={false}><FloatingActionButton icon="sparkles" label="Open" action="OPEN" /></EventBusProvider>);
    expect(container.querySelector('button img')).toBeNull();
  });

  it('shows the hint beside the button and dismissing it emits the hint action with the hint', () => {
    const hushed = vi.fn();
    render(<EventBusProvider debug={false}><Spy on="HUSH" seen={hushed} /><FloatingActionButton icon="sparkles" label="Open" action="OPEN" hint="Answer the agent." hintAction="HUSH" /></EventBusProvider>);
    expect(screen.getByText('Answer the agent.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(hushed).toHaveBeenCalledWith({ hint: 'Answer the agent.' });
  });

  it('control: an empty hint shows no bubble', () => {
    render(<EventBusProvider debug={false}><FloatingActionButton icon="sparkles" label="Open" action="OPEN" hint="" hintAction="HUSH" /></EventBusProvider>);
    expect(screen.queryByRole('button', { name: 'Dismiss' })).toBeNull();
  });
});
