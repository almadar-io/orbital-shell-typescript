/**
 * fn-form lambda → React render-prop conversion at the render-ui
 * dispatch site, before the pattern lands in `useUISlots`.
 *
 * `.lolo` authors per-row render functions for DataGrid/DataList/Carousel
 * as `["fn", argName, body]`. By converting them to functions here,
 * SlotContent's props match what consumer components expect (children =
 * real function) without depending on a render-time conversion pass.
 *
 * @packageDocumentation
 */

import React from "react";
import { kernelEvaluator, toWireValue, isRenderBindingMarker, type EntityRow, type RenderItemLambda, type WireInput } from "@almadar/core";
import { getPatternRuntimeDefinition, type AnyPatternConfig, type PatternPropDef, type PatternPropTypeSchema } from "@almadar/core/patterns";
import type { SlotProps, SlotPropValue } from "../hooks/useUISlots";
import { createLogger } from '@almadar/logger';
// A live ESM binding: SlotContentRenderer is read only when a lambda renders, so the import cycle never touches it during module init.
import { SlotContentRenderer } from "../components/core/organisms/UISlotRenderer";

const lambdaLog = createLogger("almadar:ui:fn-form-lambda");

export type PropSchemaNode = PatternPropDef | PatternPropTypeSchema;
export type PropSchemaMap = Record<string, PropSchemaNode | undefined>;

export function patternPropsSchema(patternType: SlotPropValue): PropSchemaMap | undefined {
  return typeof patternType === "string" ? getPatternRuntimeDefinition(patternType)?.propsSchema : undefined;
}

// The registry types render props `function` and evaluable members (e.g. an
// action item's `when`) `sexpr`; only the former compile to render functions.
function isDeclaredSExpr(def: PropSchemaNode | undefined): boolean {
  return def?.types?.includes("sexpr") ?? false;
}

export function isFnFormLambda(value: SlotPropValue): value is RenderItemLambda {
  if (!Array.isArray(value)) return false;
  // After the runtime array guard, view it as a homogeneous prop-value list so
  // `[1]` types as `SlotPropValue`. (Indexing the narrowed `RenderItemLambda`
  // tuple types `[1]` as `string`, collapsing the grouped-array branch to
  // `never`.)
  const arr = value as ReadonlyArray<SlotPropValue>;
  if (arr.length !== 3 || arr[0] !== "fn" || arr[2] === null || typeof arr[2] !== "object") {
    return false;
  }
  // Single-param shorthand (`["fn","item",body]`) OR the grouped multi-param
  // form (`["fn",["item","index"],body]`) the compiler now canonicalizes to.
  const params = arr[1];
  return (
    typeof params === "string" ||
    (Array.isArray(params) && params.length > 0 && params.every((p) => typeof p === "string"))
  );
}

/** Lambda param names: `["fn","item",b]` → `["item"]`;
 *  `["fn",["item","index"],b]` → `["item","index"]`. */
function fnFormParams(value: ReadonlyArray<SlotPropValue>): string[] {
  const p = value[1];
  if (typeof p === "string") return [p];
  if (Array.isArray(p)) return p.filter((x): x is string => typeof x === "string");
  return [];
}

/** The lambda body for one row, painted by the kernel; throws when a row expression fails. */
export function resolveLambdaBindings(
  body: SlotPropValue,
  params: readonly string[],
  item: EntityRow,
  index: number,
): SlotPropValue {
  return kernelEvaluator().rowTemplate(toWireValue(["fn", [...params], body] as WireInput), toWireValue(item), index);
}

function makeLambdaFn(
  params: readonly string[],
  lambdaBody: AnyPatternConfig,
  callerKey: string,
): (item: EntityRow, index: number) => React.ReactNode {
  return (item, index) => {
    const resolvedBody = resolveLambdaBindings(lambdaBody as SlotPropValue, params, item, index);
    if (
      resolvedBody === null ||
      typeof resolvedBody !== "object" ||
      Array.isArray(resolvedBody) ||
      typeof resolvedBody === "function" ||
      React.isValidElement(resolvedBody) ||
      resolvedBody instanceof Date
    ) {
      return null;
    }
    const record = resolvedBody as Record<string, SlotPropValue>;
    if (typeof record.type !== "string") {
      return null;
    }
    const rawChildProps: SlotProps = {};
    for (const [k, v] of Object.entries(record)) {
      if (k !== "type") rawChildProps[k] = v;
    }
    // Nested fn-form lambdas (e.g. a `data-list` inside this lambda's body
    // with its OWN `renderItem`) must be compiled here, not deferred — the
    // top-level `convertFnFormLambdasInProps` call only runs once at the
    // render-ui dispatch site and cannot see inside per-row lambda bodies.
    // Without this, the inner data-list receives a raw `["fn", ...]` array
    // and falls back to fields-based rendering with no fields, silently
    // dropping the children.
    const childProps = convertObjectProps(rawChildProps, patternPropsSchema(record.type));
    const childContent = {
      id: `lambda-${callerKey}-${index}`,
      pattern: record.type,
      props: childProps,
      priority: 0,
    };
    return React.createElement(SlotContentRenderer, { content: childContent, onDismiss: () => undefined });
  };
}

// Recursively walks pattern trees so nested `renderItem` lambdas (e.g.
// `stack > data-grid > renderItem`) get converted, not just top-level
// props. Identity-preserving when nothing converts so memoised consumers
// downstream don't re-render needlessly.
function convertNode(node: SlotPropValue, callerKey: string, def?: PropSchemaNode): SlotPropValue {
  if (node === null || node === undefined) return node;
  // A `$renderBinding` marker's `expression` is one S-expr evaluated whole at
  // render time — descending into it would compile its `fn` nodes into
  // render-props and corrupt the expression the evaluator later runs.
  if (isRenderBindingMarker(node)) return node;
  if (Array.isArray(node)) {
    if (isFnFormLambda(node)) {
      const arr = node as ReadonlyArray<SlotPropValue>;
      return makeLambdaFn(fnFormParams(arr), arr[2] as AnyPatternConfig, callerKey);
    }
    const arr = node as ReadonlyArray<SlotPropValue>;
    let anyChanged = false;
    const mapped: SlotPropValue[] = arr.map((item, i) => {
      const next = convertNode(item, `${callerKey}[${i}]`, def?.items);
      if (next !== item) anyChanged = true;
      return next;
    });
    return anyChanged ? mapped : node;
  }
  if (typeof node === "object" && !React.isValidElement(node) && !(node instanceof Date)) {
    if (isDeclaredSExpr(def?.mapValue)) return node;
    return convertObjectProps(node as SlotProps, def?.properties);
  }
  return node;
}

function convertObjectProps(props: SlotProps, inherited?: PropSchemaMap): SlotProps {
  let convertedAny = false;
  const out: Record<string, SlotPropValue> = {};
  const schema = patternPropsSchema(props.type) ?? inherited;
  for (const [key, value] of Object.entries(props)) {
    const def = schema?.[key];
    if (isDeclaredSExpr(def)) {
      out[key] = value;
      continue;
    }
    if (isFnFormLambda(value)) {
      convertedAny = true;
      const arr = value as ReadonlyArray<SlotPropValue>;
      const compiled = makeLambdaFn(fnFormParams(arr), arr[2] as AnyPatternConfig, key);
      // `renderItem` is the schema-level alias: most consumers (DataGrid/DataList/
      // Carousel) read the per-row render via React `children`, but some
      // (RepeatableFormSection) read `renderItem` directly — set BOTH so either
      // reader gets the callable (else the latter throws "renderItem is not a function").
      out[key] = compiled;
      if (key === "renderItem") out.children = compiled;
      lambdaLog.debug(`convert key=${key}${key === "renderItem" ? " (+children)" : ""}`);
      continue;
    }
    const next = convertNode(value, key, def);
    if (next !== value) convertedAny = true;
    out[key] = next;
  }
  return convertedAny ? out : props;
}

/** Compile the fn-form lambdas inside one evaluated value (a marker's resolved output) the way the dispatch-site pass compiles authored props. */
export function convertFnFormLambdasInValue(value: SlotPropValue, def: PropSchemaNode | undefined, callerKey: string): SlotPropValue {
  return isDeclaredSExpr(def) ? value : convertNode(value, callerKey, def);
}

/**
 * Walk a pattern's props (and recursively their nested children),
 * converting every fn-form lambda value into a React render-prop
 * function. Pure on inputs without lambdas: returns the props object
 * unchanged by reference.
 */
export function convertFnFormLambdasInProps(props: SlotProps | string, patternType?: string): SlotProps | string {
  // Route through the node-level converter: a bare-string slot payload
  // (`(render-ui main "@trait.X")`) is not a props object and must pass
  // through untouched — convertObjectProps would explode it into chars.
  if (props === null || typeof props !== 'object') return props;
  return convertObjectProps(props, patternType !== undefined ? patternPropsSchema(patternType) : undefined);
}
