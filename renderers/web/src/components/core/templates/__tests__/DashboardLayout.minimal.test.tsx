/**
 * std-app-layout: "minimal = no nav". A minimal layout draws its top bar with the actions it was given (the language
 * picker among them) and no navigation (G-BEHAVIORS-386).
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardLayout } from '../DashboardLayout';
import { EventBusProvider } from '../../../../core';

const languages = [
  { icon: 'globe', label: 'Language', event: 'LANGUAGE_PICKED', options: [{ id: 'en', label: 'English', selected: true }, { id: 'ar', label: 'العربية', selected: false }] },
];

function setup(layoutMode: React.ComponentProps<typeof DashboardLayout>['layoutMode']) {
  render(
    <EventBusProvider debug={false}>
      <MemoryRouter>
        <DashboardLayout appName="Review" layoutMode={layoutMode} navItems={[{ label: 'Reviews', href: '/', icon: 'file-text' }]} topBarActions={languages}>
          <span>content</span>
        </DashboardLayout>
      </MemoryRouter>
    </EventBusProvider>,
  );
}

describe('DashboardLayout minimal mode', () => {
  it('draws the top-bar actions it was given', () => {
    setup('minimal');
    expect(screen.getByRole('button', { name: 'Language' })).toBeTruthy();
  });

  it('draws no navigation', () => {
    setup('minimal');
    expect(screen.queryByRole('link', { name: 'Reviews' })).toBeNull();
    expect(screen.queryByRole('navigation')).toBeNull();
  });

  it('control: a top-nav layout draws its navigation and its actions', () => {
    setup('topnav');
    expect(screen.getByRole('button', { name: 'Language' })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /Reviews/ }).length).toBeGreaterThan(0);
  });
});
