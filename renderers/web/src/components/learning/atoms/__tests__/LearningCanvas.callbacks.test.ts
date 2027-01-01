import { describe, it, expect, vi } from 'vitest';
import { shapeClickCallbacks } from '../LearningCanvas';

const delivered = { payload: { id: 'fit-line', type: 'line', index: 2 } };

describe('LearningCanvas shape callbacks', () => {
  it('routes a hovered shape to onShapeHover with its id', () => {
    const onHover = vi.fn();
    const callbacks = shapeClickCallbacks(undefined, onHover);
    callbacks?.onShapeHover?.(delivered);
    expect(onHover).toHaveBeenCalledWith({ id: 'fit-line', type: 'line', index: 2 });
  });

  it('routes leaving a shape to onShapeHover with no part, so its note clears', () => {
    const onHover = vi.fn();
    shapeClickCallbacks(undefined, onHover)?.onShapeHover?.({ payload: {} });
    expect(onHover).toHaveBeenCalledWith({});
  });

  it('control: a click with no shape is not routed', () => {
    const onClick = vi.fn();
    shapeClickCallbacks(onClick, undefined)?.onShapeClick?.({ payload: {} });
    expect(onClick).not.toHaveBeenCalled();
  });

  it('control: click only routes no hover name', () => {
    const callbacks = shapeClickCallbacks(vi.fn(), undefined);
    expect(Object.keys(callbacks ?? {})).toEqual(['onShapeClick']);
  });

  it('control: neither routes nothing', () => {
    expect(shapeClickCallbacks(undefined, undefined)).toBeUndefined();
  });
});
