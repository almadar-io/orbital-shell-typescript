import { z } from 'zod';


// ============================================================================
// Branded id types
// ============================================================================

type Branded<K extends string> = string & { readonly __idBrand: K };

export type OrbitalId = Branded<'OrbitalId'>;
export type EntityId = Branded<'EntityId'>;
export type TraitId = Branded<'TraitId'>;
export type EventId = Branded<'EventId'>;
export type PageId = Branded<'PageId'>;
export type ServiceId = Branded<'ServiceId'>;
export type ThemeId = Branded<'ThemeId'>;
export type PaletteEntryId = Branded<'PaletteEntryId'>;

/** Node kind ↔ id-prefix table. The single source of truth for every prefix. */
const ID_PREFIXES = {
  orbital: 'orb_',
  entity: 'ent_',
  trait: 'trt_',
  event: 'evt_',
  page: 'pag_',
  service: 'svc_',
  theme: 'thm_',
  palette: 'pal_',
} as const;

export type IdKind = keyof typeof ID_PREFIXES;

/** Compile-time map from kind to its branded id type. */
export interface IdForKind {
  orbital: OrbitalId;
  entity: EntityId;
  trait: TraitId;
  event: EventId;
  page: PageId;
  service: ServiceId;
  theme: ThemeId;
  palette: PaletteEntryId;
}

/**
 * The one controlled brand assertion in this module. A prefix-checked string
 * is asserted into its branded form here and nowhere else.
 */
function brand<Id extends string>(value: string): Id {
  return value as Id;
}

// ============================================================================
// Kind guards + constructors (one shared factory, eight kinds)
// ============================================================================

interface IdKindApi<Id extends string> {
  readonly prefix: string;
  is(value: string): value is Id;
  as(value: string): Id;
}

function makeIdKind<Id extends string>(kind: IdKind): IdKindApi<Id> {
  const prefix = ID_PREFIXES[kind];
  const is = (value: string): value is Id =>
    value.startsWith(prefix) && value.length > prefix.length;
  const as = (value: string): Id => {
    if (!is(value)) {
      throw new Error(
        `Expected ${kind} id (prefix "${prefix}"), got: ${JSON.stringify(value)}`,
      );
    }
    return brand<Id>(value);
  };
  return { prefix, is, as };
}

const orbitalKind = makeIdKind<OrbitalId>('orbital');
const entityKind = makeIdKind<EntityId>('entity');
const traitKind = makeIdKind<TraitId>('trait');
const eventKind = makeIdKind<EventId>('event');
const pageKind = makeIdKind<PageId>('page');
const serviceKind = makeIdKind<ServiceId>('service');
const themeKind = makeIdKind<ThemeId>('theme');
const paletteKind = makeIdKind<PaletteEntryId>('palette');

export const isOrbitalId = orbitalKind.is;
export const asOrbitalId = orbitalKind.as;
export const isEntityId = entityKind.is;
export const asEntityId = entityKind.as;
export const isTraitId = traitKind.is;
export const asTraitId = traitKind.as;
export const isEventId = eventKind.is;
export const asEventId = eventKind.as;
export const isPageId = pageKind.is;
export const asPageId = pageKind.as;
export const isServiceId = serviceKind.is;
export const asServiceId = serviceKind.as;
export const isThemeId = themeKind.is;
export const asThemeId = themeKind.as;
export const isPaletteEntryId = paletteKind.is;
export const asPaletteEntryId = paletteKind.as;

// ============================================================================
// Minting — prefix + ULID
// ============================================================================

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const TIME_LEN = 10;
const RANDOM_LEN = 16;

function randomBytes(len: number): Uint8Array {
  const g = globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } };
  if (g.crypto?.getRandomValues) {
    return g.crypto.getRandomValues(new Uint8Array(len));
  }
  throw new Error('mintId: no crypto.getRandomValues available in this runtime');
}

function encodeTime(now: number): string {
  let value = now;
  let out = '';
  for (let i = 0; i < TIME_LEN; i++) {
    const mod = value % 32;
    out = CROCKFORD[mod] + out;
    value = (value - mod) / 32;
  }
  return out;
}

function encodeRandom(): string {
  const bytes = randomBytes(RANDOM_LEN);
  let out = '';
  for (let i = 0; i < RANDOM_LEN; i++) {
    out += CROCKFORD[bytes[i] & 31];
  }
  return out;
}

/** A 26-char Crockford-base32 ULID: 48-bit ms timestamp + 80 bits of randomness. Needs only `getRandomValues`, so it also runs on a plain-http page where `randomUUID` is absent. */
export function mintUlid(): string {
  return encodeTime(Date.now()) + encodeRandom();
}

/** Mint a fresh, opaque, kind-tagged id: `<prefix><ULID>`. */
export function mintId<K extends IdKind>(kind: K): IdForKind[K] {
  return brand<IdForKind[K]>(ID_PREFIXES[kind] + mintUlid());
}

// ============================================================================
// Identity ledger
// ============================================================================

/** Ledger row kind. `palette` entries are manifest ids, not name-ledger rows. */
export type LedgerKind =
  | 'orbital'
  | 'entity'
  | 'trait'
  | 'event'
  | 'page'
  | 'service'
  | 'theme';

/**
 * One ledger row: the workspace's name history for a single node id.
 *
 * For kind `'event'` the row is minted per-(trait, declared event) per the
 * Phase-0 freeze — the owning trait is recorded in `parent`; a call-site event
 * rename is a one-row edit on this same id (the baked-vs-current key namespaces
 * collapse into `bakedName` vs `curName`).
 */
export interface LedgerEntry {
  id: string;
  kind: LedgerKind;
  bakedName: string;
  curName: string;
  renames: ReadonlyArray<{ from: string; to: string; at: string }>;
  owner: 'std' | 'io' | 'workspace';
  /** Owning trait for kind `'event'` (per-trait event-id namespace). */
  parent?: TraitId;
}

export interface IdentityLedger {
  schemaVersion: 1;
  entries: Record<string, LedgerEntry>;
}

/** Resolve a name to its id via exact `curName` match within `kind`, else null. */
export function ledgerResolveName(
  ledger: IdentityLedger,
  kind: LedgerKind,
  name: string,
): string | null {
  for (const [id, entry] of Object.entries(ledger.entries)) {
    if (entry.kind === kind && entry.curName === name) return id;
  }
  return null;
}

/** Immutable rename: returns a new ledger with the id's `curName` + `renames` updated; renaming to the current name is a no-op. */
export function ledgerRename(
  ledger: IdentityLedger,
  id: string,
  to: string,
  at: string,
): IdentityLedger {
  const entry = ledger.entries[id];
  if (entry === undefined || entry.curName === to) return ledger;
  const updated: LedgerEntry = {
    ...entry,
    curName: to,
    renames: [...entry.renames, { from: entry.curName, to, at }],
  };
  return { ...ledger, entries: { ...ledger.entries, [id]: updated } };
}

/** Current display name for an id, or null when the id is not in the ledger. */
export function ledgerCurName(ledger: IdentityLedger, id: string): string | null {
  return ledger.entries[id]?.curName ?? null;
}

/** Prefix-checked id schemas the bus wire events read ids with; the guard is the single source of prefix truth (`ID_PREFIXES`). */
export const OrbitalIdSchema = z
  .string()
  .refine(isOrbitalId, { message: `Expected an orbital id (prefix "${ID_PREFIXES.orbital}")` });
export const TraitIdSchema = z
  .string()
  .refine(isTraitId, { message: `Expected a trait id (prefix "${ID_PREFIXES.trait}")` });
export const EventIdSchema = z
  .string()
  .refine(isEventId, { message: `Expected an event id (prefix "${ID_PREFIXES.event}")` });
