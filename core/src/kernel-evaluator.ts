/**
 * The kernel's evaluator as a typed host operation.
 *
 * `@almadar/kernel` (wasm) and the native add-on export the one Rust evaluator and the one row-access
 * owner as functions over JSON strings. This module is their typed face: it marshals the wire types
 * `orbital-core` generates (`kernel-wire`) so a host never writes a JSON call itself and never carries an
 * evaluator of its own. A render hands its binding context once and every expression it binds in one
 * `evaluateMany` crossing.
 *
 * The module that loads the kernel installs it once (`installKernelEvaluator`); a caller that evaluates
 * before that gets a typed error, never a second evaluator.
 *
 * @packageDocumentation
 */

import type {
  EvalContextWire,
  EvalOutcomeWire,
  EvalTracedWire,
  GuardOutcomeWire,
  EventWire,
  FailureKind,
  FormOutcomesWire,
  FormRulesWire,
  FormValuesWire,
  HostAskRouteWire,
  KvCheckWire,
  KvEntryWire,
  LoloToken,
  LoloTokenKind,
  RefusalWire,
} from './generated/kernel-wire';
import type { Trait } from './types/trait';
import {
  decodeEvalOutcomeWire,
  decodeEvalTracedWire,
  decodeEventWire,
  decodeFormOutcomesWire,
  decodeGuardOutcomeWire,
  decodeHostAskRouteWire,
  decodeKvCheckWire,
  decodeKvEntryWire,
  decodeLoloToken,
  decodeRefusalWire,
  decodeRowActionOutcomeWire,
} from './generated/kernel-wire';
import type { VocabularyPack } from './i18n/index';
import { isJsonArray, isJsonObject } from './types/json';
import { setOwn } from './types/own-key';
import type { EntityRow, EventPayload, HostAskCompletion, JsonObject, JsonValue, OrbitalSchema, SExpr } from './types/index';

export type { EventWire, HostAskRouteWire, KvCheckWire, KvEntryWire, LoloToken, LoloTokenKind };

/** A client host's raw answer to a kernel ask: the success payload, the error and its kind, the op the host has no action for, or a dismissal of an op that declares cancelled. */
export type HostAskOutcomeWire = { ok: JsonObject } | { error: string; kind: string } | { unprovided: string } | { cancelled: true };

/** A host-ask outcome the kernel itself reached: the shape a relayed answer takes. */
export type KernelAskOutcomeWire = { ok: JsonObject } | { error: string; kind: FailureKind } | { unprovided: string } | { cancelled: true };

/** The evaluation functions `@almadar/kernel` (wasm) and the native add-on export, over JSON strings. */
export interface KernelEvaluatorExports {
  evaluateMany(contextJson: string, expressionsJson: string): string;
  resolveValues(contextJson: string, valuesJson: string): string;
  evaluateGuards(contextJson: string, guardsJson: string): string;
  evaluateTraced(contextJson: string, expressionJson: string): string;
  mapListenPayload(mappingJson: string, payloadJson: string): string;
  bestPathMatch(route: string, patternsJson: string): string | undefined;
  routeParams(pattern: string, route: string): string;
  hostAskRoute(completionJson: string, outcomeJson: string): string | undefined;
  localeOfPath(path: string, localesJson: string, viewer?: string): string | undefined;
  readPickedFile(argsJson: string): string;
  formOutcomes(rulesJson: string, valuesJson: string): string;
  kvCheckRequest(op: string, argsJson: string): string;
  lexLolo(source: string): string;
  localizeLolo(source: string, lang: string): string;
  localizeMap(lang: string): string;
  localizeOrb(valueJson: string, lang: string): string;
  kvOrderScan(entriesJson: string, prefix: string, limit?: number): string;
  rowTemplate(lambdaJson: string, rowJson: string, index: number): string;
  rowActionsShown(actionsJson: string, rowJson: string, bindingsJson: string): string;
  rowActionPayload(actionJson: string, rowJson: string, bindingsJson: string): string;
  rowActionRoute(destinationJson: string, rowJson: string, bindingsJson: string): string;
  eventWires(schemaJson: string): string;
  embeddedTraitRefs(traitsJson: string): string;
  validatePacks(packsJson: string): void;
  refusalOfAnswer(status: number, body: string): string;
  fxHash01(seed: string, salt: number): number;
  skinWorldMatrices(bonesJson: string, poseJson: string): string;
  skinVertices(meshJson: string, bindJson: string, currentJson: string): string;
  skinComposeAffine(aJson: string, bJson: string): string;
  skinInvertAffine(matrixJson: string, bone: number): string;
  skinApplyAffine(matrixJson: string, x: number, y: number): string;
  skinTriangleAffine(srcJson: string, dstJson: string): string;
  skinVertexBounds(pointsJson: string): string;
}

/** An expression the kernel's evaluator rejected. */
export class KernelEvalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KernelEvalError';
  }
}

/** A caller evaluated before the module that loads the kernel installed its evaluator. */
export class KernelEvaluatorNotInstalledError extends Error {
  constructor() {
    super('the kernel evaluator is not installed: load @almadar/kernel and call installKernelEvaluator before evaluating');
    this.name = 'KernelEvaluatorNotInstalledError';
  }
}

export interface KernelEvaluator {
  /** Every expression of one render against one context, in one crossing; a failing expression is its own outcome. */
  evaluateMany(context: EvalContextWire, expressions: readonly SExpr[]): EvalOutcomeWire[];
  /** Every prop value of one render resolved in one crossing: each binding (embedded in a string or at any depth) and each operator call. */
  resolveValues(context: EvalContextWire, values: readonly JsonValue[]): EvalOutcomeWire[];
  /** One expression's value; throws `KernelEvalError` with the evaluator's message when it fails. */
  evaluate(context: EvalContextWire, expression: SExpr): JsonValue;
  /** Every guard of one render against one context, in one crossing, by the kernel's truthiness. */
  evaluateGuards(context: EvalContextWire, guards: readonly SExpr[]): GuardOutcomeWire[];
  evaluateGuard(context: EvalContextWire, guard: SExpr): GuardOutcomeWire;
  /** One expression with every node's entry, value and exit by structural path. */
  evaluateTraced(context: EvalContextWire, expression: SExpr): EvalTracedWire;
  /** A listen route's `with { field: <expr> }` mapping applied to the source payload, in one crossing. */
  mapListenPayload(mapping: Readonly<Record<string, SExpr>>, payload: EventPayload): EventPayload;
  /** The pattern `route` resolves to among `patterns` (EXEC-ENDPOINT-3): the most specific match, the first declared on a tie; `null` when none matches. A query or fragment is ignored. */
  bestPathMatch(route: string, patterns: readonly string[]): string | null;
  /** The `:param` values `route` gives `pattern`, raw and never decoded; `null` when it does not match. */
  routeParams(pattern: string, route: string): Record<string, string> | null;
  /** The route event a client host's raw answer fires on the ask's completion, worded by the kernel (`unprovided` included); `null` when the ask declared no route for that outcome. */
  hostAskRoute(completion: HostAskCompletion, outcome: HostAskOutcomeWire): HostAskRouteWire | null;
  /** `browser/read-file`: the kernel's own reading of a picked file value. */
  readPickedFile(args: readonly JsonValue[]): KernelAskOutcomeWire;
  /** A form's declared rules answered over the values it holds now (EXEC-RENDER-10); throws when a rule fails. */
  formOutcomes(rules: FormRulesWire, values: FormValuesWire): FormOutcomesWire;
  /** The declared locale `path` renders under: the one its first segment names, else the viewer's when declared, else the first declared; `null` with no locales. */
  localeOfPath(path: string, locales: readonly string[], viewer?: string): string | null;
  /** The tokens of a `.lolo` source (never fails); byte offsets into the source. */
  lexLolo(source: string): LoloToken[];
  /** An English `.lolo` source rendered in `lang`, formatting preserved. The language pack must be installed in the kernel. */
  localizeLolo(source: string, lang: string): string;
  /** The English to native word map of `lang`. */
  localizeMap(lang: string): ReadonlyMap<string, string>;
  /** An English `.orb` document rendered in `lang`. */
  localizeOrb(value: JsonValue, lang: string): JsonValue;
  /** A `kv/` ask checked by the kernel's own rules: what store, grant mode and action it names, or why it is `invalid`. */
  kvCheckRequest(op: string, args: readonly JsonValue[]): KvCheckWire;
  /** The entries a kv scan returns: under `prefix`, in UTF-8 byte order of the key, cut to `limit`. */
  kvOrderScan(entries: readonly KvEntryWire[], prefix: string, limit: number | null): KvEntryWire[];
  /** A `renderItem` lambda's body for `row` at `index`, with `$renderBinding` markers for what render time resolves. */
  rowTemplate(lambda: JsonValue, row: JsonValue, index: number): JsonValue;
  /** Whether each row action is drawn for `row` (its `when`), in order; a failing or non-boolean `when` hides it. */
  rowActionsShown(actions: readonly JsonValue[], row: JsonValue, bindings: RowActionBindingsWire): boolean[];
  /** The event payload `action` sends for `row`: `{ id, row }` plus its declared `payload`, or why it cannot be built. */
  rowActionPayload(action: JsonValue, row: JsonValue, bindings: RowActionBindingsWire): RowActionOutcomeWire<EventPayload>;
  /** The route a declared destination resolves to for `row`, or why it does not. */
  rowActionRoute(destination: JsonValue, row: JsonValue, bindings: RowActionBindingsWire): RowActionOutcomeWire<string>;
  /** Every emitter-to-listener delivery between two different traits of the program, in schema order, by the source rule the kernel delivers by. */
  eventWires(schema: OrbitalSchema): EventWire[];
  /** The traits each of `traits` embeds (`@trait.<Name>` in its config or state machine), itself excluded: one list per trait, in order. */
  embeddedTraitRefs(traits: readonly Trait[]): string[][];
  /** The kernel's verdict on a set of language packs: returns when every pack loads, else throws the refusal naming each pack, section and word. */
  validatePacks(packs: readonly LanguagePackWire[]): void;
  /** A host's refused answer as the kernel reads it (EXEC-DIST-9): whether it ends the session, and the host's text. */
  refusalOfAnswer(status: number, body: string): RefusalWire;
  fxHash01(seed: string, salt: number): number;
  skinWorldMatrices(bonesJson: string, poseJson: string): string;
  skinVertices(meshJson: string, bindJson: string, currentJson: string): string;
  skinComposeAffine(aJson: string, bJson: string): string;
  skinInvertAffine(matrixJson: string, bone: number): string;
  skinApplyAffine(matrixJson: string, x: number, y: number): string;
  skinTriangleAffine(srcJson: string, dstJson: string): string;
  skinVertexBounds(pointsJson: string): string;
}

/** What a row action's lambda may read besides its row; an absent `user` is the anonymous viewer. */
export interface RowActionBindingsWire {
  user?: JsonValue;
  entity?: JsonValue;
  config?: JsonValue;
}

/** The kernel's answer for one row action: its value, or the evaluator's message. */
export type RowActionOutcomeWire<T> = { kind: 'value'; value: T } | { kind: 'error'; message: string };

/** One language pack as the kernel's pack check reads it: a label for the refusal and the pack's vocabulary. */
export interface LanguagePackWire {
  package: string;
  definition: VocabularyPack;
}

function wireMiss(at: string, want: string): never {
  throw new Error(`kernel wire: ${at}: expected ${want}`);
}

function answerList<T>(json: string, at: string, decode: (value: JsonValue, at: string) => T): T[] {
  const answer: JsonValue = JSON.parse(json);
  if (!isJsonArray(answer)) return wireMiss(at, 'an array');
  return answer.map((item, index) => decode(item, `${at}[${index}]`));
}

function answerObject(value: JsonValue, at: string): JsonObject {
  return isJsonObject(value) ? value : wireMiss(at, 'an object');
}

function answerBoolean(value: JsonValue, at: string): boolean {
  return typeof value === 'boolean' ? value : wireMiss(at, 'a boolean');
}

function answerString(value: JsonValue, at: string): string {
  return typeof value === 'string' ? value : wireMiss(at, 'a string');
}

function answerStringList(value: JsonValue, at: string): string[] {
  if (!isJsonArray(value)) return wireMiss(at, 'an array');
  return value.map((item, index) => answerString(item, `${at}[${index}]`));
}

function answerStrings(value: JsonValue, at: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(answerObject(value, at)).map(([key, item]) => [key, answerString(item, `${at}.${key}`)]),
  );
}

const FAILURE_KINDS: { readonly [K in FailureKind]: K } = {
  unavailable: 'unavailable', io: 'io', crashed: 'crashed', failed: 'failed', denied: 'denied',
  cancelled: 'cancelled', invalid: 'invalid', 'not-found': 'not-found', timeout: 'timeout', ended: 'ended',
};

function answerAskOutcome(value: JsonValue, at: string): KernelAskOutcomeWire {
  const answer = answerObject(value, at);
  if (answer.ok !== undefined) return { ok: answerObject(answer.ok, `${at}.ok`) };
  if (answer.unprovided !== undefined) return { unprovided: answerString(answer.unprovided, `${at}.unprovided`) };
  if (answer.cancelled === true) return { cancelled: true };
  const kind = Object.values(FAILURE_KINDS).find((known) => known === answer.kind);
  if (kind === undefined) return wireMiss(`${at}.kind`, 'a failure kind');
  return { error: answerString(answer.error, `${at}.error`), kind };
}

export function createKernelEvaluator(kernel: KernelEvaluatorExports): KernelEvaluator {
  const evaluateMany = (context: EvalContextWire, expressions: readonly SExpr[]): EvalOutcomeWire[] => {
    if (expressions.length === 0) return [];
    return answerList(kernel.evaluateMany(JSON.stringify(context), JSON.stringify(expressions)), 'evaluateMany', (item) => decodeEvalOutcomeWire(item));
  };
  const evaluateGuards = (context: EvalContextWire, guards: readonly SExpr[]): GuardOutcomeWire[] => {
    if (guards.length === 0) return [];
    return answerList(kernel.evaluateGuards(JSON.stringify(context), JSON.stringify(guards)), 'evaluateGuards', (item) => decodeGuardOutcomeWire(item));
  };
  return {
    evaluateMany,
    resolveValues(context, values) {
      if (values.length === 0) return [];
      return answerList(kernel.resolveValues(JSON.stringify(context), JSON.stringify(values)), 'resolveValues', (item) => decodeEvalOutcomeWire(item));
    },
    evaluate(context, expression) {
      const outcome = evaluateMany(context, [expression])[0];
      if (outcome.kind === 'error') throw new KernelEvalError(outcome.message);
      return outcome.value;
    },
    evaluateGuards,
    evaluateGuard(context, guard) {
      return evaluateGuards(context, [guard])[0];
    },
    evaluateTraced(context, expression) {
      return decodeEvalTracedWire(JSON.parse(kernel.evaluateTraced(JSON.stringify(context), JSON.stringify(expression))));
    },
    mapListenPayload(mapping, payload) {
      return answerObject(JSON.parse(kernel.mapListenPayload(JSON.stringify(mapping), JSON.stringify(payload))), 'mapListenPayload');
    },
    bestPathMatch(route, patterns) {
      return kernel.bestPathMatch(route, JSON.stringify(patterns)) ?? null;
    },
    routeParams(pattern, route) {
      const params: JsonValue = JSON.parse(kernel.routeParams(pattern, route));
      return params === null ? null : answerStrings(params, 'routeParams');
    },
    hostAskRoute(completion, outcome) {
      const route = kernel.hostAskRoute(JSON.stringify(completion), JSON.stringify(outcome));
      return route === undefined ? null : decodeHostAskRouteWire(JSON.parse(route));
    },
    readPickedFile(args) {
      return answerAskOutcome(JSON.parse(kernel.readPickedFile(JSON.stringify(args))), 'readPickedFile');
    },
    formOutcomes(rules, values) {
      return decodeFormOutcomesWire(JSON.parse(kernel.formOutcomes(JSON.stringify(rules), JSON.stringify(values))));
    },
    localeOfPath(path, locales, viewer) {
      return kernel.localeOfPath(path, JSON.stringify(locales), viewer) ?? null;
    },
    lexLolo(source) {
      return answerList(kernel.lexLolo(source), 'lexLolo', (item) => decodeLoloToken(item));
    },
    localizeLolo(source, lang) {
      return kernel.localizeLolo(source, lang);
    },
    localizeMap(lang) {
      return new Map(Object.entries(answerStrings(JSON.parse(kernel.localizeMap(lang)), 'localizeMap')));
    },
    localizeOrb(value, lang) {
      return JSON.parse(kernel.localizeOrb(JSON.stringify(value), lang));
    },
    kvCheckRequest(op, args) {
      const unencodable = unencodablePath(args, '');
      if (unencodable !== null) return { error: { kind: 'invalid', message: `kv value at ${unencodable} is not JSON` } };
      return decodeKvCheckWire(JSON.parse(kernel.kvCheckRequest(op, JSON.stringify(args))));
    },
    kvOrderScan(entries, prefix, limit) {
      return answerList(kernel.kvOrderScan(JSON.stringify(entries), prefix, limit ?? undefined), 'kvOrderScan', (item) => decodeKvEntryWire(item));
    },
    rowTemplate(lambda, row, index) {
      const painted: JsonValue = JSON.parse(kernel.rowTemplate(JSON.stringify(lambda), JSON.stringify(row), index));
      return painted;
    },
    rowActionsShown(actions, row, bindings) {
      return answerList(kernel.rowActionsShown(JSON.stringify(actions), JSON.stringify(row), JSON.stringify(bindings)), 'rowActionsShown', answerBoolean);
    },
    rowActionPayload(action, row, bindings) {
      const outcome = decodeRowActionOutcomeWire(JSON.parse(kernel.rowActionPayload(JSON.stringify(action), JSON.stringify(row), JSON.stringify(bindings))));
      return outcome.kind === 'error' ? outcome : { kind: 'value', value: answerObject(outcome.value, 'rowActionPayload.value') };
    },
    rowActionRoute(destination, row, bindings) {
      const outcome = decodeRowActionOutcomeWire(JSON.parse(kernel.rowActionRoute(JSON.stringify(destination), JSON.stringify(row), JSON.stringify(bindings))));
      return outcome.kind === 'error' ? outcome : { kind: 'value', value: answerString(outcome.value, 'rowActionRoute.value') };
    },
    eventWires(schema) {
      return answerList(kernel.eventWires(JSON.stringify(schema)), 'eventWires', (item) => decodeEventWire(item));
    },
    embeddedTraitRefs(traits) {
      return answerList(kernel.embeddedTraitRefs(JSON.stringify(traits)), 'embeddedTraitRefs', answerStringList);
    },
    validatePacks(packs) {
      kernel.validatePacks(JSON.stringify(packs));
    },
    refusalOfAnswer(status, body) {
      return decodeRefusalWire(JSON.parse(kernel.refusalOfAnswer(status, body)));
    },
    fxHash01(seed, salt) {
      return kernel.fxHash01(seed, salt);
    },
    skinWorldMatrices: (bonesJson, poseJson) => kernel.skinWorldMatrices(bonesJson, poseJson),
    skinVertices: (meshJson, bindJson, currentJson) => kernel.skinVertices(meshJson, bindJson, currentJson),
    skinComposeAffine: (aJson, bJson) => kernel.skinComposeAffine(aJson, bJson),
    skinInvertAffine: (matrixJson, bone) => kernel.skinInvertAffine(matrixJson, bone),
    skinApplyAffine: (matrixJson, x, y) => kernel.skinApplyAffine(matrixJson, x, y),
    skinTriangleAffine: (srcJson, dstJson) => kernel.skinTriangleAffine(srcJson, dstJson),
    skinVertexBounds: (pointsJson) => kernel.skinVertexBounds(pointsJson),
  };
}

let installed: KernelEvaluator | undefined;

/** Install the evaluator over a loaded kernel; a later install replaces the earlier one. */
export function installKernelEvaluator(kernel: KernelEvaluatorExports): KernelEvaluator {
  installed = createKernelEvaluator(kernel);
  return installed;
}

export function hasKernelEvaluator(): boolean {
  return installed !== undefined;
}

/** The installed evaluator; throws `KernelEvaluatorNotInstalledError` before the kernel is loaded. */
export function kernelEvaluator(): KernelEvaluator {
  if (installed === undefined) throw new KernelEvaluatorNotInstalledError();
  return installed;
}

/** The payload an `emit` raised, from the wire: an object is the event payload; any other value reports none. */
export function eventPayloadOf(value: JsonValue | undefined): EventPayload | undefined {
  return value !== undefined && value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as EventPayload) : undefined;
}

/** What may cross into the kernel as a value: JSON, plus a date (sent as its ISO string) and an absent key. */
export type WireInput =
  | string
  | number
  | boolean
  | Date
  | null
  | undefined
  | readonly WireInput[]
  | { readonly [key: string]: WireInput };

/** A value as it crosses into the kernel: a date is its ISO string and an absent key is not sent. */
export function toWireValue(value: WireInput): JsonValue {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(toWireValue);
  if (typeof value === 'object') {
    const out: JsonObject = {};
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) setOwn(out, key, toWireValue(item));
    }
    return out;
  }
  return value;
}

/**
 * A listen entry's `payloadMapping` applied to the source payload by the kernel, in one crossing. No mapping, or no
 * payload, passes the payload through.
 */
export function applyListenMapping(
  payloadMapping: Readonly<Record<string, SExpr>> | undefined,
  payload: EventPayload | undefined,
): EventPayload | undefined {
  if (!payloadMapping || !payload) return payload;
  return kernelEvaluator().mapListenPayload(payloadMapping, payload);
}

/** Kernel exports that call `load` on first use, once: a host pays for the kernel only when something evaluates. */
export function lazyKernelExports(load: () => KernelEvaluatorExports): KernelEvaluatorExports {
  let loaded: KernelEvaluatorExports | undefined;
  const kernel = (): KernelEvaluatorExports => (loaded ??= load());
  return {
    evaluateMany: (context, expressions) => kernel().evaluateMany(context, expressions),
    resolveValues: (context, values) => kernel().resolveValues(context, values),
    evaluateGuards: (context, guards) => kernel().evaluateGuards(context, guards),
    evaluateTraced: (context, expression) => kernel().evaluateTraced(context, expression),
    mapListenPayload: (mapping, payload) => kernel().mapListenPayload(mapping, payload),
    bestPathMatch: (route, patterns) => kernel().bestPathMatch(route, patterns),
    routeParams: (pattern, route) => kernel().routeParams(pattern, route),
    hostAskRoute: (completion, outcome) => kernel().hostAskRoute(completion, outcome),
    readPickedFile: (argsJson) => kernel().readPickedFile(argsJson),
    formOutcomes: (rules, values) => kernel().formOutcomes(rules, values),
    localeOfPath: (path, locales, viewer) => kernel().localeOfPath(path, locales, viewer),
    lexLolo: (source) => kernel().lexLolo(source),
    localizeLolo: (source, lang) => kernel().localizeLolo(source, lang),
    localizeMap: (lang) => kernel().localizeMap(lang),
    localizeOrb: (value, lang) => kernel().localizeOrb(value, lang),
    kvCheckRequest: (op, args) => kernel().kvCheckRequest(op, args),
    kvOrderScan: (entries, prefix, limit) => kernel().kvOrderScan(entries, prefix, limit),
    rowTemplate: (lambda, row, index) => kernel().rowTemplate(lambda, row, index),
    rowActionsShown: (actions, row, bindings) => kernel().rowActionsShown(actions, row, bindings),
    rowActionPayload: (action, row, bindings) => kernel().rowActionPayload(action, row, bindings),
    rowActionRoute: (destination, row, bindings) => kernel().rowActionRoute(destination, row, bindings),
    eventWires: (schemaJson) => kernel().eventWires(schemaJson),
    embeddedTraitRefs: (traitsJson) => kernel().embeddedTraitRefs(traitsJson),
    validatePacks: (packsJson) => kernel().validatePacks(packsJson),
    refusalOfAnswer: (status, body) => kernel().refusalOfAnswer(status, body),
    fxHash01: (seed, salt) => kernel().fxHash01(seed, salt),
    skinWorldMatrices: (bones, pose) => kernel().skinWorldMatrices(bones, pose),
    skinVertices: (mesh, bind, current) => kernel().skinVertices(mesh, bind, current),
    skinComposeAffine: (a, b) => kernel().skinComposeAffine(a, b),
    skinInvertAffine: (matrix, bone) => kernel().skinInvertAffine(matrix, bone),
    skinApplyAffine: (matrix, x, y) => kernel().skinApplyAffine(matrix, x, y),
    skinTriangleAffine: (src, dst) => kernel().skinTriangleAffine(src, dst),
    skinVertexBounds: (points) => kernel().skinVertexBounds(points),
  };
}

// A value JSON cannot carry (a non-finite number, undefined) would be rewritten by JSON.stringify; it is refused instead.
function unencodablePath(value: JsonValue | readonly JsonValue[], path: string): string | null {
  if (value === undefined || (typeof value === 'number' && !Number.isFinite(value))) return path === '' ? 'value' : path;
  if (Array.isArray(value)) {
    const items: readonly JsonValue[] = value;
    for (let i = 0; i < items.length; i++) {
      const found = unencodablePath(items[i], `${path}[${i}]`);
      if (found !== null) return found;
    }
    return null;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, field] of Object.entries(value)) {
      const found = unencodablePath(field, path === '' ? key : `${path}.${key}`);
      if (found !== null) return found;
    }
  }
  return null;
}
