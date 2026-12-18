import { describe, expect, it } from 'vitest';
import { ENTITY_FIELD_SCHEMA } from '../src/factory/index';

describe('shared entity field tool contract', () => {
  it('preserves money support when composition reuses the canonical schema', () => {
    const scalar = ENTITY_FIELD_SCHEMA.oneOf?.find(branch => branch.properties?.type?.enum?.includes('string'));
    expect(scalar?.properties?.type?.enum).toContain('money');
  });

  it('requires the declared target for a relation field', () => {
    const relation = ENTITY_FIELD_SCHEMA.oneOf?.find(branch => branch.properties?.type?.enum?.includes('relation'));
    expect(relation?.required).toContain('relation');
    expect(relation?.properties?.relation?.required).toEqual(['entity']);
  });

  it.each([
    { name: 'choice', type: 'union', values: ['Text'], properties: { Text: { type: 'string' } } },
    { name: 'point', type: 'tuple', properties: { '0': { type: 'number' }, '1': { type: 'number' } } },
  ])('carries the canonical $type contract', input => {
    const branch = ENTITY_FIELD_SCHEMA.oneOf?.find(candidate => candidate.properties?.type?.enum?.includes(input.type));
    expect(branch).toBeDefined();
    expect(branch?.required).toContain(input.type === 'union' ? 'values' : 'properties');
  });

  it('preserves nameless nested descriptors and object defaults', () => {
    const array = ENTITY_FIELD_SCHEMA.oneOf?.find(branch => branch.properties?.type?.enum?.includes('array'));
    expect(array?.properties?.default?.type).toEqual(expect.arrayContaining(['array', 'object']));
    expect(array?.properties?.items?.required ?? []).not.toContain('name');
  });

  it('keeps nested descriptors recursive, relocatable and strict without requiring names', () => {
    expect(ENTITY_FIELD_SCHEMA.$id).toBe('urn:almadar:entity-field');
    const nestedBranches = ENTITY_FIELD_SCHEMA.$defs?.field?.oneOf;
    expect(nestedBranches).toHaveLength(ENTITY_FIELD_SCHEMA.oneOf?.length ?? 0);
    for (const branch of nestedBranches ?? []) {
      expect(branch.required ?? []).not.toContain('name');
      expect(branch.required).toContain('type');
      expect(branch.additionalProperties).toBe(false);
      expect(branch.properties?.properties?.additionalProperties).toEqual({ $ref: 'urn:almadar:entity-field#/$defs/field' });
    }
    for (const branch of ENTITY_FIELD_SCHEMA.oneOf ?? []) {
      expect(branch.required).toContain('name');
      if (branch.properties?.items) expect(branch.properties.items.$ref).toBe('urn:almadar:entity-field#/$defs/field');
    }
    expect(() => JSON.stringify(ENTITY_FIELD_SCHEMA)).not.toThrow();
  });

  it.each(['enum', 'union'])('requires a non-empty %s vocabulary in both contracts', type => {
    for (const branches of [ENTITY_FIELD_SCHEMA.oneOf, ENTITY_FIELD_SCHEMA.$defs?.field?.oneOf]) {
      const branch = branches?.find(candidate => candidate.properties?.type?.enum?.includes(type));
      expect(branch?.properties?.values?.minItems).toBe(1);
    }
  });

  it('requires a non-empty tuple while preserving array defaults and scalar hints', () => {
    for (const branches of [ENTITY_FIELD_SCHEMA.oneOf, ENTITY_FIELD_SCHEMA.$defs?.field?.oneOf]) {
      const tuple = branches?.find(branch => branch.properties?.type?.enum?.includes('tuple'));
      expect(tuple?.properties?.properties?.minProperties).toBe(1);
      const scalar = branches?.find(branch => branch.properties?.type?.enum?.includes('string'));
      expect(scalar?.properties?.values?.minItems).toBeUndefined();
      const array = branches?.find(branch => branch.properties?.type?.enum?.includes('array'));
      expect(array?.properties?.default?.minItems).toBeUndefined();
    }
  });

  it('control: enums cannot omit their declared vocabulary', () => {
    const enumeration = ENTITY_FIELD_SCHEMA.oneOf?.find(branch => branch.properties?.type?.enum?.includes('enum'));
    expect(enumeration?.required).toContain('values');
  });

  it('retains metadata accepted by the canonical scalar field contract', () => {
    const scalar = ENTITY_FIELD_SCHEMA.oneOf?.find(branch => branch.properties?.type?.enum?.includes('string'));
    for (const key of ['values', 'default', 'description', 'synonyms', 'intrinsic', 'primaryKey', 'min', 'max', 'mock', 'mergedFrom']) expect(scalar?.properties, key).toHaveProperty(key);
  });

  it('retains normalized relation metadata', () => {
    const relation = ENTITY_FIELD_SCHEMA.oneOf?.find(branch => branch.properties?.type?.enum?.includes('relation'));
    for (const key of ['field', 'onDelete']) expect(relation?.properties?.relation?.properties, key).toHaveProperty(key);
  });

  it('carries int and the existing scalar tags, and no catch-all scalar type', () => {
    const types = (ENTITY_FIELD_SCHEMA.oneOf ?? []).flatMap(branch => branch.properties?.type?.enum ?? []);
    for (const type of ['int', 'file', 'trait', 'slot', 'pattern', 'node', 'event', 'EventAddress', 'CallKey', 'MessageKey', 'SExpr']) expect(types).toContain(type);
    expect(types).not.toContain('scalar');
  });
});
