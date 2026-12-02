/**
 * An empty schedule names what is missing, like every list does (UI guidelines §5 empty states).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Gantt } from '../Gantt';

describe('Gantt empty state', () => {
  it('shows the declared empty title and description when no task has dates', () => {
    render(<Gantt tasks={[]} emptyTitle="No scheduled tasks yet" emptyDescription="Tasks with dates show here." />);
    expect(screen.getByText('No scheduled tasks yet')).toBeTruthy();
    expect(screen.getByText('Tasks with dates show here.')).toBeTruthy();
  });

  it('control: with no declared title it falls back to the shell default', () => {
    render(<Gantt tasks={[]} />);
    expect(screen.getByText('No data available')).toBeTruthy();
  });
});
