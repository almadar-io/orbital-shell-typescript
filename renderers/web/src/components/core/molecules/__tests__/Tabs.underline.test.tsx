import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Tabs, type TabItem } from '../Tabs';

const items: TabItem[] = [{ id: 'a', label: 'Alpha' }, { id: 'b', label: 'Bravo' }];
const INDICATOR = 'border-b-[length:var(--border-width-thick,var(--border-width))]';

describe('Tabs underline indicator', () => {
  it('the active tab carries a thick foreground indicator and a semibold label', () => {
    render(<Tabs items={items} variant="underline" activeTab="a" />);
    const cls = screen.getByTestId('tab-a').className;
    expect(cls).toContain(INDICATOR);
    expect(cls).toContain('border-foreground');
    expect(cls).toContain('font-semibold');
    expect(cls).not.toContain('border-primary');
  });

  it('control: an inactive tab has no indicator and stays muted', () => {
    render(<Tabs items={items} variant="underline" activeTab="a" />);
    const cls = screen.getByTestId('tab-b').className;
    expect(cls).not.toContain(INDICATOR);
    expect(cls).not.toContain('border-foreground');
    expect(cls).toContain('text-muted-foreground');
  });

  it('control: the default variant does not get the underline indicator', () => {
    render(<Tabs items={items} activeTab="a" />);
    expect(screen.getByTestId('tab-a').className).not.toContain(INDICATOR);
  });
});
