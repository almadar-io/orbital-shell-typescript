/**
 * Render-time expression evaluation on the kernel's one evaluator.
 *
 * A render binds many expressions against one context. The helper here takes the whole batch and crosses
 * into the kernel once; a caller with no expression never touches the kernel. The module that loads the
 * kernel installs the evaluator (`KernelEngineProvider`), and there is no other evaluator to fall back on.
 *
 * @packageDocumentation
 */

import { KernelEvalError, kernelEvaluator, toWireValue } from '@almadar/core';
import type { JsonObject, JsonValue, SExpr, WireInput } from '@almadar/core';
import type { EvalContextWire } from '@almadar/core/kernel-wire';

/** The value of each expression against `context`, in one crossing; throws `KernelEvalError` on the first that fails. */
export function evaluateBindings(context: EvalContextWire, expressions: readonly SExpr[]): JsonValue[] {
  if (expressions.length === 0) return [];
  return kernelEvaluator()
    .evaluateMany(context, expressions)
    .map((outcome) => {
      if (outcome.kind === 'error') throw new KernelEvalError(outcome.message);
      return outcome.value;
    });
}

/** A record of values as it crosses into the kernel (`toWireValue` each; an absent key is not sent). */
export function toWireRecord(record: Readonly<Record<string, WireInput>>): JsonObject {
  return Object.fromEntries(
    Object.entries(record)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, toWireValue(value)]),
  );
}
