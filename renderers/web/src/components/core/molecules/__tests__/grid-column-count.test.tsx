// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { SimpleGrid } from '../SimpleGrid';
import { Grid } from '../Grid';

function rootOf(node: React.ReactElement): HTMLElement {
  const { container } = render(node);
  return container.firstElementChild as HTMLElement;
}

describe('exact column counts beyond the class ladders', () => {
  it.each([7, 9, 31])('SimpleGrid draws %i columns', (cols) => {
    const el = rootOf(<SimpleGrid cols={cols}><span>a</span></SimpleGrid>);
    expect(el.style.gridTemplateColumns).toBe(`repeat(${cols}, minmax(0, 1fr))`);
  });

  it('control: SimpleGrid keeps the responsive ladder up to six', () => {
    const el = rootOf(<SimpleGrid cols={6}><span>a</span></SimpleGrid>);
    expect(el.className).toContain('xl:grid-cols-6');
    expect(el.style.gridTemplateColumns).toBe('');
  });

  it('Grid draws more than twelve columns', () => {
    const el = rootOf(<Grid cols={16}><span>a</span></Grid>);
    expect(el.style.gridTemplateColumns).toBe('repeat(16, minmax(0, 1fr))');
  });

  it('control: Grid uses the class up to twelve', () => {
    const el = rootOf(<Grid cols={12}><span>a</span></Grid>);
    expect(el.className).toContain('grid-cols-12');
    expect(el.style.gridTemplateColumns).toBe('');
  });
});
