/**
 * The wire schemas of `RowPredicate` / `RowQuery` / row writes and the store capability declarations. Their
 * semantics are the kernel's (`row_query`): the shell evaluates no predicate and runs no write itself.
 */
import { z } from 'zod';
import { EntityRowSchema, FieldValueSchema } from './types/entity.js';
import type {
  QueryCapabilities,
  RowIdPage,
  RowPredicate,
  RowQuery,
  RowQueryPage,
  RowWriteBatch,
  RowWriteOp,
  RowWriteOutcome,
  WriteCapabilities,
  RowCommit,
} from './service-types.js';

const CompareOpSchema = z.enum(['==', '!=', '<', '<=', '>', '>=']);

export const RowPredicateSchema: z.ZodType<RowPredicate> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('compare'), field: z.string(), op: CompareOpSchema, value: FieldValueSchema }),
    z.object({ kind: z.literal('member'), field: z.string(), values: z.array(FieldValueSchema) }),
    z.object({ kind: z.literal('hasElement'), field: z.string(), value: FieldValueSchema }),
    z.object({ kind: z.literal('contains'), field: z.string(), text: z.string(), caseSensitive: z.boolean() }),
    z.object({ kind: z.literal('isNull'), field: z.string(), isNull: z.boolean() }),
    z.object({ kind: z.literal('all'), of: z.array(RowPredicateSchema) }),
    z.object({ kind: z.literal('any'), of: z.array(RowPredicateSchema) }),
    z.object({ kind: z.literal('not'), of: RowPredicateSchema }),
    z.object({ kind: z.literal('const'), value: z.boolean() }),
  ]),
);

export const RowQuerySchema: z.ZodType<RowQuery> = z.object({
  policy: RowPredicateSchema.optional(),
  filter: RowPredicateSchema.optional(),
  order: z.object({ field: z.string(), direction: z.enum(['asc', 'desc']) }).optional(),
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().nonnegative().optional(),
  total: z.enum(['exact', 'none']).optional(),
  nearest: z.object({ field: z.string(), vector: z.array(z.number()), k: z.number().int().positive() }).optional(),
});

export const RowIdPageSchema: z.ZodType<RowIdPage> = z.object({
  ids: z.array(z.string()),
  total: z.number().int().nonnegative(),
});

export const RowWriteOpSchema: z.ZodType<RowWriteOp> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('create'), entityType: z.string(), data: EntityRowSchema }),
  z.object({ kind: z.literal('upsert'), entityType: z.string(), data: EntityRowSchema }),
  z.object({ kind: z.literal('update'), entityType: z.string(), id: z.string(), data: EntityRowSchema, guard: RowPredicateSchema.optional() }),
  z.object({ kind: z.literal('delete'), entityType: z.string(), id: z.string(), guard: RowPredicateSchema.optional() }),
  z.object({ kind: z.literal('rekey'), entityType: z.string(), id: z.string(), newId: z.string().min(1), guard: RowPredicateSchema.optional() }),
]);

export const RowWriteOutcomeSchema: z.ZodType<RowWriteOutcome> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('created'), row: EntityRowSchema }),
  z.object({ kind: z.literal('updated'), row: EntityRowSchema, before: EntityRowSchema.optional() }),
  z.object({ kind: z.literal('deleted'), before: EntityRowSchema.optional() }),
  z.object({ kind: z.literal('not-found') }),
  z.object({ kind: z.literal('duplicate-id') }),
  z.object({ kind: z.literal('refused') }),
  z.object({ kind: z.literal('failed'), message: z.string() }),
  z.object({ kind: z.literal('rolled-back') }),
]);

export const RowWriteBatchSchema: z.ZodType<RowWriteBatch> = z.object({
  ops: z.array(RowWriteOpSchema),
  onFailure: z.enum(['atomic', 'stop']),
});

const LeafKindSchema = z.enum(['compare', 'member', 'hasElement', 'contains', 'isNull']);
const CombinatorSchema = z.enum(['all', 'any', 'not']);
const RowOperatorSchema = z.enum(['==', '!=', '<', '<=', '>', '>=', 'member', 'hasElement', 'contains']);
const RowValueKindSchema = z.enum(['string', 'number', 'boolean', 'date', 'null']);

export const RowCommitSchema: z.ZodType<RowCommit> = z.object({
  entityType: z.string(),
  id: z.string(),
  expected: EntityRowSchema.nullable(),
  write: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('keep') }),
    z.object({ kind: z.literal('put'), row: EntityRowSchema }),
    z.object({ kind: z.literal('delete') }),
  ]),
});

export const QueryCapabilitiesSchema: z.ZodType<QueryCapabilities> = z.object({
  leaves: z.array(LeafKindSchema),
  combinators: z.array(CombinatorSchema),
  compareOps: z.array(CompareOpSchema),
  operatorValueKinds: z.array(z.object({ operator: RowOperatorSchema, valueKinds: z.array(RowValueKindSchema) })).optional(),
  orderableFields: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('every-field') }),
    z.object({ kind: z.literal('listed'), fields: z.array(z.string()) }),
  ]),
  window: z.boolean(),
  exactTotal: z.boolean(),
  idsOnly: z.boolean().optional(),
  nearest: z.boolean().optional(),
  memberLimit: z.number().int().positive().optional(),
});

export const WriteCapabilitiesSchema: z.ZodType<WriteCapabilities> = z.object({
  guards: z.object({ leaves: z.array(LeafKindSchema), combinators: z.array(CombinatorSchema), compareOps: z.array(CompareOpSchema) }),
  conditional: z.boolean(),
  returnsRow: z.boolean(),
  stopRuns: z.boolean(),
  atomicBatch: z.boolean(),
  rekey: z.boolean().optional(),
  commitRows: z.boolean().optional(),
  serialWrites: z.boolean().optional(),
});

export const RowQueryPageSchema: z.ZodType<RowQueryPage> = z.object({
  rows: z.array(EntityRowSchema),
  total: z.number().int().nonnegative(),
});

/** Capabilities of a store that runs every query form, vector search included; a store that cannot rank by similarity overrides `nearest: false`. */
const FULL_QUERY_CAPABILITIES: QueryCapabilities = {
  leaves: ['compare', 'member', 'hasElement', 'contains', 'isNull'],
  combinators: ['all', 'any', 'not'],
  compareOps: ['==', '!=', '<', '<=', '>', '>='],
  orderableFields: { kind: 'every-field' },
  window: true,
  exactTotal: true,
  nearest: true,
};

/** Capabilities for conditional writes, ordered runs and transactional batches; rekey requires an explicit declaration. */
export const FULL_WRITE_CAPABILITIES: WriteCapabilities = {
  guards: { leaves: FULL_QUERY_CAPABILITIES.leaves, combinators: FULL_QUERY_CAPABILITIES.combinators, compareOps: FULL_QUERY_CAPABILITIES.compareOps },
  conditional: true,
  returnsRow: true,
  stopRuns: true,
  atomicBatch: true,
};

export type QueryUnsupportedReason =
  | 'leaf-unsupported'
  | 'combinator-unsupported'
  | 'value-kind-unsupported'
  | 'order-field'
  | 'window'
  | 'exact-total'
  | 'nearest';

export type QueryDeclinedReason = QueryUnsupportedReason | 'ids-only';

/** What a store throws when it declines a pushed-down query it cannot run; nothing was read. */
export class QueryDeclinedError extends Error {
  readonly reason: QueryDeclinedReason;

  constructor(reason: QueryDeclinedReason, message?: string) {
    super(message ?? `query declined: ${reason}`);
    this.name = 'QueryDeclinedError';
    this.reason = reason;
  }
}

export type WriteDeclinedReason = 'atomic-batch' | 'no-transaction' | 'guard-value-kind';

/** What a store throws when it declines a pushed-down write shape it did not declare; nothing was written. */
export class WriteDeclinedError extends Error {
  readonly reason: WriteDeclinedReason;

  constructor(reason: WriteDeclinedReason, message?: string) {
    super(message ?? `write declined: ${reason}`);
    this.name = 'WriteDeclinedError';
    this.reason = reason;
  }
}
