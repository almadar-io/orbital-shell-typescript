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

describe('every declared pointer event reaches the orbital painter', () => {
  it('hold, context and double are handed to the scene as the program declared them', () => {
    render(<Canvas painter="orbital" pointerHoldEvent="POINTER_HOLD" pointerContextEvent="POINTER_CONTEXT" pointerDoubleEvent="POINTER_DOUBLE" />);
    expect(seen.config?.pointerHoldEvent).toBe('POINTER_HOLD');
    expect(seen.config?.pointerContextEvent).toBe('POINTER_CONTEXT');
    expect(seen.config?.pointerDoubleEvent).toBe('POINTER_DOUBLE');
  });

  it('control: a canvas that declares none hands none on', () => {
    render(<Canvas painter="orbital" />);
    expect(seen.config?.pointerHoldEvent).toBeUndefined();
    expect(seen.config?.pointerContextEvent).toBeUndefined();
    expect(seen.config?.pointerDoubleEvent).toBeUndefined();
  });
});
