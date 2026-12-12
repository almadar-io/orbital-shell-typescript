import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { FormatLocale, useFormatContext } from '../useTranslate';
import { formatValue } from '../../lib/format';

function money(declared: string | undefined): string {
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <FormatLocale value="sl-SI" currency={declared}>{children}</FormatLocale>
  );
  const { result } = renderHook(() => useFormatContext(), { wrapper });
  return formatValue(12400, 'currency', result.current);
}

describe('format: currency reads the currency the program declares', () => {
  it('writes the declared EUR', () => {
    expect(money('EUR')).toBe(new Intl.NumberFormat('sl-SI', { style: 'currency', currency: 'EUR' }).format(12400));
    expect(money('EUR')).toContain('€');
  });

  it('writes the declared USD when the app declares dollars', () => {
    expect(money('USD')).toContain('$');
  });

  it('shows no currency symbol when the program declares none', () => {
    const plain = money(undefined);
    expect(plain).not.toMatch(/[€$]/);
    expect(plain).toBe(new Intl.NumberFormat('sl-SI', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(12400));
  });
});
