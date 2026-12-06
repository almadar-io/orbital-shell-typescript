/**
 * Row-predicate helpers the TS shell keeps. Compiling a `filter` or `@read` to a `RowPredicate` is the kernel's
 * (`compile_predicate`; `kernelEvaluator().readPolicy`); this module holds only the binding-fold result shape the
 * kernel answers.
 */
export type RowBindingScalar = string | number | boolean | null;

export type RowBindingResult =
  | { kind: 'value'; value: RowBindingScalar }
  | { kind: 'list'; values: RowBindingScalar[] }
  | { kind: 'unspecialised'; detail: string }
  | { kind: 'inexpressible'; detail: string };
