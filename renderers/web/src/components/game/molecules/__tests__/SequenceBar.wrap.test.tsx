// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { EventBusProvider } from '../../../../core';
import { SequenceBar } from '../SequenceBar';

afterEach(cleanup);

describe('SequenceBar layout', () => {
  it('wraps its slots inside the space it is given instead of running under neighbouring controls', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <SequenceBar slots={[]} maxSlots={7} data-testid="bar" />
      </EventBusProvider>,
    );
    const bar = container.querySelector('[data-testid="bar"]');
    expect(bar).not.toBeNull();
    expect(bar?.className).toContain('flex-wrap');
    expect(bar?.className).toContain('min-w-0');
    expect(bar?.className).toContain('max-w-full');
  });
});
