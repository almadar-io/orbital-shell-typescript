/** The fx layer's expansion through the kernel's pure projector: the one place the web shell reads its answer. */
import { kernelEvaluator } from '@almadar/core';
import type { DrawableNode } from './paintDispatch';
import type { DrawFxLayerProps, FxDimension } from '../../components/game/molecules/DrawFxLayer';

const DEFAULT_TICK_MS = 500;
const DEFAULT_TEXT_COLOR = '#ffe066';
const DEFAULT_FONT_FAMILY = 'system-ui, sans-serif';

/** Expand through the same pure Rust projector native Canvas calls at its paint clock; `tileWidth` is the pixels one world unit paints at. */
export function expandFxLayer(
    node: DrawFxLayerProps,
    epochNowMs: number,
    dim: FxDimension,
    tileWidth: number,
    fontFamily: string | undefined,
): DrawableNode[] {
    const layer = {
        ...node,
        tickMs: node.tickMs ?? DEFAULT_TICK_MS,
        textColor: node.textColor ?? DEFAULT_TEXT_COLOR,
        fontFamily: fontFamily ?? DEFAULT_FONT_FAMILY,
    };
    return JSON.parse(kernelEvaluator().expandFxLayer(JSON.stringify(layer), epochNowMs, dim, tileWidth)) as DrawableNode[];
}
