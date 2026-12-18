import { kernelEvaluator } from './kernel-evaluator.js';
import { isPageReference, isRoutePage, type Page } from './types/index.js';
import type { ResolvedOrbitalSchema } from './types/schema.js';
/**
 * Route resolution — the kernel's one resolver from a concrete path to a declared page
 * pattern (`/appointments/:id`), shared by the UI router, the verifiers and
 * the expectation walker.
 *
 * @packageDocumentation
 */

/**
 * Resolve a concrete path to one of the route-bearing candidates: the kernel ranks the candidates' patterns and reads
 * the params (EXEC-ENDPOINT-3: a query or fragment is ignored in matching, a parameter is taken raw, a static segment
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

/**
 * The page an app shows when no page matches its route: the first page the program marks `initial`,
 * else the first inline page of the first orbital that declares one. The runtime's navigation
 * default, runtime-verify's boot probe, the catalog and the behavior-value frame all read it.
 */
export function defaultPage(schema: ResolvedOrbitalSchema): { page: Page; orbitalName: string } | null {
  let first: { page: Page; orbitalName: string } | null = null;
  for (const orbital of schema.orbitals) {
    for (const page of orbital.pages) {
      if (isPageReference(page) || !isRoutePage(page)) continue;
      if (page.isInitial === true) return { page, orbitalName: orbital.name };
      first ??= { page, orbitalName: orbital.name };
    }
  }
  return first;
}

/**
 * The page an app shows for a path no page matches: the one the program marks `notFound`, else none.
 * The resolver admits at most one per program.
 */
export function notFoundPage(schema: ResolvedOrbitalSchema): { page: Page; orbitalName: string } | null {
  for (const orbital of schema.orbitals) {
    for (const page of orbital.pages) {
      if (isPageReference(page) || !isRoutePage(page)) continue;
      if (page.isNotFound === true) return { page, orbitalName: orbital.name };
    }
  }
  return null;
}
