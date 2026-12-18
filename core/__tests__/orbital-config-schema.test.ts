import { describe, expect, it } from 'vitest';

import { parseOrbitalRef } from '../src/types/orbital.js';
import type { OrbitalDefinition, OrbitalRefObject, UseDeclaration, PageRefObject } from '../src/types/orbital.js';
import { asOrbitalId } from '../src/types/identity.js';
import { readValidatedProgram } from '../src/types/program-document.js';

const declaredConfig = {
    appName: { type: 'string', default: 'Time', label: 'Shell title', tier: 'presentation' },
    pageSize: { type: 'number', default: 50 },
};

const baseOrbital = {
    name: 'NoteOrbital',
    entity: { name: 'Note', persistence: 'runtime', fields: [{ name: 'id', type: 'string', required: true }] },
    traits: [],
    pages: [],
};

const read = (program: object) => readValidatedProgram(JSON.stringify(program));

describe('program.config (organism-level declared knobs)', () => {
    it.each(['EventAddress', 'event', 'string'])('carries nested tool input type %s as written', (type) => {
        const tools = {
            type: '[AgentTool]',
            default: [{ event: 'Tasks.Persistor.CREATE' }],
            items: {
                type: 'union',
                values: ['AgentToolInput'],
                properties: {
                    AgentToolInput: {
                        name: 'AgentToolInput',
                        type: 'object',
                        properties: { event: { name: 'event', type, required: true } },
                    },
                },
            },
        };
        const parsed = read({ name: 'assistant', orbitals: [{ ...baseOrbital, config: { tools } }] });
        expect(parsed.orbitals[0].config?.tools).toEqual(tools);
    });

    it('carries a declared config block', () => {
        const parsed = read({ name: 'std-notes', orbitals: [baseOrbital], config: declaredConfig });
        expect(parsed.config).toEqual(declaredConfig);
    });

    it('leaves config absent when not declared (no key invented)', () => {
        const parsed = read({ name: 'std-notes', orbitals: [baseOrbital] });
        expect('config' in parsed).toBe(false);
    });
});

describe('orbital.config (this orbital\'s own declared knobs)', () => {
    it('carries a declared config block', () => {
        const parsed = read({ name: 'a', orbitals: [{ ...baseOrbital, config: declaredConfig }] });
        expect(parsed.orbitals[0].config).toEqual(declaredConfig);
    });
});

describe('orbital.reference (transient import marker)', () => {
    const reference: OrbitalRefObject = {
        ref: 'TimeTracking.orbitals.TimesheetPanelOrbital',
        entity: 'Timesheet',
        fields: { up: 'local' },
        pages: { '/timesheets': '/pf-timesheets' },
        omit: ['TimesheetDelete'],
        only: ['TimesheetBrowseList'],
        config: declaredConfig,
        events: { UP: 'LOCAL' },
    };

    it('carries every field of a reference-form orbital', () => {
        const parsed = read({
            name: 'a',
            orbitals: [{ ...baseOrbital, name: 'PfTimesheets', entity: 'TimeTracking.entity', reference }],
        });
        expect(parsed.orbitals[0].reference).toEqual(reference);
    });

    it('leaves reference absent when not declared (no key invented)', () => {
        const parsed = read({ name: 'a', orbitals: [baseOrbital] });
        expect('reference' in parsed.orbitals[0]).toBe(false);
    });
});

describe('uses config override', () => {
    it('carries a config override and leaves it absent when not declared', () => {
        const withConfig: UseDeclaration = { from: 'almadar-behaviors/std-time-tracking', as: 'TT', config: declaredConfig };
        const bare: UseDeclaration = { from: 'std/behaviors/game-core', as: 'GameCore' };
        const parsed = read({ name: 'a', orbitals: [{ ...baseOrbital, uses: [withConfig, bare] }] }).orbitals[0];
        expect(parsed.uses?.[0]?.config).toEqual(declaredConfig);
        expect('config' in (parsed.uses?.[1] ?? {})).toBe(false);
    });
});

describe('orbital reference object keys', () => {
    const full: OrbitalRefObject = {
        ref: 'TimeTracking.orbitals.TimesheetPanelOrbital',
        refId: asOrbitalId('orb_00000000000000000000000000'),
        entity: 'Timesheet',
        fields: { up: 'local' },
        pages: { '/up': '/local' },
        omit: ['A', 'B'],
        only: ['C'],
        config: declaredConfig,
        events: { UP: 'LOCAL' },
        roles: { approver: ['owner', 'project_manager'], employee: ['team_member'] },
        entities: { Employee: 'Person' },
        mounts: { '/up': ['TraitA', 'TraitB'] },
    };

    const readRef = (reference: OrbitalRefObject): OrbitalDefinition['reference'] =>
        read({ name: 'a', orbitals: [{ ...baseOrbital, reference }] }).orbitals[0].reference;

    it('carries every field', () => {
        expect(readRef(full)).toEqual(full);
    });

    it('keeps an import mock override and a per-trait dispatch override', () => {
        const withMock: OrbitalRefObject = { ref: 'Identity.orbitals.IdentityOrbital', mock: { role: 'customer, staff' } };
        expect(readRef(withMock)).toEqual(withMock);
        const withMode: OrbitalRefObject = { ref: 'Shop.orbitals.CartOrbital', traits: { CartView: { dispatch: 'client' } } };
        expect(readRef(withMode)).toEqual(withMode);
        const server: OrbitalRefObject = { ref: 'Shop.orbitals.CartOrbital', traits: { CartView: { dispatch: 'server' } } };
        expect(readRef(server)).toEqual(server);
    });

    it('leaves roles/entities/mounts absent when not declared (no key invented)', () => {
        const parsed = readRef({ ref: 'TimeTracking.orbitals.TimesheetPanelOrbital' });
        expect(parsed && 'roles' in parsed).toBe(false);
        expect(parsed && 'entities' in parsed).toBe(false);
        expect(parsed && 'mounts' in parsed).toBe(false);
    });
});

describe('page reference linkedEntity / traits (Phase F rebind)', () => {
    it('carries linkedEntity and a trait-ref list as written', () => {
        const ref: PageRefObject = { ref: 'User.pages.Profile', linkedEntity: 'Person', traits: ['Alias.traits.ProfileForm'] };
        const parsed = read({ name: 'a', orbitals: [{ ...baseOrbital, pages: [ref] }] });
        expect(parsed.orbitals[0].pages[0]).toEqual(ref);
    });
});

describe('parseOrbitalRef', () => {
    it('parses "Alias.orbitals.OrbitalName"', () => {
        expect(parseOrbitalRef('TimeTracking.orbitals.TimesheetPanelOrbital')).toEqual({
            alias: 'TimeTracking',
            orbitalName: 'TimesheetPanelOrbital',
        });
    });

    it('returns null for a trait reference', () => {
        expect(parseOrbitalRef('TimeTracking.traits.X')).toBeNull();
    });
});
