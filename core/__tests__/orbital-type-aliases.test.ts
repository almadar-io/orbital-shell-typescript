import { describe, expect, it } from 'vitest';

import { readValidatedProgram } from '../src/types/program-document.js';

const base = {
    name: 'CellsOrbital',
    entity: { name: 'Cell', persistence: 'runtime', fields: [{ name: 'id', type: 'string', required: true }] },
    traits: [],
    pages: [],
};

const readOrbital = (extra: object) =>
    readValidatedProgram(JSON.stringify({ name: 'app', orbitals: [{ ...base, ...extra }] })).orbitals[0];

describe('an orbital keeps its named type aliases through the program reader', () => {
    it('carries a record alias as its fields and a dictionary alias as one unnamed member', () => {
        const orbital = readOrbital({
            types: {
                Point: [
                    { name: 'x', type: 'number', required: true },
                    { name: 'y', type: 'number', required: true },
                ],
                ImportCells: [{ name: '', type: 'Map<string,string>' }],
            },
        });
        expect(orbital.types?.Point).toHaveLength(2);
        expect(orbital.types?.ImportCells).toEqual([{ name: '', type: 'Map<string,string>' }]);
    });

    it('carries a tagged union alias as one unnamed union member whose properties are its variants', () => {
        const union = {
            name: '',
            type: 'union',
            properties: [
                { name: 'DrawShape', type: 'object', properties: [{ name: 'type', type: 'string', required: true }] },
                { name: 'DrawText', type: 'object', properties: [{ name: 'text', type: 'string' }] },
            ],
        };
        expect(readOrbital({ types: { DrawItem: [union] } }).types?.DrawItem).toEqual([union]);
    });
});

describe('a page reference keeps its protocol and address through the program reader', () => {
    const page = (ref: object) => readOrbital({ pages: [ref] }).pages[0];

    it('carries protocol and address unchanged', () => {
        const ref = { ref: 'Api.pages.Endpoint', protocol: 'http', address: ['str/concat', '/v', '1'] };
        expect(page(ref)).toEqual(ref);
    });

    it('leaves both absent on a plain reference', () => {
        expect(page({ ref: 'Api.pages.Endpoint' })).toEqual({ ref: 'Api.pages.Endpoint' });
    });
});

describe('a trait keeps droppedListens through the program reader', () => {
    const dropped = [{ event: 'TICK', triggers: 'TICKED', source: { kind: 'trait', trait: 'Clock' } }];

    it('carries droppedListens unchanged and leaves it absent otherwise', () => {
        const orbital = readOrbital({ traits: [{ name: 'Wired', droppedListens: dropped }, { name: 'Plain' }] });
        expect(orbital.traits).toEqual([{ name: 'Wired', droppedListens: dropped }, { name: 'Plain' }]);
    });
});
