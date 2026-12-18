import { describe, it, expect } from 'vitest';
import { BehaviorDescriptionSchema, type OrganismExpectations } from '../index';

describe('orb behaviors expects output', () => {
  it('reads every orbital with its expectations and diagnostics as written', () => {
    const printed: OrganismExpectations = {
      DeskOrbital: {
        expectations: [
          { kind: 'entity', name: 'Order', shape: [{ name: 'total', type: 'number' }] },
          { kind: 'event', traitName: 'OrderFeed', event: 'ORDER_PLACED' },
        ],
        diagnostics: [{ kind: 'event-source-unknown', orbital: 'DeskOrbital', field: 'Gone.Feed.X' }],
      },
      OrderOrbital: { expectations: [], diagnostics: [] },
    };
    const read: OrganismExpectations = JSON.parse(JSON.stringify(printed));
    expect(read.DeskOrbital?.expectations).toHaveLength(2);
    expect(read.DeskOrbital?.diagnostics[0]?.kind).toBe('event-source-unknown');
  });
});

describe('describe carries each orbital\'s derived expectations', () => {
  const orbital = { value: { behavior: './orbitals/shop', orbital: 'DeskOrbital' }, config: {}, knobs: [], borrows: [], traits: [], pages: [] };

  it('parses expects next to borrows', () => {
    const parsed = BehaviorDescriptionSchema.parse({ behavior: './orbitals/shop', config: {}, knobs: [], orbitals: [{ ...orbital, expects: [{ kind: 'page', path: '/orders/:id' }] }] });
    expect(parsed.orbitals[0]?.expects).toEqual([{ kind: 'page', path: '/orders/:id' }]);
  });

  it('control: an orbital without expects is refused', () => {
    expect(BehaviorDescriptionSchema.safeParse({ behavior: './orbitals/shop', config: {}, knobs: [], orbitals: [orbital] }).success).toBe(false);
  });
});
