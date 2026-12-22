import { describe, expect, it, vi } from 'vitest';
import { BoundedCache } from '../boundedCache';
import { ATLAS_CACHE_LIMIT, getAtlas } from '../atlasSlice';

describe('BoundedCache', () => {
    it('drops the least recently used entry past its limit and reports it', () => {
        const evicted: string[] = [];
        const cache = new BoundedCache<string, number>(2, (key) => evicted.push(key));
        cache.set('a', 1).set('b', 2);
        cache.get('a');
        cache.set('c', 3);
        expect([...cache.keys()]).toEqual(['a', 'c']);
        expect(evicted).toEqual(['b']);
        expect(cache.size).toBe(2);
    });

    it('keeps a stored undefined as an entry a read makes most recent', () => {
        const cache = new BoundedCache<string, number | undefined>(2);
        cache.set('a', undefined).set('b', 2);
        expect(cache.get('a')).toBeUndefined();
        cache.set('c', 3);
        expect([...cache.keys()]).toEqual(['a', 'c']);
    });

    it('refuses a limit that is not a positive integer', () => {
        expect(() => new BoundedCache<string, number>(0)).toThrow();
    });
});

describe('atlas manifest cache', () => {
    it('holds at most ATLAS_CACHE_LIMIT manifests: the oldest is fetched again', async () => {
        const fetched = vi.fn(async () => ({ json: async () => ({ subTextures: {} }) }));
        vi.stubGlobal('fetch', fetched);
        for (let i = 0; i <= ATLAS_CACHE_LIMIT; i += 1) getAtlas(`/atlas-${i}.json`, () => {});
        await new Promise((resolve) => setTimeout(resolve, 0));
        const before = fetched.mock.calls.length;
        getAtlas('/atlas-0.json', () => {});
        expect(fetched.mock.calls.length).toBe(before + 1);
        vi.unstubAllGlobals();
    });
});
