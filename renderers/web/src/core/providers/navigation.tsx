'use client';
/**
 * Page listing for the preview. Routing itself is the kernel's
 * (`kernelEvaluator().bestPathMatch`, `usePortNavigation`).
 *
 * @packageDocumentation
 */

import type { OrbitalSchema, OrbitalPage, Orbital } from '@almadar/core';
import { isRoutePage } from '@almadar/core';

/**
 * Type guard for inline orbital (not a reference)
 */
function isInlineOrbital(orbital: Orbital): orbital is Orbital & { pages?: OrbitalPage[] } {
    return 'name' in orbital && typeof orbital.name === 'string';
}

/**
 * Type guard for inline page (not a reference)
 */
function isInlinePage(page: OrbitalPage | null | undefined): page is OrbitalPage {
    return (
        typeof page === 'object' &&
        page !== null &&
        'name' in page &&
        typeof (page as OrbitalPage).name === 'string'
    );
}

/**
 * Get all pages from the schema.
 */
export function getAllPages(
    schema: OrbitalSchema
): Array<{ page: OrbitalPage; orbitalName: string }> {
    const pages: Array<{ page: OrbitalPage; orbitalName: string }> = [];

    if (!schema.orbitals) return pages;

    for (const orbital of schema.orbitals) {
        if (!isInlineOrbital(orbital)) continue;
        if (!orbital.pages) continue;

        for (const pageRef of orbital.pages) {
            if (isInlinePage(pageRef) && isRoutePage(pageRef)) {
                pages.push({ page: pageRef, orbitalName: orbital.name });
            }
        }
    }

    return pages;
}
