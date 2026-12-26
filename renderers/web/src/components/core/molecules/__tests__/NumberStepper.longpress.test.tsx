import React, { useState } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { NumberStepper } from '../NumberStepper';
import { EventBusProvider } from '../../../../core';

function Controlled({ onChange, max }: { onChange: (value: number) => void; max?: number }) {
  const [value, setValue] = useState(0);
  return (
    <NumberStepper
      value={value}
      max={max}
      onChange={(next) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

function renderStepper(max?: number) {
  const onChange = vi.fn();
  render(
    <EventBusProvider debug={false}>
      <Controlled onChange={onChange} max={max} />
    </EventBusProvider>,
  );
  const increase = screen.getAllByRole('button')[1];
  return { onChange, increase, sent: () => onChange.mock.calls.map(([v]) => v) };
}

// One act per repeat, so the new value renders before the next one fires.
function advance(ms: number, slice = 100) {
  for (let t = 0; t < ms; t += slice) act(() => { vi.advanceTimersByTime(slice); });
}

describe('NumberStepper held button', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('keeps counting from the current value while held', () => {
    const { increase, sent } = renderStepper();
    fireEvent.mouseDown(increase);
    advance(700);
    expect(sent()).toEqual([1, 2, 3]);
  });

  it('stops sending at the maximum even with no release', () => {
    const { increase, sent } = renderStepper(2);
    fireEvent.mouseDown(increase);
    advance(1500);
    expect(sent()).toEqual([1, 2]);
  });

  it('control: a release ends the repeat', () => {
    const { increase, onChange } = renderStepper();
    fireEvent.mouseDown(increase);
    advance(600);
    fireEvent.mouseUp(increase);
    advance(800);
    expect(onChange).toHaveBeenCalledTimes(2);
  });
});
