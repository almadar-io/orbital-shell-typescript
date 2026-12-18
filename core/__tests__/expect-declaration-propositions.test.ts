import { describe, expect, it } from 'vitest';

import { readValidatedProgram } from '../src/types/program-document';

const ensures = [['=', '@entity.balance', ['-', '@fromEntity.balance', '@payload.amount']]];

const read = (orbital: object) => readValidatedProgram(JSON.stringify({ name: 'App', orbitals: [{ name: 'O', entity: { name: 'Account', persistence: 'runtime', fields: [] }, traits: [], pages: [], ...orbital }] })).orbitals[0];

describe('spec propositions on expectations', () => {
    it('carries invariants, holds, ensures and a config knob as written', () => {
        const expects = [
            { kind: 'entity', name: 'Order', strict: true, invariants: [['>=', '@entity.total', 0]] },
            { kind: 'state', traitName: 'Checkout', state: 'paid', strict: true, holds: ['=', '@entity.status', 'paid'] },
            { kind: 'transition', traitName: 'Wallet', from: 'active', event: 'SPEND', to: 'active', strict: true, ensures },
            { kind: 'config', name: 'stdio', knob: { type: 'string', default: 'pipe' }, strict: true },
            { kind: 'config', name: 'stdio', knob: { type: 'string' } },
        ];
        expect(read({ expects })?.expects).toEqual(expects);
    });

    it('carries invariants on a real entity, holds on a state and ensures on a transition', () => {
        const invariants = [['>=', '@entity.balance', 0]];
        const holds = ['>=', '@entity.balance', 0];
        const trait = {
            name: 'Wallet',
            linkedEntity: 'Account',
            stateMachine: {
                states: [{ name: 'active', isInitial: true, holds }],
                events: [{ key: 'SPEND', name: 'SPEND' }],
                transitions: [{ from: 'active', to: 'active', event: 'SPEND', ensures }],
            },
        };
        const orbital = read({ entity: { name: 'Account', persistence: 'persistent', collection: 'accounts', fields: [{ name: 'balance', type: 'number' }], invariants }, traits: [trait] });
        expect(orbital?.entity).toMatchObject({ invariants });
        expect(orbital?.traits[0]).toEqual(trait);
    });
});
