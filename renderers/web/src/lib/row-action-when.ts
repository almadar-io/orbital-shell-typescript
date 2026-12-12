/**
 * Per-row verdicts on a list action item: its `when`, its `payload` and its `navigatesTo`.
 *
 * `.lolo` authors them on the action item itself:
 *
 * ```lolo
 * itemActions: [{ event: EDIT, label: Edit, when: (fn row (= (object/get @row ownerId) @user.id)) }]
 * ```
 *
 * The kernel decides each one (`client::helpers::row_action_*`, through `kernelEvaluator()`); this module only
 * marshals the viewer and the row. A failing or non-boolean `when` hides the action, a payload or destination the
 * kernel refuses throws, so a click never sends a payload or route the program did not declare. A `when` or
 * `payload` delivered as a compiled closure is the compiled shell's own lowering of the same lambda and is called.
 *
 * @packageDocumentation
 */

import type { EntityRow, EventPayload, JsonValue, RowActionBindingsWire, SExpr, TraitConfig, UserContext } from '@almadar/core';
import { kernelEvaluator, toWireValue } from '@almadar/core';
import { createLogger } from '@almadar/logger';

const whenLog = createLogger('almadar:ui:row-action-when');

/** The declared action-item member that carries the row condition. */
export const ACTION_WHEN_KEY = 'when';

/** What an action item's `when` holds: the authored `(fn row …)` S-expression, or the compiled shell's closure. */
export type RowActionCondition = SExpr | ((row: EntityRow) => boolean);

/** What an action item's `payload` holds: the authored `(fn row { key: <expr> })` S-expression, or the compiled shell's closure. */
export type RowActionPayload = SExpr | ((row: EntityRow) => EventPayload);

/** A literal route or an authored `(fn row <string>)` expression. */
export type RowActionRoute = SExpr;

/** An action item that may carry a per-row condition and a declared payload. */
export interface RowConditionalAction {
  readonly when?: RowActionCondition;
  readonly payload?: RowActionPayload;
}

/** What a lambda may read besides `@row`: the viewer, and host-supplied `@entity` / `@config`. */
export interface RowActionBindings {
  /** The signed-in viewer; null/absent binds `@user` as the anonymous viewer. */
  readonly user?: UserContext | null;
  readonly entity?: EntityRow;
  readonly config?: TraitConfig;
}

function wireBindings(bindings: RowActionBindings): RowActionBindingsWire {
  return {
    ...(bindings.user ? { user: toWireValue(bindings.user) } : {}),
    ...(bindings.entity !== undefined ? { entity: toWireValue(bindings.entity) } : {}),
    ...(bindings.config !== undefined ? { config: toWireValue(bindings.config) } : {}),
  };
}

function authored(action: RowConditionalAction, key: 'when' | 'payload'): JsonValue {
  const value = action[key];
  return value === undefined || typeof value === 'function' ? {} : { [key]: value };
}

/** A declared payload the kernel refused: the click sends nothing, and says why. */
export class RowActionPayloadError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`row action payload cannot be built: ${reason}`);
    this.name = 'RowActionPayloadError';
    this.reason = reason;
  }
}

/** The event payload `action` sends for `row`: `{ id, row }` plus every key its declared `payload` computes; throws `RowActionPayloadError` when the kernel refuses it. */
export function rowActionPayload<A extends RowConditionalAction>(
  action: A,
  row: EntityRow,
  bindings: RowActionBindings,
): EventPayload {
  const declared = action.payload;
  if (typeof declared === 'function') {
    return { ...(row.id !== undefined ? { id: row.id } : {}), row, ...declared(row) };
  }
  const outcome = kernelEvaluator().rowActionPayload(authored(action, 'payload'), toWireValue(row), wireBindings(bindings));
  if (outcome.kind === 'error') throw new RowActionPayloadError(outcome.message);
  return outcome.value;
}

/** A declared destination that is malformed, not a string, or threw: the click cannot navigate, and says why. */
export class RowActionRouteError extends Error {
  readonly route: RowActionRoute;
  readonly reason: string;

  constructor(route: RowActionRoute, reason: string) {
    super(`row action route ${JSON.stringify(route)} cannot be resolved: ${reason}`);
    this.name = 'RowActionRouteError';
    this.route = route;
    this.reason = reason;
  }
}

/** Resolve a declared destination against the row and viewer; throws `RowActionRouteError` when the kernel refuses it. */
export function rowActionRoute(
  destination: RowActionRoute,
  row: EntityRow,
  bindings: RowActionBindings,
): string {
  const outcome = kernelEvaluator().rowActionRoute(destination, toWireValue(row), wireBindings(bindings));
  if (outcome.kind === 'error') throw new RowActionRouteError(destination, outcome.message);
  return outcome.value;
}

function closureShows(when: (row: EntityRow) => boolean, row: EntityRow): boolean {
  try {
    return when(row) === true;
  } catch (error) {
    whenLog.warn('when-threw', { message: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** Is `action` drawn for `row`? The kernel's verdict on its `when`; an action with none is always drawn. */
export function isActionShownForRow(
  action: RowConditionalAction,
  row: EntityRow,
  bindings: RowActionBindings,
): boolean {
  return actionsShownForRow([action], row, bindings).length === 1;
}

/**
 * The subset of `actions` drawn for `row`, in order, in one kernel crossing. Returns the SAME array when no action
 * carries a `when`, so memoised consumers keep their identity.
 */
export function actionsShownForRow<A extends RowConditionalAction>(
  actions: readonly A[],
  row: EntityRow,
  bindings: RowActionBindings,
): readonly A[] {
  if (!actions.some((a) => a.when !== undefined)) return actions;
  const authoredWhens = actions.map((a) => authored(a, 'when'));
  const verdicts = kernelEvaluator().rowActionsShown(authoredWhens, toWireValue(row), wireBindings(bindings));
  return actions.filter((a, i) => (typeof a.when === 'function' ? closureShows(a.when, row) : verdicts[i] === true));
}
