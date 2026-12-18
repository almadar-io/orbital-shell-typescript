import { describe, it, expect } from 'vitest';
import {
    EffectSchema,
    FIELD_TYPES,
    isTypeVariable,
    isRoutePage,
    protocolName,
    isSExpr,
    isBinding,
    isSExprCall,
    isInlineTrait,
    isServiceReferenceObject,
    getTraitName,
    normalizeTraitRef,
} from '../index';
import { TRAIT_FIELD_TYPES } from '../src/types/trait';

describe('Trait helpers', () => {
    it('isInlineTrait identifies inline traits', () => {
        expect(isInlineTrait({ name: 'my-trait' })).toBe(true);
        expect(isInlineTrait({ ref: 'my-trait' })).toBe(false);
        expect(isInlineTrait('my-trait')).toBe(false);
    });

    it('getTraitName extracts name from all ref forms', () => {
        expect(getTraitName('ListBehavior')).toBe('ListBehavior');
        expect(getTraitName({ ref: 'ListBehavior' })).toBe('ListBehavior');
        expect(getTraitName({ name: 'InlineTrait' })).toBe('InlineTrait');
    });

    it('normalizeTraitRef converts all forms to object', () => {
        expect(normalizeTraitRef('List')).toEqual({ ref: 'List' });
        expect(normalizeTraitRef({ ref: 'List', config: { x: 1 } })).toEqual({ ref: 'List', config: { x: 1 } });
        expect(normalizeTraitRef({ name: 'Inline' })).toEqual({ ref: 'Inline' });
    });
});

// ============================================================================
// EffectSchema
// ============================================================================

describe('EffectSchema', () => {
    it('parses S-expression effects', () => {
        const effects = [
            ['set', '@state.loading', true],
            ['emit', 'DATA_LOADED'],
            ['navigate', '/home'],
        ];
        for (const effect of effects) {
            const result = EffectSchema.safeParse(effect);
            expect(result.success, `effect ${JSON.stringify(effect)} should be valid`).toBe(true);
        }
    });
});

// ============================================================================
// SExpr and expression type guards
// ============================================================================

describe('S-Expression type guards', () => {
    it('isSExpr identifies arrays', () => {
        expect(isSExpr(['add', 1, 2])).toBe(true);
        expect(isSExpr('not-an-sexpr')).toBe(false);
        expect(isSExpr(42)).toBe(false);
    });

    it('isBinding identifies @ bindings', () => {
        expect(isBinding('@state.count')).toBe(true);
        expect(isBinding('@entity.name')).toBe(true);
        expect(isBinding('not-a-binding')).toBe(false);
    });

    it('isSExprCall identifies function calls', () => {
        expect(isSExprCall(['add', 1, 2])).toBe(true);
        expect(isSExprCall([1, 2, 3])).toBe(false);
    });
});

// ============================================================================
// OrbitalSchema (top-level app definition)
// ============================================================================

describe('route and protocol pages', () => {
    it('a protocol page is not a route and names its protocol', () => {
        const page = { name: 'Api', path: '', protocol: 'http', address: ['object', ['host', '@config.host'], ['port', 8080]], traits: [{ ref: 'Http1' }] };
        expect(isRoutePage(page)).toBe(false);
        expect(protocolName(page)).toBe('http');
    });

    it('control: a route page is a route and has no protocol', () => {
        const page = { name: 'Dash', path: '/dash' };
        expect(isRoutePage(page)).toBe(true);
        expect(protocolName(page)).toBe('route');
    });
});

describe('ServiceRefObject guard', () => {
    it('isServiceReferenceObject returns true for the object form', () => {
        expect(
            isServiceReferenceObject({ ref: 'Weather.services.openweather' }),
        ).toBe(true);
    });

    it('isServiceReferenceObject returns false for a bare string ref', () => {
        expect(isServiceReferenceObject('Weather.services.openweather')).toBe(false);
    });

    it('isServiceReferenceObject returns false for an inline ServiceDefinition', () => {
        expect(
            isServiceReferenceObject({
                name: 'openweather',
                type: 'rest',
                baseUrl: 'https://api.example.com',
            } as never),
        ).toBe(false);
    });
});

describe('field type vocabulary', () => {
    it('tuple and SExpr are field types on both the entity and trait mirrors', () => {
        for (const type of ['tuple', 'SExpr']) {
            expect(FIELD_TYPES).toContain(type);
            expect(TRAIT_FIELD_TYPES).toContain(type);
        }
    });

    it('isTypeVariable tells a `$name` type variable from a plain type name', () => {
        expect(isTypeVariable('$t')).toBe(true);
        expect(isTypeVariable('t')).toBe(false);
    });
});
