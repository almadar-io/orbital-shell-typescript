/**
 * A `navigate` client effect hands the host its options: `replace` reaches the navigate handler beside `crumb`,
 * and a navigate without it hands none.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useSlotFlush } from '../../src/hooks/circuit/useSlotFlush';
import type { UISlotManager } from '../../src/hooks/useUISlots';

function stubSlots(): UISlotManager {
  return {
    slots: {},
    render: vi.fn(() => 'id'),
    clear: vi.fn(),
    clearBySource: vi.fn(),
    clearById: vi.fn(),
    clearAll: vi.fn(),
    subscribe: vi.fn(() => () => undefined),
    hasContent: vi.fn(() => false),
    getContent: vi.fn(() => null),
    getTraitContent: vi.fn(() => null),
    subscribeTrait: vi.fn(() => () => undefined),
    setDeclaredTraitOrder: vi.fn(), notePaint: vi.fn(), traitPaints: vi.fn(() => 0), subscribeTraitPaints: vi.fn(() => () => undefined),
    updateTraitContent: vi.fn(() => 'id'),
  };
}

describe('useSlotFlush.applyClientEffects: navigate options', () => {
  it('hands the handler replace: true for a replace navigate', () => {
    const { result } = renderHook(() => useSlotFlush(stubSlots(), undefined));
    const onNavigate = vi.fn();
    result.current.applyClientEffects([{ traitName: 'Board', effect: ['navigate', '?open=task:t1', null, { replace: true }] }], onNavigate);
    expect(onNavigate).toHaveBeenCalledWith('?open=task:t1', undefined, undefined, true);
  });

  it('control: a plain navigate hands no replace', () => {
    const { result } = renderHook(() => useSlotFlush(stubSlots(), undefined));
    const onNavigate = vi.fn();
    result.current.applyClientEffects([{ traitName: 'Board', effect: ['navigate', '/tasks', null, { crumb: 'Tasks' }] }], onNavigate);
    expect(onNavigate).toHaveBeenCalledWith('/tasks', undefined, 'Tasks', undefined);
  });

  it('an external navigate opens the address in a new tab and never reaches the app router', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { result } = renderHook(() => useSlotFlush(stubSlots(), undefined));
    const onNavigate = vi.fn();
    result.current.applyClientEffects([{ traitName: 'Lesson', effect: ['navigate', 'https://docs.test/a', null, { external: true }] }], onNavigate);
    expect(open).toHaveBeenCalledWith('https://docs.test/a', '_blank', 'noopener,noreferrer');
    expect(onNavigate).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it('control: a navigate without external opens no tab', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    const { result } = renderHook(() => useSlotFlush(stubSlots(), undefined));
    result.current.applyClientEffects([{ traitName: 'Board', effect: ['navigate', '/tasks'] }], vi.fn());
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });
});
