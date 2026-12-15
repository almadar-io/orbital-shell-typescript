import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { EntityRowSchema } from '../src/types/entity.js';
import { ROW_SET_MARKER, RowSetRefSchema, isRowSetMarker } from '../src/types/row-set.js';
import type { EntityRow, QueryCapabilities, RowPredicate, RowWriteOutcome } from '../src/types/index.js';
import {
  RowPredicateSchema,
  RowQuerySchema,
  FULL_WRITE_CAPABILITIES,
  QueryCapabilitiesSchema,
  QueryDeclinedError,
  WriteDeclinedError,
  RowWriteBatchSchema,
  RowWriteOpSchema,
  RowWriteOutcomeSchema,
  WriteCapabilitiesSchema,
} from '../src/row-query.js';

// Copied from orbital-rust/crates/orbital-core/tests/baked/pushdown/query-cases.json (the shared push-down fixture); keep in sync.
const FixtureSchema = z.object({
  rows: z.array(EntityRowSchema),
  cases: z.array(
    z.object({
      name: z.string(),
      query: RowQuerySchema,
      expect: z.object({ ids: z.array(z.string()), total: z.number() }),
    }),
  ),
  errorCases: z.array(z.object({ name: z.string(), query: RowQuerySchema, expect: z.object({ error: z.string() }) })),
});
const fixture = FixtureSchema.parse(JSON.parse(readFileSync(join(__dirname, 'fixtures/pushdown/query-cases.json'), 'utf8')));

const WriteFixtureSchema = z.object({
  rows: z.array(EntityRowSchema),
  cases: z.array(
    z.object({
      name: z.string(),
      op: RowWriteOpSchema.optional(),
      batch: RowWriteBatchSchema.optional(),
      expect: z.object({ outcomes: z.array(z.record(z.string(), z.union([z.string(), EntityRowSchema]))), rows: z.array(EntityRowSchema) }),
    }),
  ),
});


describe('schemas', () => {
  it('accepts a nested predicate and rejects an unknown kind', () => {
    const ok: RowPredicate = { kind: 'not', of: { kind: 'any', of: [{ kind: 'const', value: true }] } };
    expect(RowPredicateSchema.parse(ok)).toEqual(ok);
    expect(RowPredicateSchema.safeParse({ kind: 'like', field: 'a' }).success).toBe(false);
  });
  it('rejects a negative offset and a fractional limit', () => {
    expect(RowQuerySchema.safeParse({ offset: -1 }).success).toBe(false);
    expect(RowQuerySchema.safeParse({ limit: 1.5 }).success).toBe(false);
  });
});


describe('QueryDeclinedError', () => {
  it('carries its reason', () => {
    const e = new QueryDeclinedError('window');
    expect(e).toBeInstanceOf(Error);
    expect(e.reason).toBe('window');
    expect(e.name).toBe('QueryDeclinedError');
  });
});

describe('WriteDeclinedError', () => {
  it('carries its reason and is not a QueryDeclinedError', () => {
    const e = new WriteDeclinedError('atomic-batch');
    expect(e).toBeInstanceOf(Error);
    expect(e).not.toBeInstanceOf(QueryDeclinedError);
    expect(e.reason).toBe('atomic-batch');
    expect(e.name).toBe('WriteDeclinedError');
  });
});

describe('row set markers', () => {
  const ref = { entityType: 'Item', ids: ['a'], total: 1, query: {} };
  it('recognises a marker and rejects lookalikes', () => {
    expect(isRowSetMarker({ [ROW_SET_MARKER]: true, ref })).toBe(true);
    expect(isRowSetMarker({ [ROW_SET_MARKER]: true, ref: { entityType: 'Item' } })).toBe(false);
    expect(isRowSetMarker({ [ROW_SET_MARKER]: false, ref })).toBe(false);
    expect(isRowSetMarker(['a'])).toBe(false);
    expect(isRowSetMarker(null)).toBe(false);
  });
});

describe('write and resolve schemas', () => {
  it('accept the recorded ops and outcomes and reject unknown kinds', () => {
    for (const c of writeFixture.cases) {
      if (c.op) expect(RowWriteOpSchema.parse(c.op)).toEqual(c.op);
      if (c.batch) expect(RowWriteBatchSchema.parse(c.batch)).toEqual(c.batch);
      for (const o of c.expect.outcomes.filter((x) => x.kind !== 'failed')) expect(RowWriteOutcomeSchema.parse(o)).toEqual(o);
    }
    expect(RowWriteOpSchema.safeParse({ kind: 'merge', entityType: 'X', data: {} }).success).toBe(false);
    expect(RowWriteOpSchema.safeParse({ kind: 'upsert', entityType: 'X', data: {} }).success).toBe(true);
    expect(RowWriteBatchSchema.safeParse({ ops: [], onFailure: 'continue' }).success).toBe(false);
    expect(WriteCapabilitiesSchema.parse(FULL_WRITE_CAPABILITIES)).toEqual(FULL_WRITE_CAPABILITIES);
  });
});

const writeFixture = WriteFixtureSchema.parse(JSON.parse(readFileSync(join(__dirname, 'fixtures/pushdown/write-cases.json'), 'utf8')));
const byId = (rows: readonly EntityRow[]) => [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
const kindsOnly = (outcomes: RowWriteOutcome[]) => outcomes.map((o) => (o.kind === 'failed' ? { kind: 'failed' } : o));

describe('native rekey contract and unsupported reference writes', () => {
  const rekey = { kind: 'rekey', entityType: 'Task', id: 'a', newId: 'b', guard: { kind: 'const', value: true } };
  const rows: EntityRow[] = [{ id: 'a', title: 'source', createdAt: 'source-time' }, { id: 'b', title: 'destination', createdAt: 'destination-time' }];

  it('accepts a nonempty destination and retains the native capability flag', () => {
    expect(RowWriteOpSchema.parse(rekey)).toEqual(rekey);
    expect(RowWriteBatchSchema.parse({ ops: [rekey], onFailure: 'atomic' })).toEqual({ ops: [rekey], onFailure: 'atomic' });
    expect(WriteCapabilitiesSchema.parse({ ...FULL_WRITE_CAPABILITIES, rekey: true })).toEqual({ ...FULL_WRITE_CAPABILITIES, rekey: true });
    expect(WriteCapabilitiesSchema.parse({ ...FULL_WRITE_CAPABILITIES, rekey: false })).toEqual({ ...FULL_WRITE_CAPABILITIES, rekey: false });
    expect(WriteCapabilitiesSchema.parse(FULL_WRITE_CAPABILITIES)).toEqual(FULL_WRITE_CAPABILITIES);
    expect(FULL_WRITE_CAPABILITIES).not.toHaveProperty('rekey');
  });

  it('rejects missing, empty and non-string destinations', () => {
    for (const newId of [undefined, '', 12, null, [], {}]) {
      expect(RowWriteOpSchema.safeParse({ ...rekey, newId }).success).toBe(false);
    }
  });

});
