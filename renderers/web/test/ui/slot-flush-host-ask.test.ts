/**
 * A `host-ask` client effect (G-ORB-589) is answered by the web host's installed actions, in paint order
 * beside the renders around it; an ask the host cannot answer is refused by name and breaks nothing.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { EmbeddedPreviewContext, useSlotFlush } from '../../src/hooks/circuit/useSlotFlush';
import { registerHostSignIn, registerHostSignOut } from '../../src/lib/host-actions';
import { shellAudio } from '../../src/lib/audio-out';
import type { UISlotManager } from '../../src/hooks/useUISlots';
import type { ClientEffectTuple } from '@almadar/core';

function stubSlots(): UISlotManager & { render: ReturnType<typeof vi.fn> } {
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

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('useSlotFlush.applyClientEffects — host-ask', () => {
  it('runs the installed sign-out for auth/sign-out and the installed audio for audio/*, and paints the renders beside them', async () => {
    const slots = stubSlots();
    const { result } = renderHook(() => useSlotFlush(slots, undefined));
    const heard: string[] = [];
    const offSignOut = registerHostSignOut(() => { heard.push('sign-out'); });
    const play = vi.spyOn(shellAudio, 'playPlan').mockImplementation((plan) => { heard.push(`audio/play-sound ${plan.key}`); });
    const render: ClientEffectTuple = ['render-ui', 'main', { type: 'typography', content: 'bye' }];
    result.current.applyClientEffects([
      { traitName: 'Chrome', effect: ['host-ask', 'auth/sign-out', []] },
      { traitName: 'Chrome', effect: ['host-ask', 'audio/play-sound', [{ key: 'click', source: '/sfx/click.ogg', volume: 1, loop: false, poolSize: 1, fadeMs: 0 }]] },
      { traitName: 'Chrome', effect: render },
    ]);
    await tick();
    offSignOut();
    play.mockRestore();
    expect(heard).toEqual(['sign-out', 'audio/play-sound click']);
    expect(slots.render).toHaveBeenCalledTimes(1);
  });

  it('an embedded preview answers sign-out with the handler it was handed, never its opener\'s', async () => {
    const heard: string[] = [];
    const offSignOut = registerHostSignOut(() => { heard.push('opener'); });
    const preview = { signOut: () => { heard.push('preview'); } };
    const wrapper = ({ children }: { children: ReactNode }) => createElement(EmbeddedPreviewContext.Provider, { value: preview }, children);
    const { result } = renderHook(() => useSlotFlush(stubSlots(), undefined, async () => undefined), { wrapper });
    result.current.applyClientEffects([{ traitName: 'Chrome', effect: ['host-ask', 'auth/sign-out', []] }]);
    await tick();
    offSignOut();
    expect(heard).toEqual(['preview']);
  });

  it('an embedded preview does not reach its opener sign-out or sign-in', async () => {
    const heard: string[] = [];
    const dispatched: string[] = [];
    const offSignOut = registerHostSignOut(() => { heard.push('sign-out'); });
    const offSignIn = registerHostSignIn(async () => { heard.push('sign-in'); return { uid: 'u1', email: 'a@b.c' }; });
    const wrapper = ({ children }: { children: ReactNode }) => createElement(EmbeddedPreviewContext.Provider, { value: {} }, children);
    const { result } = renderHook(() => useSlotFlush(stubSlots(), undefined, async (_trait, event) => { dispatched.push(event); }), { wrapper });
    result.current.applyClientEffects([
      { traitName: 'Chrome', effect: ['host-ask', 'auth/sign-out', []] },
      { traitName: 'SignIn', effect: ['host-ask', 'auth/sign-in', [{ method: 'google' }], { trait: 'SignIn', key: 'k1', success: 'SIGNED_IN', failure: 'SIGN_IN_FAILED' }] },
    ]);
    await tick();
    offSignOut();
    offSignIn();
    expect(heard).toEqual([]);
    expect(dispatched).toEqual(['SIGN_IN_FAILED']);
  });

  it('control: a host with no sign-out refuses the ask by name and the other effects still apply', async () => {
    const slots = stubSlots();
    const { result } = renderHook(() => useSlotFlush(slots, undefined));
    result.current.applyClientEffects([
      { traitName: 'Chrome', effect: ['host-ask', 'auth/sign-out', []] },
      { traitName: 'Chrome', effect: ['render-ui', 'main', { type: 'typography', content: 'still here' }] },
    ]);
    await tick();
    expect(slots.render).toHaveBeenCalledTimes(1);
  });

  it('returns an auth/sign-in answer by dispatching the declared route event to the asking trait', async () => {
    const slots = stubSlots();
    const dispatched: Array<[string, string, unknown]> = [];
    const { result } = renderHook(() => useSlotFlush(slots, undefined, async (trait, event, payload) => { dispatched.push([trait, event, payload]); }));
    const off = registerHostSignIn(async () => ({ uid: 'u1', email: 'a@b.c' }));
    const ask = (success: string, failure: string): ClientEffectTuple => ['host-ask', 'auth/sign-in', [{ method: 'google' }], { trait: 'SignIn', key: 'k1', success, failure }];
    result.current.applyClientEffects([{ traitName: 'SignIn', effect: ask('SIGNED_IN', 'SIGN_IN_FAILED') }]);
    await tick();
    off();
    result.current.applyClientEffects([{ traitName: 'SignIn', effect: ask('SIGNED_IN', 'SIGN_IN_FAILED') }]);
    await tick();
    expect(dispatched).toEqual([
      ['SignIn', 'SIGNED_IN', { uid: 'u1', email: 'a@b.c', key: 'k1' }],
      ['SignIn', 'SIGN_IN_FAILED', { error: 'no host sign-in is configured for auth/sign-in', kind: 'unavailable', key: 'k1' }],
    ]);
  });

  it('closes the streams it opened as its own asker when it unmounts, and not on a rerender', () => {
    const stop = vi.fn();
    const slots = stubSlots();
    const { result, rerender, unmount } = renderHook(() => useSlotFlush(slots, undefined, async () => undefined, () => stop));
    result.current.applyClientEffects([
      { traitName: 'Watch', effect: ['host-ask', 'program/live', [{ traits: ['Driver'] }], { trait: 'Watch', key: 'k1', onMessage: 'ITEM' }] },
    ]);
    rerender();
    expect(stop).not.toHaveBeenCalled();
    unmount();
    expect(stop).toHaveBeenCalledTimes(1);
  });
});
