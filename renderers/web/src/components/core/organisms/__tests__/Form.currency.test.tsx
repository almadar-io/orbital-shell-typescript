/**
 * A money field's adornment is the app's declared currency symbol: it showed "$" for every app, and shows
 * nothing when the app declares no currency.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { Form, type SchemaField } from '../Form';
import { EventBusProvider, FormatLocale } from '../../../../core';

const FIELDS: SchemaField[] = [{ name: 'price', label: 'Price', type: 'money' }];

function adornment(formatLocale: string | undefined, currency: string | undefined): { text: string | null; html: string } {
  const { container } = render(
    <EventBusProvider debug={false}>
      <FormatLocale value={formatLocale} currency={currency}>
        <Form fields={FIELDS} submitEvent="SAVE" />
      </FormatLocale>
    </EventBusProvider>,
  );
  const el = container.querySelector('[data-currency-adornment]');
  return { text: el ? el.textContent : null, html: container.innerHTML };
}

describe('Form money field adornment', () => {
  it('EUR with sl-SI shows the euro sign and no dollar sign', () => {
    const { text, html } = adornment('sl-SI', 'EUR');
    expect(text).toBe('€');
    expect(html).not.toContain('$');
  });

  it('the symbol is stacked above the input it sits in, so the input background never hides it', () => {
    const { container } = render(
      <EventBusProvider debug={false}>
        <FormatLocale value="sl-SI" currency="EUR">
          <Form fields={FIELDS} submitEvent="SAVE" />
        </FormatLocale>
      </EventBusProvider>,
    );
    const el = container.querySelector('[data-currency-adornment]');
    expect(el?.className.split(/\s+/)).toContain('z-10');
  });

  it('USD with en-US shows the dollar sign', () => {
    expect(adornment('en-US', 'USD').text).toBe('$');
  });

  it('an undeclared currency shows no symbol', () => {
    const { text, html } = adornment('en-US', undefined);
    expect(text).toBeNull();
    expect(html).not.toContain('$');
  });
});
