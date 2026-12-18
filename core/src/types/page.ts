
import type { PageId, TraitId, EntityId } from './identity.js';
import { type TraitConfig } from './trait.js';
import { type SExpr } from './expression.js';

// ============================================================================
// View Type
// ============================================================================

/**
 * Page view types.
 * Note: viewType may be deprecated in favor of trait-driven UI.
 */
export type ViewType = 'list' | 'detail' | 'create' | 'edit' | 'dashboard' | 'custom';

// ============================================================================
// Trait Reference
// ============================================================================

/**
 * Trait reference on a page.
 */
export type PageTraitRef = {
    /** Trait name from library */
    ref: string;
    /** V4 dual-carry id sibling of `ref` — optional until the Phase-7 flip. */
    refId?: TraitId;
    /** Entity this trait operates on */
    linkedEntity?: string;
    /** V4 dual-carry id sibling of `linkedEntity` — optional until the Phase-7 flip. */
    linkedEntityId?: EntityId;
    /** Additional trait configuration */
    config?: TraitConfig;
};

// ============================================================================
// Page modifiers (access, indexing, metadata)
// ============================================================================

/** `access:` — `public` admits anonymous viewers; `authenticated` mounts the
 * page circuit only for a resolved signed-in viewer. Absent = no gate. */
export type PageAccess = 'public' | 'authenticated';

/** `indexing:` — a search-engine directive, never access control. */
export type PageIndexing = 'index' | 'noindex';

/** `title:` / `description:` — a literal, or `["i18n/t", key]` resolved
 * against the route's locale. No entity/config/viewer bindings. */
export type PageMeta = string | ['i18n/t', string];

/** Resolve a {@link PageMeta} through a message lookup. */
export function resolvePageMeta(
    meta: PageMeta | undefined,
    lookup: (key: string) => string | undefined,
): string | undefined {
    if (meta === undefined) return undefined;
    return typeof meta === 'string' ? meta : lookup(meta[1]);
}

// ============================================================================
// Orbital Page
// ============================================================================

/**
 * OrbitalPage - a page definition within an Orbital Unit.
 *
 * TRAIT-DRIVEN: Pages must have traits array. Sections are NOT supported.
 */
export type OrbitalPage = {
    /** V4 dual-carry id sibling of `name` — optional until the Phase-7 flip. */
    id?: PageId;

    /** Page name (PascalCase, e.g., "TasksPage") */
    name: string;

    /** URL path (e.g., "/tasks", "/tasks/:id"); "" on a protocol page, whose `address` says where it is reached. */
    path: string;

    /** Protocol word of a non-route page (`page http { … }`, `page stdio`, `page boot`). Absent = route. */
    protocol?: string;

    /** The protocol's address record (`{ host, port, path }`), an expression typed against the protocol table row. Absent on a route and on a protocol row with no address. */
    address?: SExpr;

    /** View type (optional in trait-driven mode) */
    viewType?: ViewType;

    /** `title:` page modifier — the document title. */
    title?: PageMeta;

    /** `description:` page modifier — the document meta description. */
    description?: PageMeta;

    /** `access:` page modifier. */
    access?: PageAccess;

    /** `indexing:` page modifier. */
    indexing?: PageIndexing;

    /**
     * The upstream page this one was imported from (its id, kept through nested
     * imports). Imports of one page in different locales are language
     * alternates. Set by import resolution, never authored.
     */
    sourcePage?: string;

    /** `translationOf:` page modifier — pages sharing it in different locales are language alternates (ahead of `sourcePage`). */
    translationOf?: string;

    /** `image:` page modifier — the page's share image (a path under the app's origin or an absolute URL). */
    image?: string;

    /** The head the compiler resolved for this route (`routes.json`), stamped by a build; absent on an unbuilt program. */
    head?: PageHead;

    /** Primary entity for this page */
    primaryEntity?: string;

    /**
     * Traits that drive UI for this page.
     * REQUIRED in trait-driven architecture.
     */
    traits?: PageTraitRef[];

    /** Is this the initial page for navigation? */
    isInitial?: boolean;

    /** Is this the page shown for a path no page matches (`[notFound]`)? */
    isNotFound?: boolean;

    /** Nav icon name — `@icon "..."` annotation on the page declaration. */
    icon?: string;

    /** Nav label — `@label "..."` annotation. Only a page that declares one is a `@pages` nav entry. */
    label?: string;

    /** Roles the nav entry shows for — `@roles "a, b"` annotation. Absent = everyone. */
    roles?: string[];
};

/** One language version of a page: its locale and route. */
export interface LocaleAlternate {
    locale: string;
    path: string;
}

/** The document head the compiler resolved for one route: its title and description in the route's locale and its indexable translations. */
export interface PageHead {
    title?: string;
    description?: string;
    alternates?: LocaleAlternate[];
    /** The share image as an absolute URL: the page's own `image:`, else the app's. */
    image?: string;
}

/** The page modifiers a `pages {}` remap entry declares for one imported page. */
export interface PageModifiers {
    access?: PageAccess;
    indexing?: PageIndexing;
    title?: PageMeta;
    description?: PageMeta;
    translationOf?: string;
    /** The page's nav entry, declared on a `pages {}` remap entry. */
    label?: string;
    icon?: string;
    roles?: string[];
    /** The page's share image, declared on a `pages {}` remap entry. */
    image?: string;
}

// ============================================================================
// Type Aliases (for cleaner imports)
// ============================================================================

/** Alias for OrbitalPage - preferred name */
export type Page = OrbitalPage;

// ============================================================================
// Protocols (EXEC-ENDPOINT-1)
// ============================================================================

/** The side of the program that serves a protocol's endpoints. Mirrors Rust `ProtocolSide`. */
export type ProtocolSide = 'client' | 'server' | 'process' | 'start';

/** One field of a protocol's address record. `ty` is the lolo type text. */
export interface ProtocolAddressField {
    name: string;
    ty: string;
    required: boolean;
}

/** A row of the protocol table (`orb reference protocols`, orbital-core `lang/protocols.rs`). */
export interface ProtocolSpec {
    name: string;
    address?: ProtocolAddressField[];
    viewer: boolean;
    grant?: string;
    side: ProtocolSide;
}

/** `route` is the protocol of a page that declares none. */
export const ROUTE_PROTOCOL = 'route';

/** A page reached by a path a client opens (no protocol word). */
export function isRoutePage(page: Pick<OrbitalPage, 'protocol'> & object): boolean {
    return page.protocol === undefined;
}

/** The protocol a page speaks: its protocol word, or `route`. */
export function protocolName(page: Pick<OrbitalPage, 'protocol'> & object): string {
    return page.protocol ?? ROUTE_PROTOCOL;
}
