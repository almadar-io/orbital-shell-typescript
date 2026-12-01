/**
 * A row field the row does not hold reaches a lambda body as null, as on the native kernel
 * (`(array/map rows (fn item (default @item.x 0)))` → 0), never as "": Project Friday's task
 * board read a task with no estimate as "" and `(> (default @item.estimatedHours 0) 0)` threw
 * "expected number, got string" (G-CROSS-902).
 */
import { describe, it, expect } from 'vitest';
import { resolveLambdaBindings } from '../../src/lib/fn-form-lambda';

describe('resolveLambdaBindings reads a missing row field as null', () => {
  it('default over a missing number gives the default', () => {
    const out = resolveLambdaBindings({ type: 'typography', content: ['default', '@item.estimatedHours', 0] }, ['item'], { id: 't1' }, 0);
    expect(out).toEqual({ type: 'typography', content: 0 });
  });

  it('a numeric guard over a missing number evaluates instead of throwing', () => {
    const body = { type: 'typography', content: ['if', ['>', ['default', '@item.estimatedHours', 0], 0], 'estimated', 'no estimate'] };
    const out = resolveLambdaBindings(body, ['item'], { id: 't1', actualHours: 0 }, 0);
    expect(out).toEqual({ type: 'typography', content: 'no estimate' });
  });

  it('a field stored as null also takes the default', () => {
    const out = resolveLambdaBindings({ type: 'typography', content: ['default', '@item.estimatedHours', 7] }, ['item'], { id: 't1', estimatedHours: null }, 0);
    expect(out).toEqual({ type: 'typography', content: 7 });
  });

  it('a bare missing field is null', () => {
    const out = resolveLambdaBindings({ type: 'typography', content: '@item.estimatedHours' }, ['item'], { id: 't1' }, 0);
    expect(out).toEqual({ type: 'typography', content: null });
  });

  it('control: a present number is read as the row holds it', () => {
    const body = { type: 'typography', content: ['if', ['>', ['default', '@item.estimatedHours', 0], 0], 'estimated', 'no estimate'] };
    const out = resolveLambdaBindings(body, ['item'], { id: 't1', estimatedHours: 6 }, 0);
    expect(out).toEqual({ type: 'typography', content: 'estimated' });
  });

  it('control: default over a missing text field gives its default text', () => {
    const out = resolveLambdaBindings({ type: 'typography', content: ['str/concat', 'x', ['default', '@item.missing', '']] }, ['item'], { id: 't1' }, 0);
    expect(out).toEqual({ type: 'typography', content: 'x' });
  });
});
