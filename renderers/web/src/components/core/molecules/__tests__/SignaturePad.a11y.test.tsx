import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SignaturePad } from '../SignaturePad';
import { EventBusProvider } from '../../../../core';
import { axeViolations, describeViolations } from '../../../../../test/ui/axe';

afterEach(() => vi.restoreAllMocks());

function mount(props: React.ComponentProps<typeof SignaturePad>) {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  return render(<EventBusProvider debug={false}><SignaturePad {...props} /></EventBusProvider>);
}

describe('SignaturePad a11y', () => {
  it('names the drawing canvas from its label', async () => {
    const { container } = mount({ label: 'Customer signature' });
    expect(screen.getByRole('img', { name: 'Customer signature' })).toBeTruthy();
    expect(describeViolations(await axeViolations(container))).toEqual([]);
  });

  it('control: aria-label overrides the label and readOnly still names the canvas', () => {
    mount({ label: 'Sign', 'aria-label': 'Initial here', readOnly: true });
    expect(screen.getByRole('img', { name: 'Initial here' })).toBeTruthy();
  });

  it('a typed name is a signature without the pointer: the field is a tab stop that draws the text and enables Confirm', () => {
    const ctx = { clearRect: vi.fn(), fillText: vi.fn() } as unknown as CanvasRenderingContext2D;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
    const onChange = vi.fn();
    render(
      <EventBusProvider debug={false}>
        <SignaturePad label="Customer signature" signEvent="SIGN" onChange={onChange} />
      </EventBusProvider>,
    );
    const field = screen.getByRole('textbox', { name: 'Customer signature' }) as HTMLInputElement;
    expect(field.tabIndex).toBeGreaterThanOrEqual(0);
    const confirm = screen.getByRole('button', { name: /confirm/i }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(field, { target: { value: 'Ada Lovelace' } });
    expect(ctx.fillText).toHaveBeenCalled();
    expect(onChange).toHaveBeenLastCalledWith('data:image/png;base64,AAAA');
    expect(confirm.disabled).toBe(false);
    fireEvent.change(field, { target: { value: '' } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(confirm.disabled).toBe(true);
  });
});
