import { kernelEvaluator } from './kernel-evaluator.js';
/**
 * Route resolution — the kernel's one resolver from a concrete path to a declared page
 * pattern (`/appointments/:id`), shared by the UI router, the verifiers and
 * the expectation walker.
 *
 * @packageDocumentation
 */

/**
 * Resolve a concrete path to one of the route-bearing candidates: the kernel ranks the candidates' patterns and reads
 * the params (EXEC-ENDPOINT-3: a query or fragment is ignored in matching, a parameter is decoded once, a static segment
 * outranks a `:param`, the first declared wins a tie; EXEC-ENDPOINT-7: each query name a pattern declares after `?` is
 * delivered decoded). The candidate array is never reordered. Needs the installed kernel.
 */
export function resolveRoute<T>(
  candidates: readonly T[],
  path: string,
  pathOf: (candidate: T) => string | undefined
): { candidate: T; params: Record<string, string> } | null {
  const routed: { candidate: T; pattern: string }[] = [];
  for (const candidate of candidates) {
    const pattern = pathOf(candidate);
    if (pattern) routed.push({ candidate, pattern });
  }
  const kernel = kernelEvaluator();
  const best = kernel.bestPathMatch(path, routed.map((entry) => entry.pattern));
  if (best === null) return null;
  const hit = routed.find((entry) => entry.pattern === best);
  const params = kernel.routeParams(best, path);
  return hit === undefined || params === null ? null : { candidate: hit.candidate, params };
}
