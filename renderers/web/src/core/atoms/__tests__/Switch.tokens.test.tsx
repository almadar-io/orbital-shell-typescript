import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { render, fireEvent } from '@testing-library/react';
import { Switch, Overlay } from '../../index';

const preset = createRequire(import.meta.url)('../../../../tailwind-preset.cjs');

describe('Switch and Overlay take their geometry from theme tokens', () => {
  it('the preset names the switch geometry and the layers', () => {
    expect(preset.theme.extend.width['switch-track']).toContain('--switch-track-width');
    expect(preset.theme.extend.height['switch-thumb']).toContain('--switch-thumb-size');
    expect(preset.theme.extend.translate['switch-thumb']).toContain('--switch-thumb-size');
    expect(preset.theme.extend.zIndex.overlay).toContain('--z-overlay');
    expect(preset.theme.extend.zIndex.popover).toContain('--z-popover');
  });

  it('the switch track carries token classes, not arbitrary sizes', () => {
    const { container, getByRole } = render(<Switch />);
    const track = getByRole('switch');
    fireEvent.click(track);
    expect(track.className).toContain('w-switch-track');
    expect(track.className).not.toMatch(/\[[0-9.]+rem\]/);
    expect(container.innerHTML).toContain('translate-x-switch-thumb');
  });

  it('the overlay sits on the overlay layer', () => {
    const { container } = render(<Overlay isVisible />);
    expect(container.innerHTML).toContain('z-overlay');
  });
});
