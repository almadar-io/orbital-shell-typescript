import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { Popover } from '../Popover';

const original = HTMLElement.prototype.scrollIntoView;

describe('Popover scrollIntoView', () => {
  afterEach(() => {
    HTMLElement.prototype.scrollIntoView = original;
  });

  it('brings its trigger into view when it opens with scrollIntoView on', () => {
    const calls: ScrollIntoViewOptions[] = [];
    HTMLElement.prototype.scrollIntoView = vi.fn(function (this: HTMLElement, arg?: boolean | ScrollIntoViewOptions) {
      if (typeof arg === 'object') calls.push(arg);
    });
    render(<Popover content="Step text" open scrollIntoView><div>Region</div></Popover>);
    expect(calls).toEqual([{ block: 'center', behavior: 'smooth' }]);
  });

  it('control: without scrollIntoView the page does not move', () => {
    const spy = vi.fn();
    HTMLElement.prototype.scrollIntoView = spy;
    render(<Popover content="Step text" open><div>Region</div></Popover>);
    expect(spy).not.toHaveBeenCalled();
  });
});
