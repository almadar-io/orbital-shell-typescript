/**
 * `codeSize` sets one text size for the editor, the read-only view and the diff, and an outside
 * change of `code` (an agent's edit) keeps the caret on the text it stood on.
 */
import React from 'react';
import { describe, expect, it } from 'vitest';
import { render, type RenderResult } from '@testing-library/react';
import { CodeBlock, type CodeBlockProps } from '../CodeBlock';
import { EventBusProvider } from '../../../../../core';

const CODE = 'state ready {\n  CAST -> waiting\n}';

const element = (props: CodeBlockProps): React.ReactElement => (
  <EventBusProvider debug={false}>
    <CodeBlock language="lolo" {...props} />
  </EventBusProvider>
);
const editor = (view: RenderResult): HTMLTextAreaElement => {
  const ta = view.container.querySelector('textarea');
  if (!ta) throw new Error('no textarea');
  return ta;
};

describe('CodeBlock codeSize', () => {
  it('sizes the text and the highlighted layer under it alike', () => {
    const view = render(element({ code: CODE, editable: true, codeSize: 24 }));
    expect(editor(view).style.fontSize).toBe('24px');
    const sizes = [...view.container.querySelectorAll<HTMLElement>('[style*="font-size"]')].map((el) => el.style.fontSize);
    expect(new Set(sizes)).toEqual(new Set(['24px']));
  });

  it('keeps the editor at 13px without it', () => {
    expect(editor(render(element({ code: CODE, editable: true }))).style.fontSize).toBe('13px');
  });

  it('sizes the rows of a diff', () => {
    const view = render(element({ code: CODE, mode: 'diff', codeSize: 24, diff: [{ type: 'add', content: 'INIT -> ready' }] }));
    const row = [...view.container.querySelectorAll<HTMLElement>('.font-mono')].find((el) => el.style.fontSize === '24px' && el.textContent?.includes('INIT'));
    expect(row).toBeDefined();
  });
});

describe('CodeBlock caret over an outside edit', () => {
  const caretAfter = (at: number, next: string, focused = true): { same: boolean; at: number; value: string } => {
    const view = render(element({ code: CODE, editable: true }));
    const ta = editor(view);
    if (focused) ta.focus();
    ta.setSelectionRange(at, at);
    view.rerender(element({ code: next, editable: true }));
    const now = editor(view);
    return { same: now === ta && (!focused || document.activeElement === now), at: now.selectionStart, value: now.value };
  };

  it('stays on its text when lines are added above', () => {
    const next = `;; a fish\n${CODE}`;
    const at = CODE.indexOf('waiting');
    expect(caretAfter(at, next)).toEqual({ same: true, at: next.indexOf('waiting'), value: next });
  });

  it('does not move when the change is below', () => {
    const next = `${CODE}\n;; end`;
    expect(caretAfter(3, next)).toEqual({ same: true, at: 3, value: next });
  });

  it('goes to where the change starts when its text was replaced', () => {
    const next = CODE.replace('waiting', 'biting');
    expect(caretAfter(CODE.indexOf('waiting') + 1, next)).toMatchObject({ at: CODE.indexOf('waiting'), value: next });
  });

  it('shows the new text without focus too', () => {
    expect(caretAfter(0, 'x', false).value).toBe('x');
  });
});
