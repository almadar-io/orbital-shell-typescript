/**
 * The program as the kernel links it, for tools that read trait names and bodies and run no circuit of their
 * own. The kernel comes from the installed `KernelEngineProvider`; with none installed the tool fails by name
 * rather than showing an unlinked program as if it were complete.
 *
 * @packageDocumentation
 */
import { useEffect, useMemo, useState } from 'react';
import type { OrbitalSchema } from '@almadar/core';
import { writeDefsJson } from '@almadar/shell-runtime/kernel/blobs';
import { mintUlid } from '@almadar/core';
import { KernelLoaderMissingError, useKernelEngine } from '../../providers/KernelEngineContext';
import { kernelOrbitals, linkedProgram } from '../../lib/kernel-schema';
import { programStamp } from './useCircuitKernel';

type Linking = { source: OrbitalSchema; state: { status: 'ready'; linked: OrbitalSchema } | { status: 'failed'; error: Error } };

/** The linked program for `schema`; `null` while the kernel opens it. Throws `KernelLoaderMissingError` with no engine installed. */
export function useLinkedProgram(schema: OrbitalSchema): OrbitalSchema | null {
  const engine = useKernelEngine();
  if (engine === null) throw new KernelLoaderMissingError();
  const isolated = useMemo(() => engine.isolated(), [engine]);
  const [held, setHeld] = useState<Linking | null>(null);
  const nothingToLink = schema.orbitals.length === 0;
  useEffect(() => {
    if (nothingToLink) return;
    let live = true;
    isolated.loadModule().then((mod) => {
      const name = schema.name ?? '';
      const text = writeDefsJson({
        name,
        orbitals: kernelOrbitals(schema.orbitals),
        ...programStamp(schema),
        ...(schema._metadata !== undefined ? { _metadata: schema._metadata } : {}),
      });
      const kernel = new mod.Kernel(new TextEncoder().encode(text), mintUlid(), 'whole');
      mod.islands?.installOn(kernel);
      if (live) setHeld({ source: schema, state: { status: 'ready', linked: linkedProgram(kernel, name) } });
    }).catch((error: Error) => {
      if (live) setHeld({ source: schema, state: { status: 'failed', error } });
    });
    return () => { live = false; };
  }, [isolated, schema, nothingToLink]);
  if (nothingToLink) return schema;
  if (held === null || held.source !== schema) return null;
  if (held.state.status === 'failed') throw held.state.error;
  return held.state.linked;
}
