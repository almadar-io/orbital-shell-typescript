import { useCallback, useEffect, useRef, useState } from 'react';
import { act, waitFor } from '@testing-library/react';
import { expect } from 'vitest';
import { useTraitStateMachine, type TraitStateMachineResult, type UseTraitStateMachineOptions } from '../hooks/useTraitStateMachine';
import { usePortNavigation } from '../hooks/usePortNavigation';
import type { useUISlots } from '../providers/UISlotContext';

/** Where the host's address points: a new path is opened as a location, new params on the same path as a navigation. */
export interface PortedPageProps {
  path?: string;
  params?: Record<string, string>;
}

export type PortedPageResult = TraitStateMachineResult & { mounts: number };

/** `useTraitStateMachine` as a host runs it: the kernel's port opens each page and the hook paints its mount. */
export function usePortedTraitStateMachine(
  slots: ReturnType<typeof useUISlots>,
  options: Omit<UseTraitStateMachineOptions, 'opened' | 'onClient' | 'page' | 'routePath' | 'initPayload' | 'onMountSettled'>,
  props: PortedPageProps,
): PortedPageResult {
  const nav = usePortNavigation({ program: options.orbitals, ...(props.path !== undefined ? { path: props.path } : {}), credential: 'absent', onViewerChanged: () => undefined });
  const paramsKey = JSON.stringify(Object.entries(props.params ?? {}).sort(([a], [b]) => a.localeCompare(b)));
  const last = useRef({ path: props.path, paramsKey });
  const { navigate } = nav;
  useEffect(() => {
    const before = last.current;
    last.current = { path: props.path, paramsKey };
    if (before.path === props.path && before.paramsKey !== paramsKey) navigate(props.path ?? '/', props.params);
  }, [props.path, paramsKey, props.params, navigate]);
  const [mounts, setMounts] = useState(0);
  const onMountSettled = useCallback(() => setMounts((n) => n + 1), []);
  const shown = nav.shown;
  const machine = useTraitStateMachine(slots, {
    ...options,
    onClient: nav.onClient,
    onMountSettled,
    ...(shown !== null
      ? { page: shown.page.page, routePath: shown.mountedPath, initPayload: shown.page.params, opened: shown.opened }
      : props.path !== undefined ? { routePath: props.path } : {}),
  });
  return { ...machine, mounts };
}

/** Wait until `count` pages have mounted and painted (or failed and said so). */
export async function mountsSettled(result: { current: { mounts: number } }, count: number): Promise<void> {
  await waitFor(() => expect(result.current.mounts).toBeGreaterThanOrEqual(count));
  await act(async () => undefined);
}
