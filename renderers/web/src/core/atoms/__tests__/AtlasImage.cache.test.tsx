import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { AtlasImage, SHEET_IMAGE_CACHE_LIMIT } from '../AtlasImage';

describe('AtlasImage sheet cache', () => {
    it('holds at most SHEET_IMAGE_CACHE_LIMIT sheets: the oldest is requested again', () => {
        const requested: string[] = [];
        class FakeImage {
            crossOrigin = '';
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            set src(value: string) { requested.push(value); }
        }
        vi.stubGlobal('Image', FakeImage);
        vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ subTextures: {} }) })));
        const draw = (i: number) => render(<AtlasImage asset={{ url: `/sheet-${i}.png`, atlas: '/a.json', sprite: 's' }} size={8} />).unmount();
        for (let i = 0; i <= SHEET_IMAGE_CACHE_LIMIT; i += 1) draw(i);
        const before = requested.length;
        draw(0);
        expect(requested.length).toBe(before + 1);
        vi.unstubAllGlobals();
    });
});
