/**
 * The one route resolver: a static segment outranks a `:param` sibling whatever
 * else the page list holds. std-healthcare `/appointments/checkin` opened the
 * detail page with id "checkin" because a whole-list sort by a non-transitive
 * comparator left `/appointments/:id` ahead of it.
 */
import { beforeAll, describe, it, expect } from 'vitest';
import { resolveRoute } from '../index';
import { installTestKernel } from './kernel-glue';

const healthcare = ['/patients', '/patients/upload', '/patients/:id', '/appointments/waitlist', '/appointments',
  '/appointments/reminder', '/appointments/:id', '/my-appointments', '/intake', '/prescriptions/refill-requests',
  '/prescriptions', '/my-prescriptions', '/dashboard', '/patients-phi', '/rx-controlled', '/insurance-claims-from-std',
  '/appointment-policies-from-std', '/billing', '/my-billing', '/appointments/checkin', '/people'];
const pick = (list: string[], path: string) => resolveRoute(list, path, (p) => p);

beforeAll(installTestKernel);

describe('resolveRoute', () => {
  it('resolves a declared static page over its :param sibling', () => {
    expect(pick(healthcare, '/appointments/checkin')?.candidate).toBe('/appointments/checkin');
  });

  it('control: an undeclared segment lands on the :param page with its value', () => {
    expect(pick(healthcare, '/appointments/a-17')).toEqual({ candidate: '/appointments/:id', params: { id: 'a-17' } });
  });

  it('takes a parameter raw: a bare % does not throw and %20 is not decoded (the kernel\'s route_params)', () => {
    expect(pick(healthcare, '/appointments/50%')?.params).toEqual({ id: '50%' });
    expect(pick(healthcare, '/appointments/a%2017')?.params).toEqual({ id: 'a%2017' });
  });

  it('strips a query and a fragment before matching', () => {
    expect(pick(healthcare, '/appointments/a-17?tab=notes')?.params).toEqual({ id: 'a-17' });
    expect(pick(healthcare, '/appointments/a-17#top')?.params).toEqual({ id: 'a-17' });
    expect(pick(healthcare, '/appointments?x=1')?.candidate).toBe('/appointments');
  });

  it('edge: list order never changes the winner', () => {
    expect(pick([...healthcare].reverse(), '/appointments/checkin')?.candidate).toBe('/appointments/checkin');
  });

  it('edge: equally specific patterns keep declaration order', () => {
    expect(pick(['/a/:x', '/a/:y'], '/a/1')?.candidate).toBe('/a/:x');
  });

  it('edge: nothing matches', () => {
    expect(pick(healthcare, '/nowhere/at/all')).toBeNull();
  });
});

describe('resolveRoute edges', () => {
  it('matches with a trailing slash and rejects a segment-count mismatch', () => {
    expect(pick(['/appointments/:id'], '/appointments/7/')?.params).toEqual({ id: '7' });
    expect(pick(['/appointments/:id'], '/appointments')).toBeNull();
  });

  it('a static segment outranks its :param sibling when the path carries a query', () => {
    expect(pick(['/items/:id', '/items/new'], '/items/new?x=1')?.candidate).toBe('/items/new');
  });

  it('a candidate with no path is never a route', () => {
    expect(resolveRoute([{ path: undefined }, { path: '/a' }], '/a', (c) => c.path)?.candidate.path).toBe('/a');
  });
});

describe("declared query names (EXEC-ENDPOINT-7), read through the kernel's route.rs", () => {
  it('a pattern declaring query names matches the path and delivers their decoded values', () => {
    const hit = resolveRoute(['/connect/callback?code&state'], '/connect/callback?state=s1&code=4%2F0Ab&scope=x', (p) => p);
    expect(hit?.params).toEqual({ code: '4/0Ab', state: 's1' });
    expect(resolveRoute(['/connect/callback?code&state'], '/connect/callback?code=4%2F0Ab', (p) => p)).not.toBeNull();
  });

  it('control: a pattern without a query declaration delivers no query value', () => {
    expect(resolveRoute(['/connect/callback'], '/connect/callback?code=1', (p) => p)?.params).toEqual({});
  });

  it('edge: a declared name the query lacks is empty text, path params still bind, specificity ignores the query', () => {
    expect(resolveRoute(['/w/:person?tab'], '/w/ana#top', (p) => p)?.params).toEqual({ person: 'ana', tab: '' });
    expect(resolveRoute(['/w/:person?tab', '/w/list?tab'], '/w/list?tab=2', (p) => p)?.candidate).toBe('/w/list?tab');
  });

  it('edge: an undecodable query value is kept as written', () => {
    expect(resolveRoute(['/c?code'], '/c?code=%E0%A4', (p) => p)?.params).toEqual({ code: '%E0%A4' });
  });
});
