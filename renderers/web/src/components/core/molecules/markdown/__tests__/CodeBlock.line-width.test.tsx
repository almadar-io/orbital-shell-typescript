/**
 * A highlighted line is painted to the end of the longest line, not to the edge of the visible box,
 * and a wrapped line is one block of text, not a row of columns with a token in each.
 */
import React from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { CodeBlock, type CodeBlockProps } from '../CodeBlock';
import { EventBusProvider } from '../../../../../core';

beforeAll(() => {
  Element.prototype.scrollTo = (): void => {};
});

const CODE = 'state coming {\n  TIMEOUT -> coming when (and (not @entity.open) (< @entity.clock 60))\n}';

const lines = async (props: Partial<CodeBlockProps>): Promise<HTMLElement[]> => {
  const { container } = render(
    <EventBusProvider debug={false}>
      <CodeBlock language="lolo" code={CODE} highlightLines={{ start: 2, end: 2 }} {...props} />
    </EventBusProvider>,
  );
  await waitFor(() => expect(container.querySelectorAll('[data-line]')).toHaveLength(3));
  return [...container.querySelectorAll<HTMLElement>('[data-line]')];
};
const widthOf = (line: HTMLElement): string[] => {
  const out: string[] = [];
  for (let el = line.parentElement; el; el = el.parentElement) out.push(el.style.width);
  return out;
};

describe('CodeBlock line width', () => {
  it.each<[string, Partial<CodeBlockProps>]>([
    ['the plain block', {}],
    ['the viewer', { mode: 'code', showLineNumbers: true }],
  ])('%s paints a highlighted line as a block as wide as the longest line', async (_name, props) => {
    const all = await lines(props);
    expect(all[1].dataset.highlighted).toBe('true');
    expect(all[1].style.display).toBe('block');
    expect(widthOf(all[1])).toContain('max-content');
  });

  it('wraps a line as one block of text and keeps to the visible width', async () => {
    const all = await lines({ mode: 'code', showLineNumbers: true, wordWrap: true });
    expect(all.map((l) => l.style.display)).toEqual(['block', 'block', 'block']);
    expect(widthOf(all[1])).not.toContain('max-content');
  });

  it('wraps when the program turns wrapping on in a block already on the page', async () => {
    const block = (wordWrap: boolean): React.ReactElement => (
      <EventBusProvider debug={false}>
        <CodeBlock language="lolo" code={CODE} mode="code" showLineNumbers wordWrap={wordWrap} />
      </EventBusProvider>
    );
    const { container, rerender } = render(block(false));
    await waitFor(() => expect(container.querySelectorAll('[data-line]')).toHaveLength(3));
    rerender(block(true));
    await waitFor(() => expect(container.querySelector<HTMLElement>('[data-line]')?.style.display).toBe('block'));
  });
});
