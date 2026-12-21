/**
 * fx — the screen-space transient-effect contract (type-only module + pure helpers).
 *
 * `FxOverlayItem` feeds `fx-overlay` (core molecules — screen-space, DOM/CSS).
 * The substrate is NAME-BLIND: an item's look comes entirely from its typed
 * fields, never from a kind→look table inside a component. Sub-particle
 * scatter is seeded from the item `id` — deterministic, no `Math.random` at
 * paint time.
 */
import { kernelEvaluator } from '@almadar/core';

/** Which render substrate an fx entry belongs to. */
export type FxSpace = 'world' | 'screen';

/** The screen-space render kinds `fx-overlay` can play — component capability, not domain vocabulary. */
export type FxOverlayKind = 'confetti' | 'flash' | 'shake' | 'sparkle' | 'float-text' | 'streak-glow';

/**
 * A screen-space fx entry as `fx-overlay` consumes it — the same mechanic rows,
 * filtered to `space == "screen"`. Deliberately carries NO `ScenePos`: overlay
 * coordinates are viewport fractions, and the absence of a core `ScenePos` is
 * what keeps `fx-overlay` out of the canvas-drawable capability.
 */
export interface FxOverlayItem {
    /** Stable identity — the mount key that starts the CSS animation, and the scatter seed. */
    id: string;
    /** Effect-kind key (consumer vocabulary); display comes from `effect` + style fields. */
    type: string;
    /** Overlay render kind; default `sparkle`. */
    effect?: FxOverlayKind;
    /** Floating text (`float-text`). */
    message?: string;
    /** Primary color. */
    color?: string;
    /** Relative scale multiplier. */
    size?: number;
    /** Horizontal viewport fraction 0..1; default 0.5. */
    x?: number;
    /** Vertical viewport fraction 0..1 (`z` wins, then `y`); default 0.4. */
    z?: number;
    y?: number;
    /** Remaining lifetime in mechanic ticks — removal unmounts the node. */
    ttl: number;
    /** Spawn-time ttl; animation duration = maxTtl × tickMs. */
    maxTtl?: number;
    /** Spawn timestamp in epoch ms. */
    bornAt?: number;
    /** Render substrate routing; `world` entries are skipped defensively. */
    space?: FxSpace;
    /** Particle count for confetti/sparkle. */
    particleCount?: number;
    /** Drift velocities (unused by the DOM overlay; present so mechanic rows pass through untouched). */
    vx?: number;
    vy?: number;
    vz?: number;
}

/** Deterministic 0..1 hash of `seed` + `salt` — the scatter randomness (FNV-1a + avalanche; no `Math.random`). */
export function fxHash01(seed: string, salt: number): number {
    return kernelEvaluator().fxHash01(seed, salt);
}

// ============================================================================
// Confetti model — shared by `ConfettiEffect` (trigger adapter) and `fx-overlay`
// ============================================================================

/** One confetti particle's CSS-animation parameters. */
export interface ConfettiParticle {
    id: number;
    color: string;
    /** Origin as % of container width. */
    left: number;
    /** Animation delay ms. */
    delay: number;
    /** Launch angle in degrees. */
    angle: number;
    /** Travel distance in px. */
    distance: number;
    /** Total rotation in degrees. */
    rotation: number;
    /** Particle size in px. */
    size: number;
}

export const CONFETTI_COLORS = [
    'var(--color-primary)',
    'var(--color-success)',
    'var(--color-warning)',
    'var(--color-error)',
    'gold',
    'dodgerblue',
];

/** Build a deterministic burst — same `seed` → same particles. */
export function createConfettiParticles(count: number, seed: string): ConfettiParticle[] {
    return Array.from({ length: count }, (_, i) => ({
        id: i,
        color: CONFETTI_COLORS[Math.floor(fxHash01(seed, i * 7 + 1) * CONFETTI_COLORS.length)],
        left: 30 + fxHash01(seed, i * 7 + 2) * 40,
        delay: fxHash01(seed, i * 7 + 3) * 300,
        angle: fxHash01(seed, i * 7 + 4) * 360,
        distance: 40 + fxHash01(seed, i * 7 + 5) * 80,
        rotation: fxHash01(seed, i * 7 + 6) * 720 - 360,
        size: 4 + fxHash01(seed, i * 7 + 7) * 6,
    }));
}

/** The confetti burst keyframes (per-particle travel via CSS custom props). */
export const CONFETTI_BURST_KEYFRAMES = `
@keyframes confetti-burst {
  0% {
    opacity: 1;
    transform: translate(0, 0) rotate(0deg) scale(1);
  }
  70% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translate(var(--confetti-tx), var(--confetti-ty)) rotate(var(--confetti-rotate)) scale(0.5);
  }
}
`;
