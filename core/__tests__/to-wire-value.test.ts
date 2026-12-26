import { describe, expect, it } from 'vitest';
import { createKernelEvaluator, toWireValue, type KernelEvaluatorExports } from '../src/kernel-evaluator';

function kernelAnswering(answer: string): KernelEvaluatorExports {
  const text = (): string => answer;
  return {
    evaluateMany: text,
    resolveValues: text,
    rowTemplate: text,
    evaluateGuards: text,
    evaluateTraced: text,
    mapListenPayload: text,
    bestPathMatch: text,
    routeParams: text,
    hostAskRoute: text,
    localeOfPath: text,
    readPickedFile: text,
    formOutcomes: text,
    kvCheckRequest: text,
    lexLolo: text,
    localizeLolo: text,
    localizeMap: text,
    localizeOrb: text,
    kvOrderScan: text,
    rowActionsShown: text,
    rowActionPayload: text,
    rowActionRoute: text,
    eventWires: text,
    embeddedTraitRefs: text,
    validatePacks: () => undefined,
    refusalOfAnswer: text,
    fxHash01: () => 0,
    skinWorldMatrices: text,
    skinVertices: text,
    skinComposeAffine: text,
    skinInvertAffine: text,
    skinApplyAffine: text,
    skinTriangleAffine: text,
    skinVertexBounds: text,
  };
}

describe('the evaluator door decodes what the kernel answers', () => {
  it('a_decoder_rejects_a_drifted_shape', () => {
    const drifted = createKernelEvaluator(kernelAnswering('[{"kind":"value","val":true}]'));
    expect(() => drifted.evaluateGuards({}, [true])).toThrow(/kernel wire/);
    expect(() => createKernelEvaluator(kernelAnswering('{"kind":"value"}')).evaluateMany({}, [1])).toThrow(/expected an array/);
  });

  it('control: the right shape is returned as sent', () => {
    const right = createKernelEvaluator(kernelAnswering('[{"kind":"value","value":true}]'));
    expect(right.evaluateGuards({}, [true])).toEqual([{ kind: 'value', value: true }]);
  });
});

describe('toWireValue', () => {
  it('sends a date as its ISO string and drops an absent key', () => {
    const at = new Date('2026-10-17T12:00:00.000Z');
    expect(toWireValue({ when: at, gone: undefined, list: [at, 1, 'a'], nested: { n: null } })).toEqual({
      when: '2026-10-17T12:00:00.000Z',
      list: ['2026-10-17T12:00:00.000Z', 1, 'a'],
      nested: { n: null },
    });
  });

  it('control: JSON passes through unchanged and an absent value is null', () => {
    expect(toWireValue({ a: 1, b: ['x', true], c: { d: 'e' } })).toEqual({ a: 1, b: ['x', true], c: { d: 'e' } });
    expect(toWireValue(undefined)).toBeNull();
    expect(toWireValue(0)).toBe(0);
    expect(toWireValue('')).toBe('');
  });
});
