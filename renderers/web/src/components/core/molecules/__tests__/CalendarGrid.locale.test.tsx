// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { CalendarGrid } from '../CalendarGrid';
import { EventBusProvider, I18nProvider, FormatLocale } from '../../../../core';
import type { I18nContextValue } from '../../../../core';

const t: I18nContextValue['t'] = (key) => key;

function renderGrid(locale: string, formatLocale: string, span: 'week' | 'month') {
  const value: I18nContextValue = { locale, direction: 'ltr', t };
  return render(
    <EventBusProvider debug={false}>
      <I18nProvider value={value}>
        <FormatLocale value={formatLocale}>
          <CalendarGrid weekStart={new Date(2026, 10, 2)} dayWindow={7} span={span} />
        </FormatLocale>
      </I18nProvider>
    </EventBusProvider>,
  );
}

describe('CalendarGrid weekday and month labels follow the UI language', () => {
  it('week view: English UI with sl-SI format locale shows English weekdays, Monday first', () => {
    const text = renderGrid('en', 'sl-SI', 'week').container.textContent ?? '';
    expect(text).toMatch(/Mon.*Tue.*Wed.*Thu.*Fri.*Sat.*Sun/);
    expect(text).not.toContain('pon');
  });

  it('week view: Slovenian UI shows Slovenian weekdays', () => {
    const text = renderGrid('sl', 'sl-SI', 'week').container.textContent ?? '';
    expect(text).toContain('pon');
    expect(text).not.toContain('Mon');
  });

  it('month view: English UI with sl-SI format locale shows English weekdays and month', () => {
    const c = renderGrid('en', 'sl-SI', 'month').container;
    expect(c.textContent).toMatch(/Mon.*Tue.*Wed.*Thu.*Fri.*Sat.*Sun/);
    expect(c.querySelector('h5')?.textContent).toContain('November');
  });

  it('month view: Slovenian UI shows Slovenian month', () => {
    expect(renderGrid('sl', 'sl-SI', 'month').container.querySelector('h5')?.textContent).toContain('november');
  });
});
