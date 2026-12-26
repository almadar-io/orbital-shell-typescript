import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import React from 'react';
import { UISlotComponent } from '../UISlotRenderer';
import { UISlotProvider, useUISlots } from '../../../../providers/UISlotContext';
import { axeViolations, describeViolations } from '../../../../../test/ui/axe';
import { useEventBus } from '../../../../core';

/** `closes` stands for the program's CLOSE transition; without it a guard says no. */
function Harness({ slot, closes }: { slot: 'modal' | 'drawer'; closes: boolean }) {
  const { render: renderSlot, clear } = useUISlots();
  const bus = useEventBus();
  React.useEffect(() => (closes ? bus.on('UI:CLOSE', () => clear(slot)) : undefined), [bus, clear, slot, closes]);
  return (
    <>
      <button
        data-testid="open"
        onClick={() =>
          renderSlot({
            target: slot,
            pattern: 'test-pattern',
            props: { title: 'Create item', children: <input aria-label="Name" /> },
          })
        }
      >
        Open
      </button>
      <button data-testid="clear" onClick={() => clear(slot)}>
        Clear
      </button>
      <UISlotComponent slot={slot} portal />
    </>
  );
}

const mount = (slot: 'modal' | 'drawer' = 'modal', closes = true) =>
  render(
    <UISlotProvider>
      <Harness slot={slot} closes={closes} />
    </UISlotProvider>,
  );

describe('UISlotRenderer modal slot is a real dialog', () => {
  it('exposes a named, modal dialog and moves focus in', () => {
    mount();
    const opener = screen.getByTestId('open');
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Create item' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('Escape closes it and returns focus to the opener', async () => {
    mount();
    const opener = screen.getByTestId('open');
    opener.focus();
    fireEvent.click(opener);
    const dialog = screen.getByRole('dialog', { name: 'Create item' });
    fireEvent.keyDown(document, { key: 'Escape' });
    await act(async () => {});
    fireEvent.animationEnd(dialog);
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it.each(['modal', 'drawer'] as const)('B3: Escape leaves the %s when the program does not close it', async (slot) => {
    mount(slot, false);
    fireEvent.click(screen.getByTestId('open'));
    const dialog = screen.getByRole('dialog');
    fireEvent.keyDown(document, { key: 'Escape' });
    await act(async () => {});
    fireEvent.animationEnd(dialog);
    await act(async () => {});
    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it('control: nothing is a dialog before the slot is filled', () => {
    mount();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('has no axe violations', async () => {
    mount();
    fireEvent.click(screen.getByTestId('open'));
    const v = await axeViolations(document.body);
    expect(describeViolations(v)).toEqual([]);
  });
});
