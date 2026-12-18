/**
 * An id-carrying `.orb` is read as written: every dual-carry id field, the
 * `ledger` and `schemaVersion` reach the host untouched.
 */
import { describe, it, expect } from 'vitest';
import { readValidatedProgram } from '../src/types/program-document';

const ORB = 'orb_01HAAAAAAAAAAAAAAAAAAAAAAA';
const ENT = 'ent_01HAAAAAAAAAAAAAAAAAAAAAAA';
const TRT = 'trt_01HAAAAAAAAAAAAAAAAAAAAAAA';
const TRT2 = 'trt_01HBBBBBBBBBBBBBBBBBBBBBBB';
const EVT = 'evt_01HAAAAAAAAAAAAAAAAAAAAAAA';
const EVT2 = 'evt_01HBBBBBBBBBBBBBBBBBBBBBBB';
const PAG = 'pag_01HAAAAAAAAAAAAAAAAAAAAAAA';

describe('an id-carrying .orb is read as written', () => {
  const idCarryingOrb = {
    name: 'CartApp',
    schemaVersion: 4,
    ledger: {
      schemaVersion: 1 as const,
      entries: {
        [ORB]: { id: ORB, kind: 'orbital', bakedName: 'Cart', curName: 'Cart', renames: [], owner: 'workspace' },
        [ENT]: { id: ENT, kind: 'entity', bakedName: 'Cart', curName: 'Cart', renames: [], owner: 'workspace' },
        [TRT]: { id: TRT, kind: 'trait', bakedName: 'CartBrowse', curName: 'CartBrowse', renames: [], owner: 'workspace' },
        [EVT]: { id: EVT, kind: 'event', bakedName: 'ADD_ITEM', curName: 'ADD_ITEM', renames: [], owner: 'workspace', parent: TRT },
        [PAG]: { id: PAG, kind: 'page', bakedName: 'Board', curName: 'Board', renames: [], owner: 'workspace' },
      },
    },
    orbitals: [
      {
        id: ORB,
        name: 'Cart',
        entity: {
          name: 'Cart',
          persistence: 'runtime',
          fields: [{ name: 'id', type: 'string' }],
        },
        traits: [
          {
            id: TRT,
            name: 'CartBrowse',
            linkedEntity: 'Cart',
            linkedEntityId: ENT,
            stateMachine: {
              states: [{ name: 'browsing', isInitial: true }],
              events: [{ key: 'ADD_ITEM', name: 'Add item' }],
              transitions: [{ from: 'browsing', to: 'browsing', event: 'ADD_ITEM' }],
            },
            emits: [{ event: 'ADD_ITEM', eventId: EVT }],
          },
        ],
        pages: [
          {
            id: PAG,
            name: 'Board',
            path: '/board',
            primaryEntity: 'Cart',
            traits: [{ ref: 'CartBrowse', refId: TRT, linkedEntityId: ENT }],
          },
        ],
      },
    ],
  };

  it('keeps ledger + schemaVersion + node ids', () => {
    const schema = readValidatedProgram(JSON.stringify(idCarryingOrb));
    expect(schema.schemaVersion).toBe(4);
    expect(schema.ledger?.entries[TRT]?.curName).toBe('CartBrowse');
    const orbital = schema.orbitals[0];
    expect(orbital.id).toBe(ORB);
    const trait = orbital.traits[0];
    if (typeof trait === 'string' || 'ref' in trait || !('id' in trait)) throw new Error('expected inline trait with id');
    expect(trait.id).toBe(TRT);
    expect(trait.linkedEntityId).toBe(ENT);
    expect(trait.emits?.[0]?.eventId).toBe(EVT);
  });

  it('a legacy id-free .orb stays id-free on a legacy id-free .orb (no behavior change)', () => {
    const legacy = { ...idCarryingOrb };
    delete (legacy as { schemaVersion?: number }).schemaVersion;
    delete (legacy as { ledger?: unknown }).ledger;
    const parsed = readValidatedProgram(JSON.stringify(legacy));
    expect(parsed.schemaVersion).toBeUndefined();
    expect(parsed.ledger).toBeUndefined();
    expect(parsed.orbitals[0].name).toBe('Cart');
  });
});
