import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import type { PatternConfig } from '@almadar/core';

const seen: { config?: PatternConfig<'canvas'> } = {};

vi.mock('../../../../lib/drawable/orbital/OrbitalSceneCanvas', () => ({
  OrbitalSceneCanvas: (props: { config: PatternConfig<'canvas'> }) => {
    seen.config = props.config;
    return null;
  },
}));

vi.mock('../../../../lib/drawable/orbital/OrbitalCanvas3D', () => ({
  OrbitalCanvas3D: () => null,
}));

import { Canvas } from '../Canvas';

afterEach(() => {
  seen.config = undefined;
});

describe('the image-load event reaches the orbital painter', () => {
  it('the assets event is handed to the scene as the program declared it', () => {
    render(<Canvas painter="orbital" assetsEvent="SURFACE_ASSETS" />);
    expect(seen.config?.assetsEvent).toBe('SURFACE_ASSETS');
  });

  it('control: a canvas that declares no assets event hands none on', () => {
    render(<Canvas painter="orbital" />);
    expect(seen.config?.assetsEvent).toBeUndefined();
  });
});
