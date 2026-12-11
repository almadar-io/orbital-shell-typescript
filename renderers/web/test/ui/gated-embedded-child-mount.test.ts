// @vitest-environment jsdom
// G-CROSS-101: the kernel owns an embedded child's lifecycle. A child named only under a conditional render is held
// from the page's mounts until its composer composes it; the shell seeds exactly what the kernel's mounts answer.
import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { mountsSettled, usePortedTraitStateMachine } from '../../src/test-support/ported-page';
import type { UISlotManager } from '../../src/hooks/useUISlots';
import type { OrbitalId, OrbitalSchema, Trait } from '@almadar/core';
import { TEST_STAMP } from '../../src/test-support/kernel-engine';

const host: Trait = {
  name: 'Host', linkedEntity: 'Deal', dispatch: 'client',
  stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [],
    transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'stack', children: [['if', ['=', '@user.role', 'admin'], '@trait.Admin']] }]] }] },
};
const admin: Trait = {
  name: 'Admin', linkedEntity: 'Deal', dispatch: 'client',
  stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [],
    transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'typography', content: 'admin only' }]] }] },
};
const sibling: Trait = {
  name: 'Sibling', linkedEntity: 'Deal', dispatch: 'client',
  stateMachine: { states: [{ name: 'idle', isInitial: true }], events: [],
    transitions: [{ from: 'idle', to: 'idle', event: 'INIT', effects: [['render-ui', 'main', { type: 'typography', content: 'sibling' }]] }] },
};

const orbitals: OrbitalSchema['orbitals'] = [{
  name: 'DealOrbital', id: 'orb_deal' as OrbitalId,
  pages: [{ name: 'Deals', path: '/deals', traits: ['Host', 'Admin', 'Sibling'].map((ref) => ({ ref })) }],
  entity: { name: 'Deal', persistence: 'runtime', fields: [{ name: 'id', type: 'string' }] },
  traits: [host, admin, sibling],
}];

function stubSlots(): UISlotManager & { render: ReturnType<typeof vi.fn> } {
  const render = vi.fn((_content: object) => 'id');
  return {
    slots: {}, render, clear: vi.fn(), clearBySource: vi.fn(), clearById: vi.fn(), clearAll: vi.fn(),
    subscribe: vi.fn(() => () => undefined), hasContent: vi.fn(() => false), getContent: vi.fn(() => null),
    getTraitContent: vi.fn(() => null), subscribeTrait: vi.fn(() => () => undefined), setDeclaredTraitOrder: vi.fn(), notePaint: vi.fn(), traitPaints: vi.fn(() => 0), subscribeTraitPaints: vi.fn(() => () => undefined), updateTraitContent: vi.fn((traitName: string, content: object) => render({ ...content, sourceTrait: traitName })),
  };
}

describe('a role-gated embedded child is mounted by the kernel, not the shell', () => {
  it('is not seeded at mount while its composer has not composed it, and a sibling still is', async () => {
    const slots = stubSlots();
    const hook = renderHook(() => usePortedTraitStateMachine(slots, { stamp: TEST_STAMP, orbitals }, { path: '/deals' }));
    await mountsSettled(hook.result, 1);
    const sources = slots.render.mock.calls.map(([arg]) => (arg as { sourceTrait?: string }).sourceTrait);
    expect(sources).not.toContain('Admin');
    expect(sources).toContain('Sibling');
  });
});
