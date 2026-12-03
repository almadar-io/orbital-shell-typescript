'use client';
/**
 * KernelEngineContext
 *
 * Every circuit runs on the Rust client-role kernel as WebAssembly (`@almadar/kernel`). The host supplies the
 * loader, so `@almadar/ui` imports none of the package; the provider loads the module once and every circuit under
 * it shares that module. A circuit with no provider above it is an error, never a fallback engine.
 *
 * @packageDocumentation
 */
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { installKernelEvaluator } from '@almadar/core';
import { installNativeLanguages } from '@almadar/syntax';
import type { KernelLoader, KernelModule } from '../lib/kernel-wire';
import { kernelEngine, type KernelEngineHost, type KernelEngineValue } from './kernel-engine';

export { kernelEngine, type KernelEngineHost, type KernelEngineValue };

export const KernelEngineContext = createContext<KernelEngineValue | null>(null);

/** The kernel the nearest `KernelEngineProvider` supplies; `null` with none above. */
export function useKernelEngine(): KernelEngineValue | null {
  return useContext(KernelEngineContext);
}

/** A circuit mounted with no `KernelEngineProvider` (nor an `OrbPreview` `kernelLoader`) above it. */
export class KernelLoaderMissingError extends Error {
  constructor() {
    super('No kernel loader: wrap the app in <KernelEngineProvider loader={() => import(\'@almadar/kernel/client\')…}> or pass kernelLoader to OrbPreview');
  }
}

export interface KernelEngineProviderProps extends KernelEngineHost {
  loader: KernelLoader;
  /** What shows while the kernel loads; nothing when absent. */
  opening?: ReactNode;
  /** What shows when the kernel fails to load; absent, the failure is thrown to the nearest error boundary. */
  failed?: (error: Error) => ReactNode;
  children?: ReactNode;
}

type KernelInstall = { state: 'loading' } | { state: 'installed' } | { state: 'failed'; error: Error };

/** Loads the kernel on mount and renders its children only once the evaluator is installed, since render reads it. */
export function KernelEngineProvider({ loader, scheduleFrame, os, gpu, canvas3d, sceneCanvas, opening = null, failed, children }: KernelEngineProviderProps): React.ReactElement {
  const { value, ensure } = useMemo(() => {
    let module: Promise<KernelModule> | undefined;
    const ensure = (): Promise<KernelModule> =>
      (module ??= loader().then((loaded) => {
        installKernelEvaluator(loaded);
        installNativeLanguages();
        return loaded;
      }));
    return { value: kernelEngine(ensure, { scheduleFrame, os, gpu, canvas3d, sceneCanvas }), ensure };
  }, [loader, scheduleFrame, os, gpu, canvas3d, sceneCanvas]);
  const [install, setInstall] = useState<KernelInstall>({ state: 'loading' });
  useEffect(() => {
    let live = true;
    setInstall({ state: 'loading' });
    ensure().then(
      () => { if (live) setInstall({ state: 'installed' }); },
      (cause: Error) => { if (live) setInstall({ state: 'failed', error: cause }); },
    );
    return () => { live = false; };
  }, [ensure]);
  if (install.state === 'failed') {
    if (failed === undefined) throw install.error;
    return <>{failed(install.error)}</>;
  }
  return <KernelEngineContext.Provider value={value}>{install.state === 'installed' ? children : opening}</KernelEngineContext.Provider>;
}
