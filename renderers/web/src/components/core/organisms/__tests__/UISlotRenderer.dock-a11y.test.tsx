import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { UISlotComponent } from '../UISlotRenderer';
import { UISlotProvider, useUISlots } from '../../../../providers/UISlotContext';

const stubWidth = (narrow: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({
  matches: narrow && q.includes('max-width'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined,
  onchange: null, addListener: () => undefined, removeListener: () => undefined, dispatchEvent: () => false,
}));

function Harness() {
  const { render: renderSlot } = useUISlots();
  return (
    <>
      <button data-testid="open" onClick={() => renderSlot({ target: 'dock', pattern: 'test-pattern', props: { children: <p>Assistant</p> } })}>
        Open
      </button>
      <UISlotComponent slot="dock" portal />
    </>
  );
}

describe('UISlotRenderer dock slot is named on every width', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('on a narrow screen the dock opens as a named dialog', () => {
    stubWidth(true);
    render(<UISlotProvider><Harness /></UISlotProvider>);
    fireEvent.click(screen.getByTestId('open'));
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-label') ?? '').not.toBe('');
  });

  it('control: on a wide screen it is a named complementary panel', () => {
    stubWidth(false);
    render(<UISlotProvider><Harness /></UISlotProvider>);
    fireEvent.click(screen.getByTestId('open'));
    expect(screen.getByRole('complementary').getAttribute('aria-label') ?? '').not.toBe('');
  });

  it('on a wide screen Escape closes the docked panel', () => {
    stubWidth(false);
    render(<UISlotProvider><Harness /></UISlotProvider>);
    fireEvent.click(screen.getByTestId('open'));
    expect(screen.queryByRole('complementary')).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('complementary')).toBeNull();
  });

  it('control: another key leaves the docked panel open', () => {
    stubWidth(false);
    render(<UISlotProvider><Harness /></UISlotProvider>);
    fireEvent.click(screen.getByTestId('open'));
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(screen.queryByRole('complementary')).not.toBeNull();
  });
});
