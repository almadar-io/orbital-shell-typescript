/**
 * A split guest loads its own kernel beside the preview chunk.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render } from '@testing-library/react';
import { GuestView } from '../GuestView';
import { EventBusProvider } from '../../../../core';
import { KernelEngineContext } from '../../../../providers/KernelEngineContext';
import { kernelEngine } from '../../../../providers/kernel-engine';

// The render setup answers every view with one shared engine; here the provider's own is under test.
vi.unmock('../../../../providers/KernelEngineContext');
vi.mock('../../../../preview/OrbPreview', () => ({ OrbPreview: () => null }));

function engine() {
  const loadModule = vi.fn(() => new Promise<never>(() => undefined));
  const isolated = vi.fn(() => ({ ...kernelEngine(loadModule), loadModule }));
  return { loadModule, value: { ...kernelEngine(loadModule), isolated } };
}

const wrap = (value: ReturnType<typeof engine>['value'], ui: React.ReactElement) =>
  render(<EventBusProvider debug={false}><KernelEngineContext.Provider value={value}>{ui}</KernelEngineContext.Provider></EventBusProvider>);

describe('GuestView preloading', () => {
  it('control: a guest that is not split loads no kernel', async () => {
    const { loadModule, value } = engine();
    wrap(value, <GuestView guest="guest-1" source="Counter" deliver="GUEST_CLICK"><span>painted</span></GuestView>);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loadModule).not.toHaveBeenCalled();
  });

  it("starts a split guest's kernel load without waiting for the preview to render", () => {
    const { loadModule, value } = engine();
    wrap(value, <GuestView guest="guest-2" source="Counter" deliver="GUEST_CLICK" leg="GUEST_LEG" program="{}" />);
    expect(loadModule).toHaveBeenCalledTimes(1);
  });
});
