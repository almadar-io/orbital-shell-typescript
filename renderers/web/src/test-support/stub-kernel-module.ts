import type { KernelModule, KernelServerClass } from '@almadar/shell-runtime/kernel/wire';

/**
 * A whole `KernelModule` around a scripted `Server`, for tests that drive the engine without the wasm. Every member a
 * test does not name throws when called, so a double never falls behind the module's surface.
 */
export function stubKernelModule(Server: KernelServerClass, overrides: Partial<Omit<KernelModule, 'Server'>> = {}): KernelModule {
  const unexpected = (name: string) => (): never => {
    throw new Error(`stub kernel module: ${name} was not expected`);
  };
  return {
    Server,
    osGlobMatches: () => false,
    isPublicAddress: () => false,
    osDeferringOps: () => '[]',
    contractQueryWithoutProgram: () => 'null',
    osStreamOps: () => '[]',
    tabUrlMatches: () => false,
    parseEventRequest: unexpected('parseEventRequest'),
    installLanguage: unexpected('installLanguage'),
    evaluateMany: unexpected('evaluateMany'),
    resolveValues: unexpected('resolveValues'),
    evaluateGuards: unexpected('evaluateGuards'),
    evaluateTraced: unexpected('evaluateTraced'),
    mapListenPayload: unexpected('mapListenPayload'),
    hostAskRoute: unexpected('hostAskRoute'),
    readPickedFile: unexpected('readPickedFile'),
    formOutcomes: unexpected('formOutcomes'),
    embeddedTraitRefs: unexpected('embeddedTraitRefs'),
    refusalOfAnswer: unexpected('refusalOfAnswer'),
    credentialReads: unexpected('credentialReads'),
    resolveCredentialSegments: unexpected('resolveCredentialSegments'),
    bestPathMatch: unexpected('bestPathMatch'),
    routeParams: unexpected('routeParams'),
    localeOfPath: unexpected('localeOfPath'),
    kvCheckRequest: unexpected('kvCheckRequest'),
    kvOrderScan: unexpected('kvOrderScan'),
    lexLolo: unexpected('lexLolo'),
    localizeLolo: unexpected('localizeLolo'),
    localizeMap: unexpected('localizeMap'),
    localizeOrb: unexpected('localizeOrb'),
    rowTemplate: unexpected('rowTemplate'),
    rowActionsShown: unexpected('rowActionsShown'),
    rowActionPayload: unexpected('rowActionPayload'),
    rowActionRoute: unexpected('rowActionRoute'),
    eventWires: unexpected('eventWires'),
    validatePacks: unexpected('validatePacks'),
    fxHash01: unexpected('fxHash01'),
    skinWorldMatrices: unexpected('skinWorldMatrices'),
    skinVertices: unexpected('skinVertices'),
    skinComposeAffine: unexpected('skinComposeAffine'),
    skinInvertAffine: unexpected('skinInvertAffine'),
    skinApplyAffine: unexpected('skinApplyAffine'),
    skinTriangleAffine: unexpected('skinTriangleAffine'),
    skinVertexBounds: unexpected('skinVertexBounds'),
    ...overrides,
  };
}
