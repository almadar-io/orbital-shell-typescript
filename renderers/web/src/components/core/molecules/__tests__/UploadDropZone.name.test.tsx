import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { UploadDropZone } from '../UploadDropZone';
import { EventBusProvider } from '../../../../core';

const zone = (props: Partial<React.ComponentProps<typeof UploadDropZone>>) =>
  render(
    <EventBusProvider debug={false}>
      <UploadDropZone accept=".pdf,.txt" label="Drop the brief" {...props} />
    </EventBusProvider>,
  );

describe('UploadDropZone accessible name', () => {
  it('is named by everything it shows: the label, then the line under it (WCAG 2.5.3)', () => {
    zone({});
    const button = screen.getByRole('button', { name: /^Drop the brief.*\.pdf/ });
    expect(button.hasAttribute('aria-label')).toBe(false);
  });

  it('control: an explicit aria-label still names it', () => {
    zone({ 'aria-label': 'Upload files' });
    expect(screen.getByRole('button', { name: 'Upload files' })).toBeTruthy();
  });
});
