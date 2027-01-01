import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup } from '@testing-library/react';
import { PageHint } from '../PageHint';
import { Tooltip } from '../Tooltip';

function strip(): HTMLElement | null {
  return document.querySelector('[data-page-hint]');
}

describe('PageHint', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it('shows its title and text in one strip pinned across the top of the page', () => {
    render(<PageHint title="The ball" message="Where the machine is now." />);
    const el = strip();
    expect(el).not.toBeNull();
    expect(el!.className).toContain('fixed');
    expect(el!.className).toContain('top-0');
    expect(el!.className).toContain('pointer-events-none');
    expect(el!.textContent).toContain('The ball');
    expect(el!.textContent).toContain('Where the machine is now.');
  });

  it('a hint whose text changes shows the new text at once', () => {
    const { rerender } = render(<PageHint title="The examples" message="Nine points." />);
    rerender(<PageHint title="The purple line" message="The machine's answers." />);
    expect(strip()!.textContent).toContain('The purple line');
    expect(strip()!.textContent).not.toContain('The examples');
  });

  it('the part entered last (the more detailed one) wins, and leaving it shows the outer one again', () => {
    vi.useFakeTimers();
    function Page({ dot }: { dot: boolean }) {
      return (
        <Tooltip position="page" content="The chart: dots are examples." delay={0}>
          <div data-testid="chart">{dot ? <PageHint title="A dot" message="One example." /> : null}</div>
        </Tooltip>
      );
    }
    const { rerender } = render(<Page dot={false} />);
    fireEvent.mouseEnter(screen.getByTestId('chart'));
    act(() => { vi.runAllTimers(); });
    expect(document.querySelectorAll('[data-page-hint]').length).toBe(1);
    expect(strip()!.textContent).toContain('The chart: dots are examples.');
    rerender(<Page dot />);
    expect(document.querySelectorAll('[data-page-hint]').length).toBe(1);
    expect(strip()!.textContent).toContain('One example.');
    rerender(<Page dot={false} />);
    expect(strip()!.textContent).toContain('The chart: dots are examples.');
    fireEvent.mouseLeave(screen.getByTestId('chart'));
    act(() => { vi.runAllTimers(); });
    expect(strip()).toBeNull();
  });

  it('control: a page tooltip draws no floating bubble beside its trigger', () => {
    vi.useFakeTimers();
    render(
      <Tooltip position="page" content="Step once" delay={0}>
        <button>Step</button>
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Step' }));
    act(() => { vi.runAllTimers(); });
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(strip()!.textContent).toContain('Step once');
  });
});
