import type { KernelInstance } from '../../../src/lib/kernel-wire';

/** A kernel that records what is posted to it and answers each message with what `outs` makes of it. */
export function recordingKernel(outs: (message: string, input: number) => object[] = () => []) {
  const posted: string[] = [];
  const queue: object[] = [];
  const kernel: KernelInstance = {
    keepScenes: () => undefined,
    openedProgram: () => ({ boot: () => kernel, free: () => undefined }),
    installIslands: () => undefined,
    sessionViewer: () => '{"user":{"id":"anonymous"},"signedIn":false}',
    post: (message) => {
      const input = posted.push(message);
      queue.push(...outs(message, input));
      return input;
    },
    run: () => undefined,
    dispatchStages: () => undefined,
    take: () => JSON.stringify(queue.splice(0)),
    answerFramed: () => 1,
    installGpu: () => undefined,
    registerLazy: () => undefined,
    heldReleased: () => '[]',
    blobsReleased: () => '[]',
    framesSince: () => JSON.stringify({ session: '$program', from: 0, to: 0, ops: [] }),
    frameAdmits: () => 'applied',
    sessionTheme: () => undefined,
    sessionLocale: () => undefined,
    sessionIdentity: () => undefined,
    dispatchMode: () => '"hybridClientOnly"',
    traitConfig: () => '{}',
    registeredSchema: () => '{}',
    getState: () => '',
    stateBrowserStore: () => undefined,
    setViewerLocale: () => undefined,
    setRecordEntityAfter: () => undefined,
    setHopEffects: () => undefined,
    setTraceOn: () => undefined,
    takeTrace: () => '[]',
    setObservesTransitions: () => undefined,
    setTraceCost: () => undefined,
    setTraceSteps: () => undefined,
    takeTraceViews: () => '[]',
    setFrameEffectResults: () => undefined,
    bootMounts: () => '[]',
    routeMounts: () => '[]',
    pageCircuit: () => '{}',
    contractQuery: () => '{}',
    seed: () => undefined,
    free: () => undefined,
  };
  const kinds = (): string[] => posted.map((message) => /"kind":"(\w+)"/.exec(message)?.[1] ?? message).filter((kind) => kind !== 'pause');
  return { kernel, kinds };
}
