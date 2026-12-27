// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import * as hooks from '../../src/hooks/index';
import * as shellRuntime from '@almadar/shell-runtime';
import { useUISlotManager, type SlotRenderConfig } from '../../src/hooks/useUISlots';

describe('exports removed in v20', () => {
  it('the hooks barrel carries no stub hook', () => {
    const names = Object.keys(hooks);
    for (const name of [
      'useFileSystem', 'useExtensions', 'useFileEditor', 'useCompile',
      'usePreview', 'useAgentChat', 'useValidation', 'useDeepAgentGeneration',
    ]) {
      expect(names).not.toContain(name);
    }
    expect(names).toContain('useUISlotManager');
    expect(names).toContain('useGitHubStatus');
  });

  it('shell-runtime carries no emit stamper', () => {
    const names = Object.keys(shellRuntime);
    expect(names).not.toContain('stampEmitSource');
    expect(names).toContain('EventBus');
  });

  it('a slot is removed by a clear, never by a host timer', () => {
    vi.useFakeTimers();
    try {
      const { result } = renderHook(() => useUISlotManager());
      // Not a literal at the call, so a caller's leftover field still type-checks.
      const leftover = { target: 'toast' as const, pattern: 'alert', sourceTrait: 'Notice', autoDismissMs: 10 };
      const config: SlotRenderConfig = leftover;
      act(() => { result.current.render(config); });
      act(() => { vi.advanceTimersByTime(60_000); });
      expect(result.current.slots['toast']?.pattern).toBe('alert');
      act(() => { result.current.clearBySource('toast', 'Notice'); });
      expect(result.current.slots['toast']).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
