import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { decodePlayedStep } from '../src/generated/kernel-wire.js';
import { JsonValueSchema } from '../src/types/json.js';
import { PlayedStepSchema } from '../src/types/program-machine.js';

interface ProgramTypeField {
  type: string;
  required?: true;
  nullable?: boolean;
  values?: string[];
  items?: ProgramTypeField;
  properties?: Record<string, ProgramTypeField>;
}

const generated = JSON.parse(
  readFileSync(fileURLToPath(new URL('../src/generated/language/program-types.json', import.meta.url)), 'utf-8'),
) as Record<string, ProgramTypeField>;

function member(type: ProgramTypeField, name: string): ProgramTypeField {
  const found = type.properties?.[name];
  if (found === undefined) throw new Error(`no member ${name}`);
  return found;
}

describe('program types', () => {
  const types = generated;

  it('names the value types the language has', () => {
    expect(Object.keys(types).sort()).toEqual(['BehaviorRef', 'LogLevelEntry', 'MachineRow','OrbitalValue', 'PlayedStep', 'TraitValue', 'Viewer']);
  });

  it('a machine row is a typed transition with its declared payload slots', () => {
    const row = types.MachineRow;
    for (const key of ['orbital', 'trait', 'from', 'event', 'to']) expect(member(row, key)).toEqual({ type: 'string', required: true });
    expect(member(row, 'guarded')).toEqual({ type: 'boolean', required: true });
    const slot = member(row, 'payload').items!;
    expect(member(slot, 'required')).toEqual({ type: 'boolean', required: true });
    expect(member(slot, 'values')).toEqual({ type: 'array', items: { type: 'string' } });
    expect(member(slot, 'entity')).toEqual({ type: 'string' });
  });

  it('a played step reads its fired flag, arm, guards and effects; payloads and guard expressions stay data', () => {
    const result = member(types.PlayedStep, 'result');
    expect(member(result, 'transitionFired')).toEqual({ type: 'boolean', required: true });
    expect(member(result, 'guard')).toEqual({ type: 'enum', values: ['pass', 'fail', 'none'], required: true });
    expect(member(result, 'firedArm')).toEqual({ type: 'number' });
    expect(member(member(result, 'state'), 'before')).toEqual({ type: 'string', nullable: true, required: true });
    const guard = member(result, 'guards').items!;
    expect(member(guard, 'passed')).toEqual({ type: 'boolean', required: true });
    expect(member(guard, 'guard')).toEqual({ type: 'SExpr', required: true });
    expect(member(member(guard, 'trace').items!, 'path')).toEqual({ type: 'SExpr', required: true });
    expect(member(member(result, 'effects').items!, 'status').values).toEqual(['executed', 'failed', 'skipped']);
    expect(member(types.PlayedStep, 'payload')).toEqual({ type: 'SExpr', required: true });
    expect(member(member(result, 'emitted').items!, 'payload')).toEqual({ type: 'SExpr' });
  });

  it('a viewer requires its id and claims, whose values retain the canonical JSON data contract', () => {
    const claim = member(types.Viewer, 'claims').items!;
    expect(member(claim, 'name')).toEqual({ type: 'string', required: true });
    expect(member(claim, 'value')).toEqual({ type: 'SExpr', required: true });
  });

  it('an orbital value requires the behavior and orbital it names', () => {
    const value = types.OrbitalValue;
    expect(member(value, 'behavior')).toEqual({ type: 'string', required: true });
    expect(member(value, 'orbital')).toEqual({ type: 'string', required: true });
    expect(member(value, 'name').required).toBeUndefined();
  });

  it('an orbital value carries its import body typed member by member', () => {
    const value = types.OrbitalValue;
    expect(member(value, 'pages')).toEqual({ type: 'object', items: { type: 'string' } });
    expect(member(value, 'entity')).toEqual({ type: 'string' });
    expect(member(value, 'persistence').type).toBe('enum');
    expect(member(value, 'shared')).toEqual({ type: 'boolean' });
    expect(member(value, 'omit')).toEqual({ type: 'array', items: { type: 'string' } });
  });

  it('program data members are held as SExpr', () => {
    const value = types.OrbitalValue;
    expect(member(value, 'app')).toEqual({ type: 'object', items: { type: 'SExpr' } });
    expect(member(value, 'extend')).toEqual({ type: 'array', items: { type: 'SExpr' } });
    expect(member(member(value, 'pageModifiers').items!, 'title')).toEqual({ type: 'SExpr' });
  });

  it('listen sources are a union told apart by their kind', () => {
    const listens = member(types.TraitValue, 'listens');
    const source = member(listens.items!, 'source');
    expect(source.type).toBe('union');
    expect(source.values).toEqual(['any', 'trait', 'orbital']);
    expect(member(source.properties!.orbital, 'kind')).toEqual({ type: 'enum', values: ['orbital'], required: true });
  });

  it('a trait value requires its behavior and trait, a behavior reference only its behavior', () => {
    expect(member(types.TraitValue, 'trait').required).toBe(true);
    expect(member(types.TraitValue, 'behavior').required).toBe(true);
    expect(member(types.BehaviorRef, 'behavior').required).toBe(true);
    expect(Object.keys(types.BehaviorRef.properties ?? {})).toEqual(['behavior']);
  });

  it('uses only field types the language has', () => {
    const known = new Set(['string', 'number', 'boolean', 'enum', 'array', 'tuple', 'object', 'union', 'SExpr']);
    const seen: string[] = [];
    const walk = (field: ProgramTypeField): void => {
      seen.push(field.type);
      if (field.items) walk(field.items);
      Object.values(field.properties ?? {}).forEach(walk);
    };
    Object.values(types).forEach(walk);
    expect(seen.filter((t) => !known.has(t))).toEqual([]);
  });
});

describe('PlayedStepSchema against the kernel', () => {
  const printed = JsonValueSchema.parse(JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/kernel-wire/played-step.json', import.meta.url)), 'utf-8')));
  const steps = z.array(JsonValueSchema).parse(printed).map(decodePlayedStep);

  it('keeps every field of a PlayedStep `orb execute --played` printed', () => {
    expect(steps.length).toBe(2);
    for (const step of steps) expect(PlayedStepSchema.parse(step)).toEqual(step);
  });

  it('control: the fixture exercises the request echo, the circuit and the outcomes', () => {
    expect(steps[0]).toMatchObject({ entity: { owner: 'ann' }, now: 5, result: { entityAfter: { mode: 'open' }, pendingAsks: [] } });
    expect(steps[0]?.result.outcomes.length).toBe(1);
  });
});
