import { describe, expect, it } from 'vitest';
import type { BusEventSource } from '@almadar/core';
import { claimDelivery } from '../bus-claim';

describe('claimDelivery', () => {
  it('the first claim of a (trait, event, delivery) wins and a second is refused', () => {
    const source: BusEventSource = { orbital: 'Orb', trait: 'Child' };
    expect(claimDelivery(source, 'Orb.Host', 'TICK')).toBe(true);
    expect(claimDelivery(source, 'Orb.Host', 'TICK')).toBe(false);
  });

  it('a different delivery is not refused', () => {
    expect(claimDelivery({ orbital: 'Orb', trait: 'Child' }, 'Orb.Host', 'TICK')).toBe(true);
    expect(claimDelivery({ orbital: 'Orb', trait: 'Child' }, 'Orb.Host', 'TICK')).toBe(true);
  });
});
