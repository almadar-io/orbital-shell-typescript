// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { CodeBlock } from '../../src/components/core/molecules/markdown/CodeBlock';
import { EventBusProvider } from '../../src/core';
import { ThemeProvider } from '../../src/core';
import { OrbitalThemeProvider } from '../../src/providers/OrbitalThemeProvider';

// jsdom measures no layout; a scroller is a tab stop only while its content overflows (useScrollRegionStop).
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => 300 });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 100 });
});
afterAll(() => {
  delete (HTMLElement.prototype as { scrollWidth?: number }).scrollWidth;
  delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
});

const DARK_PLAIN = 'rgb(212, 212, 212)';
const LIGHT_PLAIN = 'rgb(57, 58, 52)';

function viewer(): React.ReactElement {
  return <CodeBlock code={'{ "a": 1 }'} language="json" title="a.json" showLineNumbers />;
}

async function codeColor(tree: React.ReactElement): Promise<string> {
  const { container } = render(<EventBusProvider debug={false}>{tree}</EventBusProvider>);
  let color = '';
  await waitFor(() => {
    const pre = container.querySelector('[role="group"][tabindex="0"] code')?.parentElement;
    expect(pre).toBeTruthy();
    color = (pre as HTMLElement).style.color;
    expect(color).not.toBe('');
  });
  return color;
}

describe('CodeBlock viewer palette follows the scoped theme mode', () => {
  it('a single-mode dark theme inside a light document draws the dark palette', async () => {
    const color = await codeColor(
      <ThemeProvider defaultTheme="orb" defaultMode="light">
        <OrbitalThemeProvider theme="game-adventure-dark">{viewer()}</OrbitalThemeProvider>
      </ThemeProvider>,
    );
    expect(color).toBe(DARK_PLAIN);
  });

  it('control: a light document with no orbital theme draws the light palette', async () => {
    const color = await codeColor(
      <ThemeProvider defaultTheme="orb" defaultMode="light">{viewer()}</ThemeProvider>,
    );
    expect(color).toBe(LIGHT_PLAIN);
  });

  it('a two-mode theme key follows the document: orb-light in a dark document draws the dark palette', async () => {
    const color = await codeColor(
      <ThemeProvider defaultTheme="orb" defaultMode="dark">
        <OrbitalThemeProvider theme="orb-light">{viewer()}</OrbitalThemeProvider>
      </ThemeProvider>,
    );
    expect(color).toBe(DARK_PLAIN);
  });
});
