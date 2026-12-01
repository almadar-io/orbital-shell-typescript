/**
 * The floating action button never covers content: main reserves the button's footprint at its end
 * on every page length, including above a bottom nav.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardLayout } from '../DashboardLayout';

const FAB_RESERVE = '[:root:has([data-pattern=floating-action-button])_&]:pb-24';
const FAB_RESERVE_BOTTOM_NAV = '[:root:has([data-pattern=floating-action-button])_&]:pb-[calc(9rem+env(safe-area-inset-bottom))]';

function mainOf(layoutMode: 'topnav' | 'bottomnav'): HTMLElement {
  const { container } = render(
    <MemoryRouter>
      <DashboardLayout appName="Studio" layoutMode={layoutMode}>
        <span data-testid="page">short</span>
      </DashboardLayout>
    </MemoryRouter>,
  );
  const main = container.querySelector('main');
  if (!main) throw new Error('no main');
  return main;
}

describe('DashboardLayout floating button reservation', () => {
  it('reserves the footprint at the end of main and lets main fill the window', () => {
    const main = mainOf('topnav');
    expect(main.className).toContain(FAB_RESERVE);
    expect(main.className).toMatch(/\bflex-1\b/);
  });

  it('with a bottom nav the reservation covers the tab bar and the button', () => {
    const main = mainOf('bottomnav');
    expect(main.className).toContain(FAB_RESERVE_BOTTOM_NAV);
  });
});
