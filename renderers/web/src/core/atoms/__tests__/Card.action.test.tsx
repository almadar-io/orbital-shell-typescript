import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { EventPayload } from '@almadar/core';
import { Card } from '../../index';
import { EventBusProvider } from '../../index';
import { useEventBus } from '../../index';

function Recorder({ into }: { into: EventPayload[] }): null {
  const { on } = useEventBus();
  React.useEffect(() => on('UI:VIEW_TASK', (e) => { into.push(e.payload ?? {}); }), [on, into]);
  return null;
}

describe('Card action', () => {
  it('a click emits the declared action with its payload', () => {
    const seen: EventPayload[] = [];
    render(<EventBusProvider debug={false}><Recorder into={seen} /><Card action="VIEW_TASK" actionPayload={{ id: 't1' }}>Task</Card></EventBusProvider>);
    fireEvent.click(screen.getByText('Task'));
    expect(seen).toEqual([{ id: 't1' }]);
  });

  it('edge: an action without a payload emits an empty one', () => {
    const seen: EventPayload[] = [];
    render(<EventBusProvider debug={false}><Recorder into={seen} /><Card action="VIEW_TASK">Task</Card></EventBusProvider>);
    fireEvent.click(screen.getByText('Task'));
    expect(seen).toEqual([{}]);
  });
});
