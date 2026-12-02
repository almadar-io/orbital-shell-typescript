/**
 * Route resolution precedence — static segments outrank `:param` siblings.
 *
 * `resolvePage` used to be a flat first-match over declaration order, so a
 * `/listings/:id` page declared before `/listings/moderation` swallowed its
 * static sibling (recorded as R-ROUTE-MATCH-FLAT-FIRST-MATCH-NO-STATIC-PRECEDENCE
 * in `docs/Almadar_Runtime_Gaps.md`). `resolveRoute` is the single resolver
 * both `resolvePage` and `OrbPreview`'s navigate/mount paths go through, over the
 * kernel's `bestPathMatch` and `routeParams`, so these cases pin the shared behaviour.
 */
import { describe, it, expect } from 'vitest';
import type { OrbitalSchema } from '@almadar/core';
import { resolveRoute } from '@almadar/core';
import { resolvePage, findPageByName, getAllPages } from '../../src/core';

const pageEntry = (path: string, name: string) => ({ page: { name, path } });

describe('resolveRoute', () => {
  const candidates = [
    pageEntry('/listings/:id', 'ListingDetailPage'),
    pageEntry('/listings/moderation', 'ModerationPage'),
    pageEntry('/listings', 'ListingsPage'),
  ];
  const resolve = (path: string) =>
    resolveRoute(candidates, path, (entry) => entry.page.path);

  it('prefers the static sibling even though the param route is declared first', () => {
    expect(resolve('/listings/moderation')?.candidate.page.name).toBe('ModerationPage');
  });

  it('still routes a concrete id to the param page, with params extracted', () => {
    const hit = resolve('/listings/abc-123');
    expect(hit?.candidate.page.name).toBe('ListingDetailPage');
    expect(hit?.params).toEqual({ id: 'abc-123' });
  });

  it('returns null when nothing matches', () => {
    expect(resolve('/nope/at/all')).toBeNull();
  });

  it('leaves the caller array untouched (declaration order is still theirs)', () => {
    const order = candidates.map((c) => c.page.name);
    resolve('/listings/moderation');
    expect(candidates.map((c) => c.page.name)).toEqual(order);
  });
});

describe('resolvePage', () => {
  const schema: OrbitalSchema = {
    name: 'fixture',
    orbitals: [
      {
        name: 'ListingOrbital',
        entity: { name: 'Listing', fields: [{ name: 'id', type: 'string' }] },
        traits: [],
        pages: [
          { name: 'ListingDetailPage', path: '/listings/:id', traits: [] },
          { name: 'ModerationPage', path: '/listings/moderation', traits: [] },
        ],
      },
    ],
  };

  it('resolves the static route the param route used to shadow', () => {
    const hit = resolvePage(schema, '/listings/moderation');
    expect(hit?.page.name).toBe('ModerationPage');
    expect(hit?.params).toEqual({});
    expect(hit?.orbitalName).toBe('ListingOrbital');
  });

  it('resolves a concrete id to the param route with its params', () => {
    const hit = resolvePage(schema, '/listings/xyz');
    expect(hit?.page.name).toBe('ListingDetailPage');
    expect(hit?.params).toEqual({ id: 'xyz' });
  });

  it('takes a parameter raw: a bare % does not throw and %20 stays encoded, as the kernel does', () => {
    expect(resolvePage(schema, '/listings/50%')?.params).toEqual({ id: '50%' });
    expect(resolvePage(schema, '/listings/a%20b')?.params).toEqual({ id: 'a%20b' });
  });

  it('strips a query and a fragment before matching', () => {
    const hit = resolvePage(schema, '/listings/xyz?tab=notes#top');
    expect(hit?.page.name).toBe('ListingDetailPage');
    expect(hit?.params).toEqual({ id: 'xyz' });
  });
});

describe('resolveRoute — a static sibling wins whatever else the page list holds', () => {
  // std-healthcare's real page list: `/appointments/checkin` opened the detail page
  // with id "checkin" because sorting by a non-transitive comparator left
  // `/appointments/:id` ahead of it once enough unrelated pages sat between them.
  const healthcare = ['/patients', '/patients/upload', '/patients/:id', '/appointments/waitlist', '/appointments',
    '/appointments/reminder', '/appointments/:id', '/my-appointments', '/intake', '/prescriptions/refill-requests',
    '/prescriptions', '/my-prescriptions', '/dashboard', '/patients-phi', '/rx-controlled', '/insurance-claims-from-std',
    '/appointment-policies-from-std', '/billing', '/my-billing', '/appointments/checkin', '/people'];
  const pages = healthcare.map((p, i) => pageEntry(p, `P${i}`));

  it('resolves the declared static page', () => {
    expect(resolveRoute(pages, '/appointments/checkin', (e) => e.page.path)?.candidate.page.path).toBe('/appointments/checkin');
    expect(resolveRoute(pages, '/patients/upload', (e) => e.page.path)?.candidate.page.path).toBe('/patients/upload');
  });

  it('control: an unknown segment still lands on the param page with its id', () => {
    const hit = resolveRoute(pages, '/appointments/a-17', (e) => e.page.path);
    expect(hit?.candidate.page.path).toBe('/appointments/:id');
    expect(hit?.params).toEqual({ id: 'a-17' });
  });

  it('edge: the order of the list never changes the winner', () => {
    const reversed = [...pages].reverse();
    expect(resolveRoute(reversed, '/appointments/checkin', (e) => e.page.path)?.candidate.page.path).toBe('/appointments/checkin');
  });
});

describe('navigation never opens a protocol page', () => {
  const schema: OrbitalSchema = {
    name: 'app',
    orbitals: [{
      name: 'O',
      entity: { name: 'Item', fields: [] },
      traits: [],
      pages: [
        { name: 'Api', path: '', protocol: 'http', traits: [{ ref: 'Http1' }] },
        { name: 'Home', path: '/', traits: [{ ref: 'HomeView' }] },
      ],
    }],
  };

  it('getAllPages lists the route pages only', () => {
    expect(getAllPages(schema).map((e) => e.page.name)).toEqual(['Home']);
  });

  it('resolvePage resolves the route and never the protocol page', () => {
    expect(resolvePage(schema, '/')?.page.name).toBe('Home');
    expect(resolvePage(schema, '')?.page.name).not.toBe('Api');
  });

  it('findPageByName does not find a protocol page', () => {
    expect(findPageByName(schema, 'Api')).toBeNull();
    expect(findPageByName(schema, 'Home')?.page.name).toBe('Home');
  });
});
